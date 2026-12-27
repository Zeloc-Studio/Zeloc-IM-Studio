import sys
import types
import unittest
from unittest.mock import patch

from instrument_sessions import InstrumentSessions, SessionLost
from serial_session import serial_resource
from visa_probe import MAX_REPLY


CONFIG = {"mode": "serial", "port": "Com0014", "baudRate": 9600, "dataBits": 8, "parity": "none",
          "stopBits": 1, "flowControl": "none", "terminator": "lf"}


class FakeSerial:
    def __init__(self, replies, settings):
        self.replies = replies
        self.settings = settings
        self.commands = []
        self.read_sizes = []
        self.pending = b""
        self.port = settings["port"]
        self.dtr = True
        self.rts = True
        self.closed = True

    def open(self):
        self.closed = False

    def close(self):
        self.closed = True

    def write(self, wire):
        self.commands.append(wire)
        self.pending = self.replies.get(wire, b"")
        return len(wire)

    def read(self, count):
        self.read_sizes.append(count)
        fragment, self.pending = self.pending[:count], self.pending[count:]
        return fragment

    @property
    def in_waiting(self):
        return len(self.pending)


class SerialSessionTests(unittest.TestCase):
    def setUp(self):
        self.opened = []
        self.replies = {}
        driver = types.ModuleType("serial")
        driver.SerialTimeoutException = type("SerialTimeoutException", (OSError,), {})

        def stream(**settings):
            result = FakeSerial(self.replies, settings)
            self.opened.append(result)
            return result

        driver.Serial = stream
        self.enterContext(patch.dict(sys.modules, {"serial": driver}))
        self.sessions = InstrumentSessions()
        self.addCleanup(self.sessions.close)

    def send(self, operation, target=CONFIG, device="instrument", **options):
        return self.sessions.dispatch({"operation": operation, "target": target, "deviceId": device, **options})

    @patch("serial_session.sleep")
    def test_34401a_handshake_and_serial_remote(self, pause):
        self.replies[b"*IDN?\n"] = b"HEWLETT-PACKARD,34401A,0,11-5-3\r\n"
        self.replies[b"FUNC?\n"] = b'"VOLT:DC"\r\n'
        for flow in ("dtr-high", "dtr-dsr"):
            config = {**CONFIG, "stopBits": 2, "flowControl": flow}
            result = self.send("probeInstrument", config, serialRemote=True)
            self.assertEqual(result["status"], "success")
            self.assertEqual(self.opened[-1].commands, [b"SYST:REM\n", b"*IDN?\n", b"SYST:LOC\n"])
            self.send("connectInstrument", config, serialRemote=True)
            stream = self.opened[-1]
            self.assertTrue(stream.dtr)
            self.assertEqual(stream.settings["dsrdtr"], flow == "dtr-dsr")
            self.assertEqual(stream.settings["stopbits"], 2)
            self.assertEqual(self.send("exchangeInstrument", config, command="FUNC?", query=True)["response"], '"VOLT:DC"')
            self.send("disconnectInstrument", config)
            self.assertEqual(stream.commands, [b"SYST:REM\n", b"*IDN?\n", b"FUNC?\n", b"SYST:LOC\n"])

    def test_meter_delays_match_real_serial_trace(self):
        # 旧版在三次 CONF 写入后紧跟 FUNC?，仪器切档未完成。模拟尚未就绪的串口。
        elapsed = 0.0
        ready = 0.0
        original = FakeSerial.write

        def advance(delta):
            nonlocal elapsed
            elapsed += delta

        def check_timing(stream, wire):
            nonlocal ready
            self.assertGreaterEqual(elapsed, ready - 1e-8, wire)
            if wire in (b"SYST:REM\n", b"CONF:VOLT:AC\n", b"CONF:VOLT:DC\n", b"VOLT:DC:NPLC 1\n"):
                ready = elapsed + 0.5
            elif wire == b"*IDN?\n":
                ready = elapsed + 0.1
            else:
                ready = elapsed + 0.02
            return original(stream, wire)

        self.replies.update({b"*IDN?\n": b"HEWLETT-PACKARD,34401A,0,11-5-3\r\n",
                             b"FUNC?\n": b'"VOLT"\r\n', b"VOLT:DC:NPLC?\n": b"1\r\n"})
        config = {**CONFIG, "stopBits": 2, "flowControl": "dtr-high"}
        with patch("serial_session.sleep", side_effect=advance), patch.object(FakeSerial, "write", check_timing):
            self.send("connectInstrument", config, serialRemote=True)
            for cmd in ("FUNC?", "VOLT:DC:NPLC?", "CONF:VOLT:AC", "FUNC?", "CONF:VOLT:DC", "FUNC?",
                        "VOLT:DC:NPLC 1", "VOLT:DC:NPLC?"):
                self.send("exchangeInstrument", config, command=cmd, query=cmd.endswith("?"))
            self.send("disconnectInstrument", config)
        self.assertEqual(self.opened[-1].commands[-1], b"SYST:LOC\n")

    @patch("serial_session.sleep")
    def test_serial_timing_does_not_follow_port_to_other_device(self, pause):
        for name in ("34401A", "34401A-S", "34461A"):
            self.replies[b"*IDN?\n"] = ("Agilent Technologies," + name + ",0,1\n").encode()
            self.send("connectInstrument")
            pause.reset_mock()
            self.send("exchangeInstrument", command="CONF:RES", query=False)
            if name == "34401A":
                pause.assert_called_once_with(0.5)
            else:
                pause.assert_not_called()
            self.send("disconnectInstrument")

    @patch("serial_session.sleep")
    def test_34401a_late_reply_and_incomplete_line(self, pause):
        self.replies[b"*IDN?\n"] = b"HEWLETT-PACKARD,34401A,0,1\r\n"
        config = {**CONFIG, "stopBits": 2, "flowControl": "dtr-dsr"}
        self.send("connectInstrument", config, serialRemote=True)
        stream = self.opened[-1]
        clock = 0.0

        def reply(count):
            nonlocal clock
            clock += 0.25
            if clock == 3.0:
                return b'"VOLT"\r'
            if clock == 3.25:
                return b"\n"
            return b""

        with patch("serial_session.monotonic", side_effect=lambda: clock), patch.object(stream, "read", reply):
            self.assertEqual(self.send("exchangeInstrument", config, command="FUNC?", query=True)["response"], '"VOLT"')
            with self.assertRaisesRegex(SessionLost, "timed out"):
                self.send("exchangeInstrument", config, command="VOLT:DC:RANG?", query=True)
        self.assertTrue(stream.closed)
        self.assertEqual(stream.commands[-2:], [b"FUNC?\n", b"VOLT:DC:RANG?\n"])

    def test_no_cleanup_command_after_unfinished_query(self):
        self.replies[b"*IDN?\n"] = b"incomplete"
        with patch("serial_session.monotonic", side_effect=(step * 0.2 for step in range(200))):
            report = self.send("probeInstrument", serialRemote=True)
            self.assertEqual(report["status"], "incomplete")
            with self.assertRaisesRegex(OSError, "timed out"):
                self.send("connectInstrument", serialRemote=True)
            for stream in self.opened:
                self.assertEqual(stream.commands, [b"SYST:REM\n", b"*IDN?\n"])
                self.assertTrue(stream.closed)

    def test_supply_serial_session_enters_remote_and_returns_to_local(self):
        self.replies[b"*IDN?\n"] = b"Keithley instruments,2231A-30-3,1,1.04\n"
        self.assertEqual(self.send("probeInstrument", supplyRemote=True)["status"], "success")
        self.assertTrue(self.opened[0].closed)
        self.assertEqual(self.opened[0].commands, [b"SYST:REM\n", b"*IDN?\n", b"SYST:LOC\n"])
        self.send("connectInstrument", supplyRemote=True)
        self.assertEqual(self.opened[1].commands, [b"SYST:REM\n", b"*IDN?\n"])
        self.send("disconnectInstrument")
        self.assertTrue(self.opened[1].closed)
        self.assertEqual(self.opened[1].commands, self.opened[0].commands)

    def test_serial_open_errors_and_active_session_are_distinct(self):
        for error, status, marker in [
            (PermissionError("denied"), "serialBusy", "SERIAL_BUSY:"),
            (OSError("could not open port 'COM16': PermissionError(13, '拒绝访问。', None, 5)"), "serialBusy", "SERIAL_BUSY:"),
            (OSError("could not open port 'COM16': FileNotFoundError(2, 'missing', None, 2)"), "serialMissing", "SERIAL_MISSING:"),
            (OSError("unsupported settings"), "serialConnectFailed", "unsupported settings"),
        ]:
            with self.subTest(status=status), patch.object(FakeSerial, "open", side_effect=error):
                report = self.send("probeInstrument", serialRemote=True)
                self.assertEqual((report["status"], report["sent"]), (status, False))
                with self.assertRaisesRegex(OSError, marker):
                    self.send("connectInstrument", serialRemote=True)
                self.assertFalse(self.opened[-1].commands)
                self.assertFalse(self.sessions.sessions)

    def test_probe_without_identity_does_not_enter_remote_mode(self):
        report = self.send("probeInstrument", identityQuery=None, supplyRemote=True)
        self.assertEqual((report["status"], report["sent"]), ("success", False))
        self.assertEqual(self.opened[0].commands, [])
        self.assertTrue(self.opened[0].closed)

    def test_failed_remote_write_attempts_to_restore_local_mode_and_releases_port(self):
        original = FakeSerial.write

        def fail_after_write(stream, wire):
            written = original(stream, wire)
            if wire == b"SYST:REM\n":
                raise OSError("Failed after writing command")
            return written

        with patch.object(FakeSerial, "write", fail_after_write):
            self.assertEqual(self.send("probeInstrument", supplyRemote=True)["status"], "sendFailed")
            with self.assertRaisesRegex(OSError, "after writing"):
                self.send("connectInstrument", supplyRemote=True)
        self.assertEqual(len(self.opened), 2)
        for stream in self.opened:
            self.assertTrue(stream.closed)
            self.assertEqual(stream.commands, [b"SYST:REM\n", b"SYST:LOC\n"])

    def test_aliases_share_a_port_and_probe_does_not_open_it_twice(self):
        self.replies.update({b"*IDN?\n": b"Vendor,Supply,00,1.0\r\n", b"MEAS:VOLT?\n": b"1.2\n"})
        self.assertEqual(self.send("connectInstrument")["identity"], "Vendor,Supply,00,1.0")
        stream = self.opened[0]
        self.assertEqual((stream.port, stream.dtr, stream.rts), ("COM14", False, False))
        self.assertEqual(stream.settings["baudrate"], 9600)
        alias = {**CONFIG, "port": "com14"}
        with self.assertRaisesRegex(ValueError, "another instrument profile"):
            self.send("connectInstrument", alias, device="other")
        report = self.send("probeInstrument", alias)
        self.assertEqual(report["status"], "serialInUse")
        self.assertFalse(report["sent"])
        self.assertEqual(self.send("exchangeInstrument", alias, command="MEAS:VOLT?", query=True)["response"], "1.2")
        self.assertEqual(stream.commands, [b"*IDN?\n", b"MEAS:VOLT?\n"])
        self.send("disconnectInstrument", alias)
        self.assertTrue(stream.closed)
        self.assertEqual(len(self.opened), 1)

    def test_probe_and_explicit_write_honor_terminator_without_extra_commands(self):
        for ending, wire in (("crlf", b"\r\n"), ("cr", b"\r")):
            with self.subTest(ending=ending):
                self.replies[b"*IDN?" + wire] = b"Other,Meter,0,2.0" + wire
                target = {**CONFIG, "port": "COM5", "terminator": ending, "baudRate": 19200,
                          "dataBits": 7, "parity": "even", "stopBits": 2, "flowControl": "xon-xoff"}
                self.assertEqual(self.send("probeInstrument", target)["response"], "Other,Meter,0,2.0")
                diagnostic = self.opened[-1]
                self.assertTrue(diagnostic.closed)
                self.assertEqual(diagnostic.commands, [b"*IDN?" + wire])
                self.send("connectInstrument", target, identityQuery=None)
                self.send("exchangeInstrument", target, command="INST:NSEL 2", query=False)
                stream = self.opened[-1]
                self.assertEqual(stream.commands, [b"INST:NSEL 2" + wire])
                self.assertEqual(
                    [stream.settings[field] for field in ("baudrate", "bytesize", "parity", "stopbits", "xonxoff")],
                    [19200, 7, "E", 2, True],
                )
                self.send("disconnectInstrument", target)

    def test_partial_response_and_timeout_close_the_session(self):
        self.replies[b"READ?\n"] = b"partial"
        with patch("serial_session.monotonic", side_effect=(step * 0.1 for step in range(100))):
            self.send("connectInstrument", identityQuery=None)
            with self.assertRaisesRegex(SessionLost, "timed out"):
                self.send("exchangeInstrument", command="READ?", query=True)
            self.assertTrue(self.opened[-1].closed)
            with self.assertRaises(SessionLost):
                self.send("exchangeInstrument", command="READ?", query=True)
            report = self.send("probeInstrument")
        self.assertEqual((report["status"], report["sent"]), ("timeout", True))

    def test_buffered_response_is_read_in_chunks_across_split_crlf(self):
        body = b"x" * 511
        target = {**CONFIG, "terminator": "crlf"}
        self.replies[b"READ?\r\n"] = body + b"\r\n"
        self.send("connectInstrument", target, identityQuery=None)
        self.assertEqual(self.send("exchangeInstrument", target, command="READ?", query=True)["response"],
                         body.decode("ascii"))
        self.assertEqual(self.opened[-1].read_sizes, [512, 1])
        self.replies[b"READ?\r\n"] = b"old\r\nextra\r\n"
        with self.assertRaisesRegex(SessionLost, "one bounded ASCII line"):
            self.send("exchangeInstrument", target, command="READ?", query=True)
        self.assertTrue(self.opened[-1].closed)

    def test_cr_writes_allow_crlf_replies_in_the_same_or_next_chunk(self):
        target = {**CONFIG, "terminator": "cr"}
        self.replies[b"*IDN?\r"] = b"Vendor,Instrument,01,1\r\n"
        self.replies[b"READ?\r"] = b"\n1.2\r"
        self.assertEqual(self.send("connectInstrument", target)["identity"], "Vendor,Instrument,01,1")
        self.assertEqual(self.send("exchangeInstrument", target, command="READ?", query=True)["response"], "1.2")

    def test_malformed_config_and_bounded_response(self):
        for key, value in [
            ("port", "COM0"), ("port", "COM4294967296"), ("port", r"\\.\COM14"),
            ("baudRate", True), ("dataBits", 9), ("parity", []), ("stopBits", True),
            ("flowControl", ""), ("terminator", "none"),
        ]:
            with self.subTest(key=key, value=value):
                self.assertIsNone(serial_resource({**CONFIG, key: value}))
        self.assertEqual(self.send("probeInstrument", {**CONFIG, "port": "LPT14"})["status"], "invalidTarget")
        self.assertEqual(self.opened, [])
        self.replies[b"*IDN?\n"] = b"a" * (MAX_REPLY + 1) + b"\n"
        result = self.send("probeInstrument")
        self.assertEqual(result["status"], "invalidReply")
        self.assertLessEqual(len(result["response"]), MAX_REPLY)
        self.assertTrue(self.opened[-1].closed)


if __name__ == "__main__":
    unittest.main()
