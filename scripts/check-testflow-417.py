"""TestFlow 筛选和快照一致性回归检查。直接运行本脚本，无需安装额外依赖。"""

import shutil
import tempfile
import unittest
from pathlib import Path

import extract_testflow as tf


ROOT = Path(__file__).resolve().parents[2] / "OLD/参考资料/其他/TestFlow命令库"


class Filters(unittest.TestCase):
    def reason(self, syntax, grade="A", generic=False, **values):
        command = dict(syntax=syntax, qmark="?" in syntax, summary="Voltage",
                       description="Voltage", arguments="Channel")
        command.update(values)
        return tf._reason(command, grade, generic)

    def test_templates(self):
        for syntax in ("OUTPut? (@<Channel>)", ":MEASure:VOLTage:DC?", "CH<Channel>:VOLT?"):
            self.assertIsNone(self.reason(syntax))
        self.assertEqual(self.reason("VOLT <Value>", arguments="None"), "placeholder")
        self.assertEqual(self.reason("VOLT <Value"), "placeholder")

    def test_filters(self):
        for syntax, reason in [
            ("wait(<ms>)", "software"), ("save2var <Value>", "software"),
            ("READ?;*RST", "chain"), ("[PNG:READ?]", "software"),
            ("[READ?]", "script_or_wrapper"),
            ("READ?\n", "encoding"), ("SYSTem:RESet:ALL", "maintenance"),
            ("CALibration:STARt", "maintenance"), ("READ??", "syntax")
        ]:
            with self.subTest(syntax=syntax):
                self.assertEqual(self.reason(syntax), reason)
        for grade in ("B", "C"):
            self.assertEqual(self.reason("READ?", grade), "grade_" + grade)
        self.assertEqual(self.reason("READ?", generic=True), "non_scpi")
        self.assertEqual(self.reason("VOLT?", description="Sets voltage"), "direction")
        self.assertEqual(self.reason("VOLT", summary="Reads voltage"), "direction")
        self.assertEqual(self.reason("VOLT?", qmark=False), "direction")


@unittest.skipUnless(ROOT.exists(), "本机无 TestFlow 快照")
class Snapshot(unittest.TestCase):
    def test_hash_mismatch(self):
        row = next(tf._rows(ROOT / "型号目录.csv"))
        scratch = Path(__file__).resolve().parents[1] / ".labdeck-ai"
        scratch.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=scratch) as temp:
            for key in ("原始HTML文件", "逐型号JSON"):
                path = Path(temp) / row[key]
                path.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(ROOT / row[key], path)
            with (Path(temp) / row["原始HTML文件"]).open("ab") as f:
                f.write(b" ")
            with self.assertRaisesRegex(ValueError, "html"):
                tf._commands(Path(temp), row, set(), {})

    def test_snapshot(self):
        profiles, stats = tf.extract(ROOT)
        self.assertEqual(stats["source_commands"], 32349)
        self.assertEqual(stats["kept_commands"], 26934)
        self.assertEqual(stats["source_commands"], stats["kept_commands"] + sum(stats["rejected"].values()))
        self.assertEqual(stats["models"], 1018)
        self.assertEqual(sum(len(p["commands"]) for p in profiles), 79980)
        self.assertTrue(any(p["model"] == "34401A" and p["kind"] == "dmm" for p in profiles))
        pages = {p["ref"]: p["commands"] for p in profiles}
        self.assertEqual(sum(map(len, pages.values())), stats["kept_commands"])
        for commands in pages.values():
            indices = [c[2] for c in commands]
            self.assertEqual(indices, sorted(set(indices)))
            for syntax, label, line, params, response in commands:
                self.assertTrue(label and line > 0 and syntax and ";" not in syntax)
                self.assertEqual(response, "")


if __name__ == "__main__":
    unittest.main()
