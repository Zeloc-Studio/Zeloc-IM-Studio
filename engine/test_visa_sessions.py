import unittest
from contextlib import contextmanager
from unittest.mock import patch

from dmm6500 import MEASUREMENT_TIMEOUT_MS, is_dmm6500
from instrument_sessions import InstrumentSessions, SessionLost


RESOURCE = "USB0::0x05E6::0x6500::TEST01::INSTR"
IDENTITY = "KEITHLEY INSTRUMENTS,MODEL DMM6500,TEST01,1.7.18a"


class MeterIdentityTests(unittest.TestCase):
    def test_vendor_and_model_are_both_required(self):
        for manufacturer in ("KEITHLEY INSTRUMENTS", "Keithley Instruments Inc.", "Keithley Instruments, Inc."):
            self.assertTrue(is_dmm6500(f"{manufacturer},MODEL DMM6500,1234,1.0"))
        for identity in ("Acme,DMM6500", "KEITHLEY INSTRUMENTS,INC.", "KEITHLEY INSTRUMENTS,DMM6500X"):
            self.assertFalse(is_dmm6500(identity))


class UsbSessionTests(unittest.TestCase):
    def setUp(self):
        self.events = []
        self.sessions = InstrumentSessions()
        self.addCleanup(self.sessions.close)

        @contextmanager
        def connection(address):
            self.events.append("open")
            try:
                yield "visa", "session"
            finally:
                self.events.append("close")

        self.enterContext(patch("instrument_sessions.visa_session", connection))
        self.query = self.enterContext(patch("instrument_sessions.query_scpi"))

    def send(self, operation, resource=RESOURCE, owner="profile1", **options):
        return self.sessions.dispatch({
            "operation": operation, "resource": resource, "deviceId": owner,
            "target": {"mode": "usb", "resource": resource},
            **options,
        })

    def replies(self, *responses):
        self.query.side_effect = [{"status": "success", "response": response} for response in responses]

    def test_one_session_per_resource_and_probe_does_not_interrupt_it(self):
        self.replies(IDENTITY, "VOLT:DC", "1.2E-3")
        self.assertEqual(self.send("connectUsb"), {"identity": IDENTITY})
        alias = "usb::1510::25856::test01::0::instr"
        self.assertEqual(self.send("connectUsb", alias), {"identity": IDENTITY})
        for command in ("connectUsb", "readUsbVoltage", "disconnectUsb"):
            with self.subTest(command=command), self.assertRaisesRegex(ValueError, "another instrument profile"):
                self.send(command, alias, owner="profile2")
        self.assertFalse(self.send("probeUsbVisa")["sent"])
        self.assertEqual(self.send("readUsbVoltage", alias), {"voltage": 0.0012, "function": "VOLT:DC"})
        self.send("disconnectUsb")
        self.send("disconnectUsb")
        self.assertEqual(self.events, ["open", "close"])
        self.assertEqual([call.args[-1] for call in self.query.call_args_list],
                         [b"*IDN?\n", b":SENS:FUNC?\n", b":READ?\n"])

    def test_other_functions_and_overload_never_return_a_voltage(self):
        self.replies(IDENTITY, '"RES"', "VOLT:DC", "9.91E37")
        self.send("connectUsb")
        self.assertEqual(self.send("readUsbVoltage"), {"voltage": None, "function": "RES"})
        self.assertEqual(self.send("readUsbVoltage"), {"voltage": None, "function": "VOLT:DC"})
        self.assertEqual([call.args[-1] for call in self.query.call_args_list],
                         [b"*IDN?\n", b":SENS:FUNC?\n", b":SENS:FUNC?\n", b":READ?\n"])

    def test_read_dmm6500_reports_each_function_and_unit(self):
        cases = [
            ("VOLT:DC", "VOLT:DC", "V"),
            ("RES", "RES", "Ω"),
            ("FRES", "FRES", "Ω"),
            ("CURR:DC", "CURR:DC", "A"),
            ("CURR:AC", "CURR:AC", "A"),
            ("FREQ", "FREQ", "Hz"),
            ("FREQ:VOLT", "FREQ", "Hz"),
            ("FREQ:CURR", "FREQ", "Hz"),
            ("PER", "PER", "s"),
            ("PER:VOLT", "PER", "s"),
            ("PER:CURR", "PER", "s"),
            ("DIOD", "DIOD", "V"),
            ("CONT", "CONT", "Ω"),
            ("VOLT:DC:RAT", "VOLT:DC:RAT", "V/V"),
            ("CAP", "CAP", "F"),
        ]
        self.replies(IDENTITY)
        self.send("connectInstrument")
        for response, function, unit in cases:
            with self.subTest(response=response):
                self.query.reset_mock()
                self.replies(f'"{response}"', "1.2E-3")
                self.assertEqual(self.send("readInstrument"), {
                    "function": function, "value": 0.0012, "unit": unit, "quality": "ok",
                })
                self.assertEqual([call.args[-1] for call in self.query.call_args_list],
                                 [b":SENS:FUNC?\n", b":READ?\n"])

    def test_continuity_uses_fixed_range_without_a_range_query(self):
        self.replies(IDENTITY)
        self.send("connectInstrument")
        for reply, value, quality in [("0.24", 0.24, "ok"), ("9.91E37", None, "overload")]:
            with self.subTest(reply=reply):
                self.query.reset_mock()
                self.replies('"CONT"', reply)
                self.assertEqual(self.send("readInstrument", includeRange=True), {
                    "function": "CONT", "value": value, "unit": "Ω", "quality": quality, "range": 1000,
                })
                self.assertEqual([call.args[-1] for call in self.query.call_args_list],
                                 [b":SENS:FUNC?\n", b":READ?\n"])

    def test_temperature_reading_uses_the_instrument_units(self):
        self.replies(IDENTITY)
        self.send("connectInstrument")
        for response, unit in [("CELS", "°C"), ("FAHR", "°F"), ("KELV", "K")]:
            with self.subTest(response=response):
                self.query.reset_mock()
                self.replies("TEMP", response, "21.75")
                self.assertEqual(self.send("readInstrument"), {
                    "function": "TEMP", "value": 21.75, "unit": unit, "quality": "ok",
                })
                self.assertEqual([call.args[-1] for call in self.query.call_args_list],
                                 [b":SENS:FUNC?\n", b":TEMP:UNIT?\n", b":READ?\n"])

    def test_ac_voltage_reading_uses_the_instrument_units(self):
        self.replies(IDENTITY)
        self.send("connectInstrument")
        for response, unit in [("VOLT", "V"), ("DB", "dB"), ("DBM", "dBm")]:
            with self.subTest(response=response):
                self.query.reset_mock()
                self.replies("VOLT:AC", response, "1.25")
                self.assertEqual(self.send("readInstrument", includeRange=unit != "V"), {
                    "function": "VOLT:AC", "value": 1.25, "unit": unit, "quality": "ok",
                })
                self.assertEqual([call.args[-1] for call in self.query.call_args_list],
                                 [b":SENS:FUNC?\n", b":VOLT:AC:UNIT?\n", b":READ?\n"])
                self.assertEqual([call.kwargs for call in self.query.call_args_list],
                                 [{}, {}, {"timeout_ms": MEASUREMENT_TIMEOUT_MS}])

    def test_unsupported_function_or_unit_skips_measurement(self):
        self.replies(IDENTITY, "DIG:VOLT", "TEMP", "UNKNOWN", "VOLT:AC", "UNKNOWN")
        self.send("connectInstrument")
        self.assertEqual(self.send("readInstrument"), {
            "function": "DIG:VOLT", "value": None, "quality": "unavailable",
        })
        self.assertEqual(self.send("readInstrument"), {
            "function": "TEMP", "value": None, "quality": "unavailable",
        })
        self.assertEqual(self.send("readInstrument"), {
            "function": "VOLT:AC", "value": None, "quality": "unavailable",
        })
        self.assertEqual([call.args[-1] for call in self.query.call_args_list],
                         [b"*IDN?\n", b":SENS:FUNC?\n", b":SENS:FUNC?\n", b":TEMP:UNIT?\n",
                          b":SENS:FUNC?\n", b":VOLT:AC:UNIT?\n"])

    def test_overload_and_invalid_response_keep_the_session_connected(self):
        self.replies(IDENTITY, "RES", "9.91E37", "CAP", "NaN", "CURR:DC", "INVALID")
        self.send("connectInstrument")
        for function, unit, quality in [
            ("RES", "Ω", "overload"), ("CAP", "F", "unavailable"), ("CURR:DC", "A", "unavailable"),
        ]:
            with self.subTest(function=function):
                self.assertEqual(self.send("readInstrument", includeRange=True), {
                    "function": function, "value": None, "unit": unit, "quality": quality,
                })
        self.assertEqual(self.events, ["open"])

    def test_opt_in_reads_each_linear_range_after_measurement(self):
        cases = [
            ("VOLT:DC", b":VOLT:DC:RANG?\n", [], "V", "1E1"),
            ("VOLT:AC", b":VOLT:AC:RANG?\n", ["VOLT"], "V", "1E1"),
            ("CURR:DC", b":CURR:DC:RANG?\n", [], "A", "1E-2"),
            ("CURR:AC", b":CURR:AC:RANG?\n", [], "A", "1E-2"),
            ("RES", b":RES:RANG?\n", [], "Ω", "1E3"),
            ("FRES", b":FRES:RANG?\n", [], "Ω", "1E3"),
            ("CAP", b":CAP:RANG?\n", [], "F", "1E-8"),
        ]
        self.replies(IDENTITY)
        self.send("connectInstrument")
        for function, command, unit_response, unit, range_response in cases:
            with self.subTest(function=function):
                self.query.reset_mock()
                self.replies(function, *unit_response, "1.2E-9", range_response)
                self.assertEqual(self.send("readInstrument", includeRange=True), {
                    "function": function, "value": 1.2e-9, "unit": unit, "quality": "ok",
                    "range": float(range_response),
                })
                wire_commands = [b":SENS:FUNC?\n"]
                if unit_response:
                    wire_commands.append(b":VOLT:AC:UNIT?\n")
                wire_commands.extend([b":READ?\n", command])
                self.assertEqual([call.args[-1] for call in self.query.call_args_list], wire_commands)
                self.assertEqual(self.query.call_args.kwargs, {})

    def test_range_is_omitted_for_invalid_response_or_expired_budget(self):
        self.replies(IDENTITY)
        self.send("connectInstrument")
        dcv_reading = {"function": "VOLT:DC", "value": 1.25, "unit": "V", "quality": "ok"}
        for response in ("NaN", "Inf", "0", "-10", "INVALID"):
            with self.subTest(response=response):
                self.replies("VOLT:DC", "1.25", response)
                self.assertEqual(self.send("readInstrument", includeRange=True), dcv_reading)

        self.query.reset_mock()
        self.replies("VOLT:DC", "1.25", "FREQ:VOLT", "1.25")
        with patch("dmm6500.monotonic", side_effect=[0, 7.6]):
            self.assertEqual(self.send("readInstrument", includeRange=True), dcv_reading)
        self.assertEqual(self.send("readInstrument", includeRange=True), {
            "function": "FREQ", "value": 1.25, "unit": "Hz", "quality": "ok",
        })
        self.assertEqual([call.args[-1] for call in self.query.call_args_list],
                         [b":SENS:FUNC?\n", b":READ?\n", b":SENS:FUNC?\n", b":READ?\n"])

    def test_communication_failure_closes_session_and_allows_reconnect(self):
        self.query.side_effect = [
            {"status": "success", "response": IDENTITY},
            {"status": "timeout", "detail": "viRead: 0xBFFF0015"},
            {"status": "success", "response": IDENTITY},
        ]
        self.send("connectUsb")
        with self.assertRaisesRegex(SessionLost, "0xBFFF0015"):
            self.send("readUsbVoltage")
        self.assertEqual(self.events, ["open", "close"])
        self.send("connectUsb")
        self.sessions.close()
        self.assertEqual(self.events, ["open", "close", "open", "close"])
