"""覆盖分块统计的码值换算、跨块迟滞和超时边界，不接触仪器。"""

from array import array
from math import sqrt
import time
import unittest
from unittest.mock import patch

from scope_waveform import _statistics


def stats(codes):
    return _statistics(codes, 0.25, -1.0, 1e-6, time.monotonic() + 10)


class WaveformStatisticsTests(unittest.TestCase):
    def test_all_byte_codes_with_signed_and_unsigned_offsets(self):
        for kind in ("b", "B"):
            with self.subTest(kind=kind), patch("scope_waveform._CHUNK_POINTS", 113):
                codes = array(kind, bytes(range(256)) * 3 + bytes([128, 255, 130]))
                volts = [code * 0.25 + 1.0 for code in codes]
                result = stats(codes)
                self.assertEqual(result["min"], min(volts))
                self.assertEqual(result["max"], max(volts))
                self.assertEqual(result["peakToPeak"], max(volts) - min(volts))
                self.assertAlmostEqual(result["mean"], sum(volts) / len(volts))
                self.assertAlmostEqual(result["rms"], sqrt(sum(v * v for v in volts) / len(volts)))

    def test_rising_edges_span_multiple_chunks_and_midband(self):
        for kind, center in [("b", -8), ("B", 135), ("h", -20_000)]:
            with self.subTest(kind=kind), patch("scope_waveform._CHUNK_POINTS", 4):
                # 低电平之后跨过整块迟滞带，随后连续多个高电平应只触发一次。
                codes = array(kind, [center + x for x in [0, 0, -20, -20, 0, 0, 0, 0, 20, 20]] * 4)
                self.assertAlmostEqual(stats(codes)["frequency"], 100_000)

    def test_no_frequency_on_dc_noisy_or_irregular_signal(self):
        for pattern in [[-128] * 10, [0, 3] * 6, [0, 20] * 6, [0, 20, 20, 0, 20, 20, 20, 20, 0, 20]]:
            with self.subTest(pattern=pattern):
                self.assertIsNone(stats(array("b", pattern))["frequency"])

    def test_frequency_pass_uses_frame_deadline(self):
        with patch("scope_waveform._CHUNK_POINTS", 4), patch(
            "scope_waveform.time.monotonic", side_effect=[0.0, 0.5, 0.75, 1.0]
        ), self.assertRaisesRegex(ValueError, "12 seconds"):
            _statistics(array("b", [-128, 0, 127, 0] * 2), 0.25, 0, 1e-6, 1.0)
