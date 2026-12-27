"""只用内存中的 VISA 应答验证单帧读取和会话边界。"""

from contextlib import nullcontext
import json
import math
import struct
import unittest
from unittest.mock import Mock, patch

from instrument_sessions import InstrumentSessions, SessionLost
from visa_probe import BLOCK_CAPACITY, MAX_BLOCK_BYTES, MAX_REPLY, TIMEOUT_MS, VI_SUCCESS_MAX_CNT


def block(payload):
    size = str(len(payload)).encode()
    return b"#" + str(len(size)).encode() + size + payload + b"\n\n"


class ScopeFrameTests(unittest.TestCase):
    def setUp(self):
        self.sessions = InstrumentSessions()
        self.addCleanup(self.sessions.close)
        self.target = {"mode": "visa", "resource": "TCPIP0::scope.test::inst0::INSTR", "backend": "pyvisa-py"}
        self.commands = []
        self.replies = {
            b"*IDN?\n": b"Siglent Technologies,SDS1204X HD,TEST01,6.9.13\n",
            b":WAVeform:SOURce?\n": b"C1\n",
            b":WAVeform:WIDTh?\n": b"BYTE\n",
            b":WAVeform:INTerval?\n": b"1\n",
            b":TIMebase:SCALe?\n": b"1.0e-02\n",
            b":ACQuire:SRATe?\n": b"1e+07\n",
            b":ACQuire:POINts?\n": b"1.00E+06\n",
            b":TRIGger:STATus?\n": b"Trig'd\n",
            b":CHANnel1:SCALe?\n": b"0.002\n",
            b":CHANnel1:OFFSet?\n": b"0\n",
            b":WAVeform:DATA?\n": block(bytes([226, 0, 30, 10])),
        }
        self.manager = Mock()
        self.device = self.manager.open_resource.return_value
        self.enterContext(patch("visa_backends._load_pyvisa", return_value=self.manager))
        self.device.write_raw.side_effect = self.send
        self.device.visalib.read.side_effect = self.reply
        self.data_status = 0

    def send(self, command):
        self.assertTrue(command.endswith(b"?\n"))
        self.commands.append(command)
        return len(command)

    def reply(self, session, capacity):
        binary = self.commands[-1] == b":WAVeform:DATA?\n"
        self.assertEqual(capacity, BLOCK_CAPACITY if binary else MAX_REPLY)
        return self.replies[self.commands[-1]], self.data_status if binary else 0

    def request(self, operation, owner="scope", **fields):
        return self.sessions.dispatch({"operation": operation, "deviceId": owner, "target": self.target, **fields})

    def test_fresh_capture_empty_dat2_is_distinct_from_corrupt_blocks(self):
        self.request("connectInstrument")
        key = b":WAVeform:DATA?\n"
        self.replies[key] = b"C1:WF DAT2,#9000000000\n\n"
        with self.assertRaisesRegex(ValueError, "SCOPE_FRAME_NOT_READY"):
            self.request("readScopeFrame")
        self.replies[key] = b"C2:WF DAT2,#9000000000\n\n"
        with self.assertRaisesRegex(ValueError, "IEEE 488"):
            self.request("readScopeFrame")
        self.replies[key] = block(b"\x01\x02")
        self.assertEqual(self.request("readScopeFrame")["points"], 2)

    def test_pyvisa_full_stats_and_decimated_samples(self):
        # 显示抽取步长恰好跳过所有峰谷，全帧统计仍应保留它们。
        self.replies[b":WAVeform:DATA?\n"] = block(bytes([0, 30, 30, 30, 0, 0, 226, 226, 226, 0]) * 100_000)
        self.request("connectInstrument")
        result = self.request("readScopeFrame")
        self.assertEqual(result["points"], 1_000_000)
        self.assertEqual(result["rate"], 1e7)
        self.assertEqual(result["samples"], [0.0] * 10_000)
        self.assertAlmostEqual(result["interval"], 1e-5)
        self.assertAlmostEqual(result["secondsPerDiv"], 0.01)
        self.assertEqual(result["trigger"], "Trig'd")
        stats = result["stats"]
        self.assertAlmostEqual(stats["min"], -0.002)
        self.assertAlmostEqual(stats["max"], 0.002)
        self.assertAlmostEqual(stats["mean"], 0)
        self.assertAlmostEqual(stats["peakToPeak"], 0.004)
        self.assertAlmostEqual(stats["rms"], math.sqrt(0.6) * 0.002)
        self.assertAlmostEqual(stats["frequency"], 1e6)
        self.assertEqual(self.device.timeout, TIMEOUT_MS)
        self.assertEqual(self.commands, list(self.replies))
        self.assertEqual(self.request("exchangeInstrument", command="*IDN?", query=True)["response"],
                         self.replies[b"*IDN?\n"].decode().strip())
        self.manager.open_resource.assert_called_once()
        json.dumps(result, allow_nan=False)

    def test_system_visa_embedded_zero_and_lf_are_samples(self):
        self.target["backend"] = "system"
        visa = Mock()

        def write(session, command, size, written):
            written._obj.value = self.send(command)
            return 0

        def read(session, buffer, capacity, count):
            response, status = self.reply(session, capacity)
            count._obj.value = len(response)
            buffer[:len(response)] = response
            return status

        visa.viWrite.side_effect = write
        visa.viRead.side_effect = read
        visa.viSetAttribute.return_value = 0
        with patch("visa_backends.visa_session", return_value=nullcontext((visa, 1))):
            self.request("connectInstrument")
            frame = self.request("readScopeFrame")
        self.assertEqual(frame["channel"], 1)
        self.assertEqual(frame["points"], 4)
        self.assertAlmostEqual(frame["samples"][-1], 0.002 / 3)
        self.assertIsNone(frame["stats"]["frequency"])
        self.assertEqual(visa.viSetAttribute.call_args.args[-1], TIMEOUT_MS)

    def test_word_signed_byte_orders_offset_and_interval(self):
        self.replies.update({
            b":WAVeform:SOURce?\n": b"C3\n",
            b":WAVeform:WIDTh?\n": b"WORD\n",
            b":WAVeform:INTerval?\n": b"4\n",
            b":CHANnel3:SCALe?\n": b"1.5\n",
            b":CHANnel3:OFFSet?\n": b"-0.25\n",
        })
        self.request("connectInstrument")
        for order, fmt in [(b"LSB", "<"), (b"MSB", ">")]:
            self.replies[b":WAVeform:BYTeorder?\n"] = order
            self.replies[b":WAVeform:DATA?\n"] = block(struct.pack(fmt + "3h", -7680, 0, 7680))
            frame = self.request("readScopeFrame")
            self.assertEqual(frame["channel"], 3)
            self.assertEqual(frame["samples"], [-1.25, 0.25, 1.75])
            self.assertEqual(frame["interval"], 4e-7)
            self.assertAlmostEqual(frame["stats"]["mean"], 0.25)
            self.assertAlmostEqual(frame["stats"]["rms"], 1.25)

    def test_reject_invalid_and_oversized_replies_without_losing_session(self):
        self.request("connectInstrument")
        for command, value in [(b":WAVeform:SOURce?\n", b"C5"),
                               (b":WAVeform:WIDTh?\n", b"ASCII"),
                               (b":ACQuire:SRATe?\n", b"nan"),
                               (b":ACQuire:POINts?\n", str(MAX_BLOCK_BYTES + 1).encode())]:
            with self.subTest(command=command), patch.dict(self.replies, {command: value}):
                with self.assertRaises(ValueError):
                    self.request("readScopeFrame")
                self.assertNotIn(b":WAVeform:DATA?\n", self.commands)
        for bad in [b"#0", b"#1X", b"#11", b"#11x", b"#10", b"#21", b"#13abcend", b"garbage"]:
            with patch.dict(self.replies, {b":WAVeform:DATA?\n": bad}), self.assertRaises(ValueError):
                self.request("readScopeFrame")
        self.assertEqual(self.request("readScopeFrame")["points"], 4)
        self.device.close.assert_not_called()

    def test_deadline_is_shared_by_all_queries(self):
        self.request("connectInstrument")
        with patch("scope_waveform.time.monotonic", side_effect=[0.0, 1.0, 12.001]):
            with self.assertRaisesRegex(ValueError, "12 seconds"):
                self.request("readScopeFrame")
        self.assertEqual(self.commands, [b"*IDN?\n", b":WAVeform:SOURce?\n"])
        self.device.close.assert_not_called()

    def test_incomplete_visa_read_closes_session(self):
        self.request("connectInstrument")
        self.data_status = VI_SUCCESS_MAX_CNT
        with self.assertRaises(SessionLost):
            self.request("readScopeFrame")
        self.device.close.assert_called_once()
        self.assertEqual(self.device.timeout, TIMEOUT_MS)
        self.assertFalse(self.sessions.sessions)

    def test_requires_expected_identity_and_ownership_before_sending(self):
        with self.assertRaises(SessionLost):
            self.request("readScopeFrame")
        for identity in [b"Other,SDS1204X HD,A,B", b"Siglent Technologies,SDS1204X HD Pro,A,B"]:
            self.replies[b"*IDN?\n"] = identity
            self.request("connectInstrument")
            with self.assertRaisesRegex(ValueError, "another instrument"):
                self.request("readScopeFrame", owner="other")
            with self.assertRaisesRegex(ValueError, "UNSUPPORTED_SCOPE"):
                self.request("readScopeFrame")
            self.request("disconnectInstrument")
        self.assertEqual(self.commands, [b"*IDN?\n"] * 2)
