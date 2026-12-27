"""厂商 SDK 的应答解析和边界。"""

import unittest

from vendor_sdk import parse_vendor_response as parse


class TestVendorSdk(unittest.TestCase):
    def test_decimal_and_booleans(self):
        result = parse("12 mV, 1.5 MHz, ON, 2pF, -4.0e-3 A")
        self.assertTrue(result["ok"])
        self.assertEqual(result["library"], "RsInstrument")
        self.assertEqual([v["value"] for v in result["values"]], [0.012, 1.5e6, True, 2e-12, -0.004])
        self.assertEqual([v["unit"] for v in result["values"]], ["V", "Hz", "", "F", "A"])
        self.assertIs(parse("OFF")["values"][0]["value"], False)
        self.assertIs(type(parse("1")["values"][0]["value"]), float)

    def test_suffixes(self):
        for unit in ["μA", "uA", "µA"]:
            self.assertEqual(parse("1"+unit)["values"][0]["value"], 1e-6)
        self.assertEqual(parse("1m")["values"][0]["unit"], "m")
        self.assertEqual(parse("1mHz")["values"][0]["value"], 0.001)
        self.assertEqual(parse("1MHz")["values"][0]["value"], 1e6)
        self.assertEqual(parse(".1mV")["values"][0]["value"], .0001)

    def test_rejections(self):
        self.assertEqual(parse(None)["code"], "empty")
        self.assertEqual(parse("1"*4097)["code"], "too_long")
        self.assertEqual(parse("0,"*128+"0")["code"], "too_long")
        self.assertEqual(len(parse("0,"*127+"0")["values"]), 128)
        for token in ["nan", "MAX", "1e309", "3e-400", "DC", "", "1k", "NaN", "query()", "1;2", "1 V?"]:
            self.assertEqual(parse("1,"+token), {"ok": False, "code":"unsupported", "index":1})
