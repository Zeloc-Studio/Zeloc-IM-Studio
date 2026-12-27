"""在隔离副本验证动态库更换与丢失后的行为，不改变用户安装，不接触任何仪器。"""
import argparse
import hashlib
import json
import runpy
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument("engine", type=Path)
parser.add_argument("--replacement", type=Path, help="从配套源码独立编译的兼容 libusb DLL")
args = parser.parse_args()
engine = args.engine.resolve()
runpy.run_path(str(root / "scripts/stage-libraries.py"))["verify_archive"](engine)
subprocess.run([sys.executable, str(root / "lgpl-source/verify.py"),
                "--check-libs", str(engine.parent / "engine-libs")], check=True)


def info(exe, ok=True):
    response = subprocess.run([str(exe), "--library-info"], capture_output=True, timeout=40)
    if response.returncode != (0 if ok else 1):
        raise RuntimeError(response.stdout + response.stderr)
    result = json.loads(response.stdout)
    if result["ok"] != ok:
        raise ValueError(result)
    for key in ("libusb", "zeroconf"):
        if key in result and not Path(result[key]["path"]).is_relative_to(exe.parent / "engine-libs"):
            raise ValueError(result)
    return result


def digest(path):
    return hashlib.sha256(path.read_bytes()).digest()


original = info(engine)
with tempfile.TemporaryDirectory(prefix="zeloc-lib-test-") as temp:
    folder = Path(temp)
    exe = folder / engine.name
    shutil.copyfile(engine, exe)
    libs = folder / "engine-libs"
    shutil.copytree(engine.parent / "engine-libs", libs)
    module = libs / "zeroconf/__init__.py"
    with module.open("a", encoding="utf-8") as stream:
        stream.write('\n__version__ += "+replacement"\n')
    dll = libs / "libusb_package/libusb-1.0.dll"
    backup = dll.with_suffix(".backup")
    dll.rename(backup)
    missing = info(exe, False)
    if "libusbError" not in missing or not missing["zeroconf"]["version"].endswith("+replacement"):
        raise ValueError(missing)
    if args.replacement and digest(args.replacement) == digest(backup):
        raise ValueError("需要不同的重建文件进行替换验证")
    shutil.copyfile(args.replacement or backup, dll)
    replaced = info(exe)
    if replaced["zeroconf"]["version"] != original["zeroconf"]["version"] + "+replacement":
        raise ValueError(replaced)
    module.rename(module.with_suffix(".off"))
    missing = info(exe, False)
    if "zeroconfError" not in missing or "libusb" not in missing:
        raise ValueError(missing)
    request = {"command": "*IDN?", "commands": [], "identity": "Zeloc,TEST,511,virtual"}
    probe = subprocess.run([str(exe)], input=json.dumps(request).encode() + b"\n",
                           capture_output=True, timeout=40, check=True)
    if json.loads(probe.stdout).get("response") != request["identity"]:
        raise ValueError(probe.stdout)
    print("OK", replaced, "rebuilt DLL", bool(args.replacement))
