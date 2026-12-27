"""离线回放本地 BenchMesh 样例。只读取 YAML 文本，不执行 send 匹配表达式。"""
import json
from pathlib import Path
import runpy
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "engine"))
sys.path.append(str(ROOT / ".labdeck-ai/benchmesh-pyyaml"))
from scope_drivers import _read_preamble, scope_profile

read = runpy.run_path(str(ROOT / "scripts/build-benchmesh-catalog.py"))["read_definition"]
folder = ROOT.parent / "OLD/参考资料/其他/benchmesh-develop/benchmesh-develop/devices/examples"
catalog = json.loads((ROOT / "src/benchmesh.commands.json").read_text(encoding="utf-8"))
models = {(Path(p["file"]).stem, p["model"]) for p in catalog}
samples = []
for path in sorted(folder.glob("*.yaml")):
    sample = read(path, False)
    if (sample["definition"], sample["model"]) not in models:
        continue
    replies = {p["send"]: p["reply"].strip() for p in sample.get("replies", [])}
    if len(replies) != len(sample.get("replies", [])):
        raise ValueError(f"同一样例有重复的发送规则 {path.name}")
    row = dict(file=path.name, replies=replies, expect=sample.get("expect"), model=sample["model"])
    scope = scope_profile(replies.get(r"\*IDN\?", ""))
    preamble = replies.get(r":WAVeform:PREamble\?")
    if scope and preamble and scope[0] in ("keysight", "rigol", "unit"):
        # 补入屏幕模式查询夹具以单独测试前言解码，不能作为整帧可读的证据。
        fixture = {":WAVeform:MODE": "NORM", ":WAVeform:POINts:MODE": "NORM",
                   ":WAVeform:FORMat": "BYTE", ":WAVeform:UNSigned": "1", ":WAVeform:PREamble": preamble}
        try:
            parsed = _read_preamble(fixture.__getitem__, scope[0])
            if parsed[0] != int(float(preamble.split(",")[2])):
                raise ValueError("点数不符")
            row["screen"] = "parsed"
        except ValueError:
            if float(preamble.split(",")[2]) <= 10000:
                raise
            row["screen"] = "outsideScreenLimit"
    samples.append(row)
print(json.dumps(samples, ensure_ascii=True))
