import ctypes
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from instrument_sessions import InstrumentSessions
from ivi_dmm import (
    FUNCTION, IDENTITY_ATTRIBUTES, IO_RESOURCE, OVER_RANGE, RANGE, SIMULATE,
    _driver_path, ivi_dmm_session,
)
from visa_backends import visa_resource
from visa_probe import VisaError


RESOURCE = "GPIB0::12::INSTR"
KEY, _ = visa_resource(RESOURCE)


class IviDmmDriverPathTests(unittest.TestCase):
    @unittest.skipUnless(ctypes.sizeof(ctypes.c_void_p) == 8, "Requires a 64-bit Python")
    def test_prefers_x64_class_driver_and_accepts_legacy_filename(self):
        driver_root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        driver_bin = driver_root / "Bin"
        driver_bin.mkdir()
        legacy_driver = driver_bin / "IviDmm.dll"
        legacy_driver.touch()
        with patch("ivi_dmm._registry_value", return_value=str(driver_root)):
            self.assertEqual(_driver_path(), legacy_driver)
            x64_driver = driver_bin / "ividmm_64.dll"
            x64_driver.touch()
            self.assertEqual(_driver_path(), x64_driver)


class IviDmmTests(unittest.TestCase):
    def setUp(self):
        self.temp = self.enterContext(tempfile.TemporaryDirectory())
        self.store = Path(self.temp) / "IviConfigurationStore.xml"
        self.store.write_text(f"""<IviConfigurationStore xmlns="urn:ivi">
  <HardwareAssets><IviHardwareAsset id="p7"><Name>Meter</Name>
    <IOResourceDescriptor>{RESOURCE}</IOResourceDescriptor>
  </IviHardwareAsset></HardwareAssets>
  <DriverSessions><IviDriverSession id="p8"><IviHardwareAsset idref="p7"/></IviDriverSession></DriverSessions>
  <LogicalNames><IviLogicalName id="p9"><Name>BenchMeter</Name>
    <IviDriverSession idref="p8"/>
  </IviLogicalName></LogicalNames>
</IviConfigurationStore>""", encoding="utf-8")
        self.enterContext(patch("ivi_dmm._registry_value", return_value=str(self.store)))
        self.calls = []
        self.simulate = False
        self.status = 0
        self.functions = {
            "InitWithOptions": self.initialize, "GetAttributeViString": self.read_string,
            "GetAttributeViBoolean": lambda *args: self.attribute({SIMULATE: self.simulate}, *args),
            "GetAttributeViInt32": lambda *args: self.attribute({FUNCTION: 1}, *args),
            "GetAttributeViReal64": lambda *args: self.attribute({RANGE: 10}, *args),
            "Read": self.read, "close": lambda handle: self.calls.append(("close", handle.value)),
        }
        self.enterContext(patch("ivi_dmm._load_driver", return_value=self.functions))

    def initialize(self, name, id_query, reset, options, handle):
        self.calls.append((name, id_query, reset, options))
        handle._obj.value = 7
        return 0

    def read_string(self, handle, channel, attribute, size, value):
        identity = dict(zip(IDENTITY_ATTRIBUTES, ("Vendor", "Meter 50", "1.0")))
        value.value = {IO_RESOURCE: RESOURCE, **identity}[attribute].encode("ascii")
        return 0

    @staticmethod
    def attribute(values, handle, channel, attribute, result):
        result._obj.value = values[attribute]
        return 0

    def read(self, handle, timeout, value):
        self.assertIsInstance(value._obj, ctypes.c_double)
        self.assertGreater(timeout, 0)
        value._obj.value = 2.5
        return self.status

    def test_identity_measurement_and_disconnect_share_instrument_session(self):
        sessions = InstrumentSessions()
        request = {"deviceId": "meter", "target": {"mode": "visa", "backend": "system", "resource": RESOURCE}}
        ivi_request = {**request, "iviLogicalName": "BenchMeter"}
        self.assertEqual(sessions.dispatch(dict(ivi_request, operation="connectInstrument")),
                         {"identity": "Vendor,Meter 50,,1.0"})
        self.assertEqual(sessions.dispatch(dict(ivi_request, operation="readInstrument", includeRange=True)),
                         {"function": "VOLT:DC", "unit": "V", "value": 2.5, "quality": "ok", "range": 10})
        with self.assertRaisesRegex(ValueError, "changing the IVI driver"):
            sessions.dispatch(dict(request, operation="readInstrument"))
        with self.assertRaisesRegex(ValueError, "another instrument profile"):
            sessions.dispatch(dict(ivi_request, operation="connectInstrument", deviceId="other"))
        self.status = OVER_RANGE
        reading = sessions.dispatch(dict(ivi_request, operation="readInstrument", includeRange=True))
        self.assertEqual(reading["quality"], "overload")
        self.assertIsNone(reading["value"])
        sessions.dispatch(dict(request, operation="disconnectInstrument"))
        self.assertEqual(self.calls, [(b"BenchMeter", 1, 0, b"Simulate=false,Cache=false"), ("close", 7)])

    def test_only_firmware_is_optional(self):
        def read_string(handle, channel, attribute, size, value):
            return -1 if attribute == failed else self.read_string(handle, channel, attribute, size, value)

        self.functions["GetAttributeViString"] = read_string
        for failed in (IO_RESOURCE, *IDENTITY_ATTRIBUTES[:2]):
            with self.subTest(attribute=failed), self.assertRaises(VisaError):
                with ivi_dmm_session("BenchMeter", KEY):
                    self.fail("Opened without a valid resource or identity")
            self.assertEqual(self.calls[-1], ("close", 7))

        failed = IDENTITY_ATTRIBUTES[2]
        with ivi_dmm_session("BenchMeter", KEY) as (driver, identity):
            self.assertEqual(identity, "Vendor,Meter 50,,")
            self.assertEqual(driver.read(False)["value"], 2.5)
        self.assertEqual(self.calls[-1], ("close", 7))

    def test_mismatch_stops_before_driver_initialization(self):
        other_key, _ = visa_resource("GPIB0::13::INSTR")
        with self.assertRaisesRegex(VisaError, "matching VISA hardware"):
            with ivi_dmm_session("BenchMeter", other_key):
                self.fail("Opened a different VISA resource")
        self.assertEqual(self.calls, [])

    def test_rejects_simulation_and_releases_the_driver(self):
        self.simulate = True
        with self.assertRaisesRegex(VisaError, "simulated session"):
            with ivi_dmm_session("BenchMeter", KEY):
                self.fail("Opened a simulated session")
        self.assertEqual(self.calls[-1], ("close", 7))

    def test_ivi_ignores_the_scpi_identity_field_and_reports_missing_reading(self):
        self.functions["Read"] = lambda handle, timeout, value: 0
        sessions = InstrumentSessions()
        self.addCleanup(sessions.close)
        request = {"deviceId": "meter", "target": {"mode": "visa", "backend": "system", "resource": RESOURCE},
                   "iviLogicalName": "BenchMeter", "identityQuery": "*RST"}
        self.assertEqual(sessions.dispatch(dict(request, operation="probeInstrument"))["status"], "success")
        self.assertEqual(sessions.dispatch(dict(request, operation="connectInstrument"))["identity"], "Vendor,Meter 50,,1.0")
        reading = sessions.dispatch(dict(request, operation="readInstrument"))
        self.assertEqual((reading["value"], reading["quality"]), (None, "unavailable"))
