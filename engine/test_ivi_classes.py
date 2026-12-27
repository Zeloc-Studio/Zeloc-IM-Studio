"""仅用内存函数模拟 IVI-C ABI，不加载驱动或连接设备。"""

import ctypes
from pathlib import Path
import sys
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch
from xml.etree import ElementTree

import ivi_classes as classes
from instrument_sessions import InstrumentSessions, SessionLost
from visa_probe import VisaError


ADDRESS = "USB0::0x05E6::0x6500::0001::INSTR"
CONFIG = {"mode": "usb", "resource": ADDRESS}
REQUEST = {"deviceId": "mock", "target": CONFIG, "iviClass": "IviScope", "iviLogicalName": "Bench"}
STORE = ElementTree.fromstring(f"""<IviConfigurationStore>
  <HardwareAssets><IviHardwareAsset id="h"><IOResourceDescriptor>{ADDRESS}</IOResourceDescriptor></IviHardwareAsset></HardwareAssets>
  <DriverSessions><IviDriverSession id="s"><IviHardwareAsset idref="h"/></IviDriverSession></DriverSessions>
  <LogicalNames><IviLogicalName><Name>Bench</Name><IviDriverSession idref="s"/></IviLogicalName></LogicalNames>
</IviConfigurationStore>""")


class ClassTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch("ivi_classes._read_configuration_store", return_value=STORE))
        self.initialized = []
        self.closed = []
        self.attrs = []
        self.simulate = 0
        self.count = 2
        self.names = [b"OutputA", b"OutputB"]
        self.mode = 0
        self.waveform = 1
        self.error = {}
        self.strings = {1050304: ADDRESS.encode(), 1050511: b"Vendor", 1050512: b"Example", 1050510: b"1.0"}
        self.functions = {
            "InitWithOptions": self.init,
            "close": lambda handle: self.closed.append(handle.value),
            "GetChannelName": self.channel,
            "GetAttributeViString": self.text,
            "GetAttributeViBoolean": self.attr,
            "GetAttributeViInt32": self.attr,
            "GetAttributeViReal64": self.attr,
        }
        self.load = self.enterContext(patch("ivi_classes._load_class", return_value=self.functions))
        self.sessions = InstrumentSessions()
        self.addCleanup(self.sessions.close)

    def init(self, name, query, reset, options, handle):
        self.initialized.append((name, query, reset, options))
        handle._obj.value = 45
        return 0

    def channel(self, handle, index, size, value):
        self.assertTrue(1 <= index <= len(self.names))
        self.assertEqual(len(value), size)
        value.value = self.names[index - 1]
        return 0

    def text(self, handle, channel, attr, size, value):
        self.assertIsNone(channel)
        self.assertEqual(len(value), size)
        value.value = self.strings[attr]
        return self.error.get(attr, 0)

    def attr(self, handle, channel, attr, out):
        self.attrs.append((channel, attr))
        if attr in self.error:
            return self.error[attr]
        if channel is None:
            out._obj.value = {1050005: self.simulate, 1050203: self.count, 1250001: self.mode}[attr]
        elif attr == 1250101:
            out._obj.value = self.waveform
        elif isinstance(out._obj, ctypes.c_uint16):
            out._obj.value = int(channel == b"OutputB")
        else:
            out._obj.value = float(attr - 1250000) + 0.25
        return 0

    def dispatch(self, operation, **changes):
        return self.sessions.dispatch({**REQUEST, "operation": operation, **changes})

    def test_probe_connect_read_and_close_for_each_class(self):
        expected = {
            "IviScope": {"enabled": False, "verticalRange": 1.25, "verticalOffset": 2.25, "probeAttenuation": 4.25},
            "IviFgen": {"outputEnabled": False, "outputImpedance": 4.25, "frequency": 104.25,
                        "amplitude": 102.25, "offset": 103.25},
            "IviDCPwr": {"outputEnabled": False, "voltageLevel": 1.25, "currentLimit": 5.25,
                         "ovpEnabled": False, "ovpLimit": 3.25},
        }
        for driver, values in expected.items():
            with self.subTest(driver=driver):
                self.assertEqual(self.dispatch("probeInstrument", iviClass=driver)["response"], "Vendor,Example,,1.0")
                self.assertEqual(self.dispatch("connectInstrument", iviClass=driver)["identity"], "Vendor,Example,,1.0")
                self.assertEqual(self.initialized[-1], (b"Bench", 1, 0, b"Simulate=false,Cache=false"))
                state = self.dispatch("readInstrument", iviClass=driver)
                self.assertEqual(state["iviClass"], driver)
                self.assertEqual(state["channels"][0], {"name": "OutputA", "values": values})
                self.assertIs(state["channels"][1]["values"][next(iter(values))], True)
                self.dispatch("disconnectInstrument", iviClass=driver)
        self.assertEqual(self.closed, [45] * 6)

    def test_arbitrary_waveform_does_not_report_inactive_standard_wave_settings(self):
        self.mode = 1
        self.error[1250004] = ctypes.c_int32(0xBFFA0012).value
        self.error[1050510] = -1
        self.assertEqual(self.dispatch("connectInstrument", iviClass="IviFgen")["identity"], "Vendor,Example,,")
        result = self.dispatch("readInstrument", iviClass="IviFgen")
        self.assertEqual(result["channels"][0]["values"], {"outputEnabled": False})
        self.assertNotIn((b"OutputA", 1250104), self.attrs)

    def test_dc_waveform_omits_inactive_frequency_and_amplitude(self):
        self.waveform = 6
        self.dispatch("connectInstrument", iviClass="IviFgen")
        result = self.dispatch("readInstrument", iviClass="IviFgen")
        self.assertEqual(result["channels"][0]["values"], {
            "outputEnabled": False, "outputImpedance": 4.25, "offset": 103.25})
        self.assertNotIn((b"OutputA", 1250104), self.attrs)
        self.assertNotIn((b"OutputA", 1250102), self.attrs)

    def test_reject_invalid_binding_before_initializing(self):
        for changes in ({"iviClass": "IviUnknown"}, {"iviLogicalName": "@dmm6500"}, {"iviLogicalName": None},
                        {"iviLogicalName": "Missing"}, {"target": {**CONFIG, "resource": ADDRESS.replace("0001", "0002")}},
                        {"target": {**CONFIG, "mode": "visa", "backend": "pyvisa-py"}}):
            with self.subTest(changes=changes):
                self.assertEqual(self.dispatch("probeInstrument", **changes)["status"], "iviConnectFailed")
        self.assertFalse(self.initialized)

    def test_mismatched_declared_class_never_initializes(self):
        with patch("ivi_classes.registration", return_value={"logicalClasses": {"Bench": ["IviFgen"]}}):
            report = self.dispatch("probeInstrument")
        self.assertEqual(report["status"], "iviConnectFailed")
        self.assertIn("different IVI-C class", report["detail"])
        self.assertFalse(self.initialized)

    def test_simulation_actual_resource_and_identity_are_verified(self):
        self.simulate = 1
        self.assertEqual(self.dispatch("probeInstrument")["status"], "iviConnectFailed")
        self.simulate = 0
        self.strings[1050304] = b"USB::1510::25856::0002::INSTR"
        self.assertEqual(self.dispatch("probeInstrument")["status"], "iviConnectFailed")
        self.strings[1050304] = b"USB::1510::25856::0001::INSTR"
        self.strings[1050511] = b""
        self.assertEqual(self.dispatch("probeInstrument")["status"], "iviConnectFailed")
        self.assertEqual(self.closed, [45] * 3)

    def test_no_raw_exchange_rebinding_or_false_reading_after_driver_error(self):
        self.dispatch("connectInstrument")
        with self.assertRaisesRegex(ValueError, "IVI driver"):
            self.dispatch("readInstrument", iviClass="IviFgen")
        with self.assertRaisesRegex(ValueError, "SCPI"):
            self.dispatch("exchangeInstrument", command="*RST", query=False)
        with self.assertRaisesRegex(ValueError, "UNSUPPORTED_SCOPE"):
            self.dispatch("readScopeFrame")
        self.error[1250005] = -1
        with self.assertRaisesRegex(SessionLost, "IviScope_GetAttributeViBoolean"):
            self.dispatch("readInstrument")
        self.assertEqual(self.closed, [45])
        self.assertFalse(self.sessions.sessions)

    def test_bad_channel_tables_rejected(self):
        self.count = 65
        self.dispatch("connectInstrument")
        with self.assertRaisesRegex(ValueError, "channel count"):
            self.dispatch("readInstrument")
        self.assertTrue(self.sessions.sessions)
        self.dispatch("disconnectInstrument")
        for count in (0, -1):
            self.count = count
            self.dispatch("connectInstrument")
            with self.assertRaisesRegex(SessionLost, "channel count"):
                self.dispatch("readInstrument")
        self.count = 2
        self.names[1] = self.names[0]
        self.dispatch("connectInstrument")
        with self.assertRaisesRegex(SessionLost, "duplicate"):
            self.dispatch("readInstrument")


class AbiTests(unittest.TestCase):
    def test_loader_binds_controls_and_uses_fixed_width_types(self):
        path = Path(__file__).resolve()
        locator = SimpleNamespace(CLASSES=classes.IVI_CLASSES, class_path=Mock(return_value=path))
        with (patch.dict(sys.modules, {"ivi_inventory": locator}), patch.object(sys, "platform", "win32"),
              patch.object(ctypes, "WinDLL", create=True) as load):
            functions = classes._load_class("IviDCPwr")
            self.assertEqual(functions["SetAttributeViReal64"].argtypes[-1], ctypes.c_double)
            self.assertEqual(functions["GetChannelName"].argtypes, [ctypes.c_uint32, ctypes.c_int32,
                                                                   ctypes.c_int32, ctypes.c_char_p])
            self.assertEqual(functions["GetAttributeViBoolean"].argtypes[-1], ctypes.POINTER(ctypes.c_uint16))
            self.assertEqual(functions["GetAttributeViReal64"].argtypes[-1], ctypes.POINTER(ctypes.c_double))
            self.assertEqual(functions["InitWithOptions"].restype, ctypes.c_int32)
            self.assertIs(functions["close"], load.return_value.IviDCPwr_close)
            locator.class_path.return_value = None
            with self.assertRaises(VisaError) as caught:
                classes._load_class("IviScope")
            self.assertEqual(caught.exception.result["status"], "iviUnavailable")
