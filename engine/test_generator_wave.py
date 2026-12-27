"""使用内存 VISA 会话验证 SDG 的专用上传路径，不连接真实设备。"""
import base64
import struct
import unittest
from unittest.mock import Mock, patch

from instrument_sessions import InstrumentSessions, SessionLost


def encode(raw):
    return base64.b64encode(raw).decode("ascii")


class GeneratorWaveTests(unittest.TestCase):
    def setUp(self):
        sessions = InstrumentSessions()
        self.dispatch = sessions.dispatch
        self.addCleanup(sessions.close)
        manager = Mock()
        self.device = manager.open_resource.return_value
        self.device.write_raw.side_effect = len
        self.enterContext(patch("visa_backends._load_pyvisa", return_value=manager))
        self.session = {
            "target": {"mode": "visa", "resource": "USB0::0xF4EC::0x1103::TEST::INSTR", "backend": "pyvisa-py"},
            "deviceId": "arb",
        }
        self.raw = struct.pack("<6h", -32767, 10, 0, 13, 59, 32767) * 4

    def connect(self, identity="Siglent Technologies,SDG1062X Plus,TEST,1.0", resource=None):
        if resource:
            self.session["target"]["resource"] = resource
        self.device.visalib.read.return_value = (identity.encode("ascii"), 0)
        self.dispatch({**self.session, "operation": "connectInstrument"})
        self.device.write_raw.reset_mock()

    def upload(self, **fields):
        return self.dispatch({**self.session, "operation": "uploadGeneratorWave", "channel": 2,
                              "name": "Test_Wave", "data": encode(self.raw), **fields})

    def calls(self):
        return [call.args[0] for call in self.device.write_raw.call_args_list]

    def test_write_raw_once_without_terminator_or_text_conversion(self):
        self.connect()
        self.device.visalib.read.side_effect = [(b"STLWVNM,abc,xyz\n", 0), (b"C2:OUTP OFF,LOAD,HZ,PLRT,NOR\n", 0)]
        self.assertEqual(self.upload(), {"response": ""})
        self.assertEqual(self.calls(), [b"STL? USER\n", b"C2:OUTP?\n", b"C2:WVDT WVNM,Test_Wave,WAVEDATA," + self.raw])

    def test_other_plus_model_and_maximum_length(self):
        self.connect("SIGLENT,SDG1022X Plus,TEST,1.0")
        self.device.visalib.read.side_effect = [(b"STL WVNM,EMPTY", 0), (b"C1:OUTP OFF", 0)]
        self.raw = bytes(32768)
        self.upload(channel=1)
        self.assertEqual(self.calls()[-1], b"C1:WVDT WVNM,Test_Wave,WAVEDATA," + self.raw)

    def test_invalid_payload_or_wrong_owner_does_not_even_query(self):
        self.connect()
        for fields in [
            {"channel": True}, {"channel": 0}, {"channel": 3}, {"channel": "1"}, {"name": "x;*RST"},
            {"name": "EMPTY"}, {"name": "a" * 17}, {"name": "bad/path"}, {"name": "x\n"},
            {"data": "?" * 64}, {"data": encode(bytes(46))}, {"data": encode(bytes(49))},
            {"data": encode(bytes(32770))}, {"data": encode(b"\x00\x80" * 24)}, {"deviceId": "other"},
        ]:
            with self.subTest(fields=list(fields)), self.assertRaises(ValueError):
                self.upload(**fields)
        self.device.write_raw.assert_not_called()

    def test_only_confirmed_sdg1000x_plus_on_usbtmc(self):
        for identity, resource in [
            ("SIGLENT,SDG1062X,TEST", None),
            ("SIGLENT,SDG1062X Plus,TEST", "TCPIP0::192.0.2.2::inst0::INSTR"),
            ("Other,SDG1062X Plus,TEST", None),
        ]:
            with self.subTest(identity=identity, resource=resource):
                self.connect(identity, resource or "USB0::0xF4EC::0x1103::TEST::INSTR")
                with self.assertRaisesRegex(ValueError, "GENERATOR_UNSUPPORTED"):
                    self.upload()
                self.device.write_raw.assert_not_called()
                self.dispatch({**self.session, "operation": "disconnectInstrument"})

    def test_no_overwrite_no_unknown_or_active_output(self):
        self.connect()
        for listing, output, problem in [
            (b"STLWVNM,Test_wave", b"", "EXISTS"),
            (b'STL WVNM,abc,"TEST_WAVE.bin"', b"", "EXISTS"),
            (b"STL M1,Sine", b"", "LIST"),
            (b'STL WVNM,"unterminated', b"", "LIST"),
            (b"STL WVNM,", b"", "LIST"),
            (b"EMPTY", b"C2:OUTP ON,LOAD,HZ", "OUTPUT"),
            (b"STL EMPTY", b"C1:OUTP OFF", "OUTPUT"),
            (b"STL WVNM,abc,", b"C2:OUTP UNKNOWN", "OUTPUT"),
        ]:
            self.device.visalib.read.side_effect = [(listing, 0), (output, 0)]
            with self.subTest(listing=listing, output=output), self.assertRaisesRegex(ValueError, "GENERATOR_OUTPUT_ACTIVE" if problem == "OUTPUT" else "GENERATOR_ARB_" + problem):
                self.upload()
        self.assertTrue(all(cmd in (b"STL? USER\n", b"C2:OUTP?\n") for cmd in self.calls()))

    def test_short_write_disconnects_and_never_retries(self):
        self.connect()
        self.device.visalib.read.side_effect = [(b"EMPTY", 0), (b"C2:OUTP OFF", 0)]
        self.device.write_raw.side_effect = lambda data: len(data) - int(b"WVDT" in data)
        with self.assertRaises(SessionLost):
            self.upload()
        self.device.close.assert_called_once()
        with self.assertRaises(SessionLost):
            self.upload()
        self.assertEqual(len(self.calls()), 3)
