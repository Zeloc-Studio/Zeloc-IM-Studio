"""只使用模拟会话和内存字节流验证各示波器方言、单位、前言和传输边界。"""

from contextlib import nullcontext
import io
import unittest
from unittest.mock import patch

from instrument_sessions import InstrumentSessions
from scope_drivers import scope_profile
from tcp_session import TcpError, exchange as tcp_exchange, tcp_session


class ScopeDriverTests(unittest.TestCase):
    def test_identity_includes_vendor_exact_model_and_channel_count(self):
        examples = {
            "SIGLENT TECHNOLOGIES,SDS824X HD": ("siglent", 4),
            "Siglent Technologies,SDS1202XHD": ("siglent", 2),
            "Siglent Technologies,SDS2354X HD": ("siglent", 4),
            "SIGLENT TECHNOLOGIES,SDS2102X Plus": ("siglent-plus", 2),
            "SIGLENT TECHNOLOGIES,SDS2354X Plus": ("siglent-plus", 4),
            "RIGOL TECHNOLOGIES,DS1074Z-S Plus": ("rigol", 4),
            "RIGOL TECHNOLOGIES,DS1202Z-E": ("rigol", 2),
            "RIGOL TECHNOLOGIES,DS2302A": ("rigol", 2),
            "RIGOL TECHNOLOGIES,MSO2102A-S": ("rigol", 2),
            "RIGOL TECHNOLOGIES,MSO5072": ("rigol", 2),
            "RIGOL TECHNOLOGIES,DHO812": ("rigol", 2),
            "RIGOL TECHNOLOGIES,DHO914S": ("rigol", 4),
            "RIGOL TECHNOLOGIES,DHO4204": ("rigol", 4),
            "Rigol Technologies,DHO1202": ("rigol", 2),
            "Keysight Technologies,DSOX1102G": ("keysight", 2),
            "Agilent Technologies,DSO-X 2014A": ("keysight", 4),
            "KEYSIGHT TECHNOLOGIES,MSOX3022T": ("keysight", 2),
            "UNI-T Technologies, UPO2104CS": ("unit", 4),
            "UNI-T Technologies, MSO2102CS": ("unit", 2),
            "RIGOL TECHNOLOGIES,DS1054Z custom": None,
            "other,DS1054Z": None,
            "AGILENT TECHNOLOGIES,DSOX1204G": None,
            "Siglent Technologies,SDS1204X-E": None,
            "UNI-T Technologies,UPO2102E": None,
        }
        for identity, profile in examples.items():
            with self.subTest(identity=identity):
                self.assertEqual(scope_profile(identity + ",serial,version"), profile)

    def setUp(self):
        self.sessions = InstrumentSessions()
        self.addCleanup(self.sessions.close)
        self.calls = []
        self.responses = {
            "*IDN": "RIGOL TECHNOLOGIES,DS1054Z,TEST,1",
            ":WAVeform:SOURce": "CHAN1", ":WAVeform:FORMat": "BYTE",
            ":WAVeform:MODE": "NORM", ":WAVeform:POINts:MODE": "NORMal",
            ":WAVeform:UNSigned": "1",
            ":WAVeform:PREamble": "0,0,4,1,2e-6,-6E-6,1,0.01,2,127",
            ":WAVeform:DATA": b"#800000004\x7f\x80\x81\x82\n",
            ":TIMebase:MAIN:SCALe": "2e-04", ":TIMebase:SCALe": "2e-04",
            ":ACQuire:SRATe": "1e9", ":CHANnel1:SCALe": "0.25", ":CHANnel1:OFFSet": "0.025",
            ":TRIGger:STATus": "STOP", ":OPERegister:CONDition": "+0",
        }
        self.target = {"mode": "visa", "resource": "TCPIP0::scope.test::inst0::INSTR", "backend": "system"}
        for name in ("system_visa_session", "_usb_session", "tcp_session", "serial_session"):
            self.enterContext(patch("instrument_sessions." + name, return_value=nullcontext(self.exchange)))

    def exchange(self, command, query, **kwargs):
        self.assertTrue(query)
        self.assertTrue(command.endswith(b"?\n"))
        cmd = command[:-2].decode()
        self.calls.append(cmd)
        self.assertEqual(kwargs.get("binary", False), cmd == ":WAVeform:DATA")
        return self.responses[cmd]

    def request(self, op="readScopeFrame"):
        return self.sessions.dispatch({"operation": op, "target": self.target, "deviceId": "fixture"})

    def test_rigol_screen_preamble_units_and_unsigned_bytes(self):
        self.request("connectInstrument")
        frame = self.request()
        self.assertAlmostEqual(frame["originSeconds"], -8e-6)
        self.assertAlmostEqual(frame["offset"], 0.025)
        self.assertEqual(frame["rate"], 1e9)
        self.assertEqual(frame["interval"], 2e-6)
        self.assertAlmostEqual(frame["samples"][0], -0.02)
        self.assertAlmostEqual(frame["stats"]["max"], 0.01)
        self.assertEqual(frame["points"], 4)

    def test_keysight_offset_and_operation_register_via_usb(self):
        self.target = {"mode": "usb", "resource": "USB0::0x2A8D::0x1234::SERIAL::INSTR"}
        self.responses["*IDN"] = "KEYSIGHT TECHNOLOGIES,DSOX1204G,TEST,1"
        self.request("connectInstrument")
        for register, state in [("+8", "TD"), ("40", "WAIT"), ("0", "STOP")]:
            self.responses[":OPERegister:CONDition"] = register
            frame = self.request()
            self.assertEqual(frame["trigger"], state)
            self.assertAlmostEqual(frame["samples"][0], 2.0)
            self.assertAlmostEqual(frame["stats"]["max"], 2.03)
        self.responses[":WAVeform:DATA"] = b"#14\x00\x80\x81\x82\n"
        with self.assertRaisesRegex(ValueError, "KEYSIGHT_WAVEFORM_CLIPPED"):
            self.request()
        self.responses[":WAVeform:UNSigned"] = "0"
        with self.assertRaisesRegex(ValueError, "KEYSIGHT_WAVEFORM_FORMAT"):
            self.request()

    def test_unit_cs_uses_preamble_instead_of_unsupported_sample_rate_query(self):
        self.responses.update({"*IDN": "UNI-T Technologies, UPO2102CS,T,V", ":WAVeform:SOURce": "CHANnel1",
                               ":WAVeform:PREamble": "1,0,0,1,8e-9,-6e-6,0,4e-2,0,100"})
        self.request("connectInstrument")
        frame = self.request()
        self.assertNotIn(":ACQuire:SRATe", self.calls)
        self.assertAlmostEqual(frame["rate"], 125e6)
        self.assertAlmostEqual(frame["samples"][0], 1.08)
        self.assertEqual(frame["points"], 4)
        self.responses[":WAVeform:SOURce"] = "CHAN3"
        with self.assertRaisesRegex(ValueError, "available analog"):
            self.request()

    def test_incompatible_mode_and_bad_preamble_leave_session_connected(self):
        self.request("connectInstrument")
        for cmd, value in [(":WAVeform:MODE", "RAW"), (":WAVeform:FORMat", "ASC"),
                           (":WAVeform:PREamble", "0,0,4,1,0,1,1,1,1,1"),
                           (":WAVeform:PREamble", "0,0,4,1,nan,1,1,1,1,1"),
                           (":WAVeform:PREamble", "0,0,4"), (":WAVeform:DATA", b"#13abc\n")]:
            with self.subTest(cmd=cmd), patch.dict(self.responses, {cmd: value}), self.assertRaises(ValueError):
                self.request()
        self.assertEqual(self.request()["points"], 4)
        self.assertEqual(self.calls.count("*IDN"), 1)

    def test_serial_read_frame_rejected_without_sending_or_closing(self):
        self.target = {"mode": "serial", "port": "COM9", "baudRate": 9600, "dataBits": 8,
                       "stopBits": 1, "parity": "none", "flowControl": "none", "terminator": "lf"}
        self.request("connectInstrument")
        with self.assertRaisesRegex(ValueError, "UNSUPPORTED_SCOPE"):
            self.request()
        self.assertEqual(self.calls, ["*IDN"])
        self.assertTrue(self.sessions.sessions)

    def test_sds_plus_requires_supported_resolution_and_width(self):
        self.target = {"mode": "tcp", "host": "fixture.invalid", "port": 5025}
        self.responses.update({"*IDN": "Siglent Technologies,SDS2102X Plus,T,V", ":WAVeform:SOURce": "C1",
                               ":ACQuire:RESolution": "10Bits", ":WAVeform:WIDTh": "BYTE",
                               ":WAVeform:INTerval": "1", ":ACQuire:POINts": "4"})
        self.request("connectInstrument")
        with self.assertRaisesRegex(ValueError, "SIGLENT_WAVEFORM_FORMAT"):
            self.request()
        self.assertNotIn(":WAVeform:DATA", self.calls)
        self.responses[":ACQuire:RESolution"] = "8Bits"
        frame = self.request()
        self.assertAlmostEqual(frame["samples"][1], -128 * 0.25 / 30 - 0.025)


class TcpBlockTests(unittest.TestCase):
    def test_fragmented_blocks_preserve_samples_and_next_text_reply(self):
        for suffix in [b"", b"\n", b"\r\n", b"\n\n"]:
            with self.subTest(suffix=suffix), patch("tcp_session.socket.create_connection") as connect:
                stream = connect.return_value
                payload = b"#14\x00\xff\r\n"
                wire = io.BytesIO((payload + suffix) * 2 + b"STOP\n")
                stream.recv.side_effect = lambda size: wire.read(min(size, 1))
                with tcp_session(("fixture.invalid", 5555)) as exchange:
                    for _ in range(2):
                        self.assertEqual(exchange(b":WAV:DATA?\n", True, binary=True), payload)
                    exchange(b":RUN\n", False)
                    self.assertEqual(exchange(b":TRIG:STAT?\n", True), "STOP")

    def test_bad_tcp_lengths_and_unsupported_reply(self):
        with patch("tcp_session.socket.create_connection") as connect:
            stream = connect.return_value
            for malformed in [b"#12x", b"#0", b"#190", b"#9x", b"#899999999"]:
                stream.recv.side_effect = io.BytesIO(malformed).read
                with self.subTest(malformed=malformed), self.assertRaises(TcpError):
                    tcp_exchange(stream, b":WAV:DATA?\n", True, binary=True)
            stream.recv.side_effect = io.BytesIO(b"UNSUPPORTED\n").read
            with self.assertRaisesRegex(ValueError, "text response"):
                tcp_exchange(stream, b":WAV:DATA?\n", True, binary=True)
