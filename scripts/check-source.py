"""核对源码候选版边界。新增资料须复查来源，更新清单和许可说明。"""
import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
os.chdir(root)


def require(condition, detail):
    if not condition:
        raise SystemExit("请复查分发内容 " + detail)


def data(name):
    return json.loads(Path(name).read_text(encoding="utf-8"))


# 按来源分别核查。分组行数只描述打包范围，不能证明授权或实机支持。
def counts(records, column):
    totals = {}
    for group in records:
        rows = group[column]
        if isinstance(rows, str):
            rows = json.loads(rows)
        entry = totals.setdefault(group["source"], [0, 0])
        entry[0] += 1
        entry[1] += len(rows)
    return totals


for name in ("src/manualIndex.json", "src/ManualLookup.tsx"):
    require(not Path(name).exists(), name)
require(counts(data("src/catalog.generated.json"), "commands") == {
    "tc": [261, 12032], "dmm": [60, 1771],
}, "内置命令与来源")
require(len(data("src/catalogChains.json")["reference"]) == 96, "命令链")
groups = data("src/reviewed.generated.json")
require(counts(groups, "rows") == {
    "NSF": [765, 43612], "TestFlow": [327, 26934], "Python": [26, 7292],
}, "命令参考与来源")
brands = {p.name: hashlib.sha256(p.read_bytes()).hexdigest()
          for p in Path("src/assets/brands").glob("*.png")}
require(len(brands) == 21 and brands == data("licenses/brand-originals.json"), "品牌原图")
version = data("package.json")["version"]
for name in ("src-tauri/tauri.conf.json", "package-lock.json", "licenses/inventory.json"):
    require(data(name)["version"] == version, name)
# 声明及清单与实际发布边界同步，最终仍通过 PyInstaller 目录检查成品。
require("gpib-ctypes" not in Path("engine/requirements-packaging.txt").read_text(encoding="utf-8").lower(), "GPIB")
inventory = data("licenses/inventory.json")
require(not {"gpib_ctypes", "gpib", "libusb_package", "zeroconf"}.intersection(inventory["engineModules"])
        and not inventory["libusbDll"], "内嵌通讯模块")
require({p["name"] for p in inventory["dependencies"] if p["scope"] == "external"} ==
        {"zeroconf", "libusb-package"}, "外置库范围")
subprocess.run([sys.executable, "lgpl-source/verify.py"], check=True)
# 随本版源码提供 Windows 构建树中的 MPL 依赖原始源码，不依赖下载链接长期可用。
sources = Path("licenses/mpl-source")
locked = {f"{p['name']}-{p['version']}.crate": p["checksum"]
          for p in inventory["dependencies"] if p["system"] == "cargo" and p["license"] == "MPL-2.0"}
require(locked and set(locked) == {p.name for p in sources.glob("*.crate")}, "MPL 依赖")
for name, checksum in locked.items():
    require(hashlib.sha256((sources / name).read_bytes()).hexdigest() == checksum, name)
for notice in data("licenses/supplement/sources.json"):
    path = Path("licenses/supplement") / notice["file"]
    require(hashlib.sha256(path.read_bytes()).hexdigest() == notice["sha256"], path.name)
for item in inventory["dependencies"]:
    require(item["texts"] or item["scope"] == "dev/optional", item["name"])
if Path(".git").exists():
    for path in subprocess.check_output(["git", "ls-files", "-z"]).decode().split(chr(0)):
        # 即使使用 git add -f，也不要把本地工作记录或运行数据收进源码包。
        name = Path(path).name.lower()
        require(not path.lower().startswith((".codex/", "data/", "logs/", "records/", "驱动/"))
                and name not in {"agents.md", ".env"}
                and not (name.startswith(".env.") and name != ".env.example")
                and not name.startswith("codex-clipboard-")
                and not name.endswith((".log", ".local", ".pfx", ".key")), path)
        require(not path.lower().endswith((".exe", ".dll", ".msi", ".pdf", ".zip", ".whl", ".sys"))
                and not path.startswith(("local-only/", "release/", ".packaging-cache/", ".labdeck-ai/",
                                         ".cargo/", "src-tauri/target/", "node_modules/")), path)
print("OK", version, len(brands), len(groups))
