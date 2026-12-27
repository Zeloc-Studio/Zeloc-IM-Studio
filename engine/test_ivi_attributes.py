"""校验离线属性表，无需 IVI 驱动、PDF 或连接仪器。"""
import json
from pathlib import Path
import unittest

from ivi_inventory import CLASSES


CATALOG = json.loads(Path(__file__).with_name("ivi_attributes.json").read_text(encoding="utf8"))
INDEX = {name: {row["key"]: row for row in rows} for name, rows in CATALOG.items()}


class ClassAttributeTests(unittest.TestCase):
    def test_classes_and_access(self):
        expected = {
            "IviScope": (44, 40), "IviDmm": (26, 23), "IviFgen": (80, 65),
            "IviDCPwr": (9, 9), "IviACPwr": (40, 22), "IviSwtch": (26, 8),
            "IviPwrMeter": (18, 18), "IviSpecAn": (52, 44), "IviRFSigGen": (106, 91),
            "IviCounter": (65, 65), "IviDownconverter": (43, 37),
            "IviUpconverter": (83, 73), "IviDigitizer": (97, 85),
        }
        self.assertEqual(set(CATALOG), set(CLASSES))
        for name, rows in CATALOG.items():
            with self.subTest(name=name):
                self.assertEqual((len(rows), sum(row["write"] for row in rows)), expected[name])
                self.assertEqual(len({r["id"] for r in rows}), len(rows))
                self.assertEqual(len(INDEX[name]), len(rows))
                for key in ("SIMULATE", "CACHE", "RANGE_CHECK", "IO_RESOURCE_DESCRIPTOR", "SPY"):
                    self.assertNotIn(key, INDEX[name])

    def test_schema_and_selection(self):
        for name, fields in INDEX.items():
            for key, row in fields.items():
                with self.subTest(name=name, key=key):
                    self.assertTrue(1250000 <= row["id"] < 1350000)
                    self.assertIsInstance(row["write"], bool)
                    self.assertIn(row["type"], {"Boolean", "String", "Int32", "Int64", "Real64"})
                    self.assertRegex(key, r"^[A-Z][A-Z0-9_]*$")
                    self.assertRegex(row["label"], r"[\u4e00-\u9fff]")
                    self.assertGreater(row["page"], 0)
                    self.assertIn(row["scope"], ("", "Channel", "OutputChannel", "OutputPhase",
                                                 "Trace", "TriggerSource", "ArmSource",
                                                 "DataMarker", "SparseMarker"))
                    if "selector" in row:
                        selector = fields[row["selector"]]
                        self.assertEqual(row["scope"], "")
                        self.assertEqual(selector["type"], "String")
                        self.assertEqual(selector["scope"], "")
                        self.assertTrue(selector["write"])
                        self.assertNotIn("selector", selector)
                    if "options" in row:
                        self.assertIn(row["type"], ("Int32", "Real64"))
                        options = row["options"]
                        self.assertEqual(len(options), len(set(item["value"] for item in options)))
                        for option in options:
                            self.assertIsInstance(option["value"], (float, int))
                            self.assertTrue(option["label"])

    def test_read_only_fields_and_ambiguous_sdk_comments(self):
        for name, key in [
            ("IviSpecAn", "TRACE_SIZE"), ("IviSpecAn", "MARKER_AMPLITUDE"),
            ("IviRFSigGen", "AM_NOMINAL_VOLTAGE"), ("IviRFSigGen", "LF_GENERATOR_COUNT"),
            ("IviSwtch", "MAX_SWITCHING_DC_CURRENT"), ("IviFgen", "MAX_WAVEFORM_SIZE64"),
            ("IviDigitizer", "IS_IDLE"), ("IviScope", "HORZ_SAMPLE_RATE"),
            ("IviDmm", "AUTO_RANGE_VALUE"), ("IviUpconverter", "IF_INPUT_FREQUENCY"),
        ]:
            self.assertFalse(INDEX[name][key]["write"], (name, key))
        self.assertEqual(INDEX["IviCounter"]["IMPEDANCE"]["type"], "Real64")
        self.assertEqual(INDEX["IviDigitizer"]["ARM_OUTPUT_ENABLED"]["type"], "Boolean")
        self.assertEqual(INDEX["IviDigitizer"]["RECORD_SIZE"]["type"], "Int64")
        self.assertEqual(INDEX["IviSpecAn"]["MARKER_POSITION"]["selector"], "ACTIVE_MARKER")
        self.assertEqual(INDEX["IviDownconverter"]["RF_INPUT_FREQUENCY"]["selector"], "ACTIVE_RF_INPUT")
        self.assertEqual(INDEX["IviDCPwr"]["VOLTAGE_LEVEL"]["scope"], "OutputChannel")
        self.assertEqual(INDEX["IviACPwr"]["VOLTAGE_LEVEL"]["scope"], "OutputPhase")
        self.assertNotIn("MEASUREMENT_CHANNEL_COUNT", INDEX["IviScope"])

    def test_measurement_units_and_options(self):
        self.assertEqual(INDEX["IviScope"]["VERTICAL_RANGE"]["unit"], "V")
        self.assertEqual(INDEX["IviSwtch"]["MAX_CARRY_AC_POWER"]["unit"], "VA")
        self.assertEqual(INDEX["IviCounter"]["IMPEDANCE"]["unit"], "Ω")
        self.assertNotIn("unit", INDEX["IviDigitizer"]["SAMPLE_CLOCK_EXTERNAL_DIVIDER"])
        self.assertNotIn("unit", INDEX["IviDmm"]["RANGE"])
        self.assertNotIn("unit", INDEX["IviSpecAn"]["MARKER_POSITION"])
        self.assertIn({"label": "DC_VOLTS", "value": 1}, INDEX["IviDmm"]["FUNCTION"]["options"])
        self.assertIn({"label": "WFM_DC", "value": 6}, INDEX["IviFgen"]["FUNC_WAVEFORM"]["options"])
