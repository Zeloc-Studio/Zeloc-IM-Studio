"""在完成 Windows x64 构建后，使用打包环境的 Python 生成依赖清单和版权文本。"""
import hashlib
import json
import os
import re
import subprocess
import tomllib
from importlib.metadata import distributions
from pathlib import Path

from PyInstaller.archive.readers import CArchiveReader

root = Path(__file__).resolve().parents[1]
os.chdir(root)
texts = {}
items = []


def read(path):
    return Path(path).read_text(encoding="utf-8-sig")


def collect(folder):
    return sorted(p for p in folder.iterdir() if p.is_file() and
                  p.name.lower().startswith(("license", "notice", "copying", "unlicense", "copyright")))


# 部分上游发行包不携带仓库根目录的许可。按名称和版本核对单独保存的原文。
supplement = root / "licenses/supplement"
notices = json.loads(read(supplement / "sources.json"))


def record(system, name, version, label, scope, url, files, **extra):
    refs = []
    for notice in notices:
        if (name, version) == (notice["name"], notice["version"]):
            path = supplement / notice["file"]
            if hashlib.sha256(path.read_bytes()).hexdigest() != notice["sha256"]:
                raise ValueError(path.name)
            files = [*files, path]
    for path in files:
        body = read(path).strip()
        if not body:
            continue
        key = hashlib.sha256(body.encode()).hexdigest()
        texts[key] = body
        refs.append(key)
    items.append(dict(system=system, name=name, version=version, license=label or "NOASSERTION",
                      scope=scope, upstream=url, texts=sorted(set(refs)), **extra))


for key, pkg in json.loads(read("package-lock.json"))["packages"].items():
    if not key:
        continue
    name = pkg.get("name", key.split("node_modules/")[-1])
    dev = pkg.get("dev", False) and name not in ("zod", "@modelcontextprotocol/sdk")
    folder = root / key
    files = collect(folder) if folder.is_dir() else []
    record("npm", name, pkg["version"], pkg.get("license"), "dev/optional" if dev else "app",
           f"https://www.npmjs.com/package/{name}/v/{pkg['version']}", files, path=key,
           integrity=pkg.get("integrity"))

# 只统计目标平台实际选择的普通和构建依赖，同时保留 Cargo.lock 中的下载摘要。
tree = subprocess.check_output(["cargo", "tree", "--offline", "--locked", "--manifest-path",
    "src-tauri/Cargo.toml", "--target", "x86_64-pc-windows-msvc", "-e", "normal,build",
    "--prefix", "none", "--format", "{p}|{l}"], encoding="utf-8")
cache = Path(os.environ.get("CARGO_HOME", Path.home() / ".cargo")) / "registry/src"
active = set(re.findall(r"^(\S+) v(\S+?)(?: |\|)", tree, re.M))
for pkg in tomllib.loads(read("src-tauri/Cargo.lock"))["package"]:
    name, version = pkg["name"], pkg["version"]
    if (name, version) not in active or name == "labdeck":
        continue
    folder = next(cache.glob(f"*/{name}-{version}"))
    meta = tomllib.loads(read(folder / "Cargo.toml"))["package"]
    files = collect(folder)
    if meta.get("license") == "MPL-2.0" and not files:
        files = [root / "LICENSE"]
    record("cargo", name, version, meta.get("license"), "windows/build",
           f"https://crates.io/crates/{name}/{version}", files, checksum=pkg.get("checksum"),
           authors=meta.get("authors", []))

# 读取归档目录即可确认模块是否收进引擎，避免运行引擎接触实际设备。
archive = CArchiveReader("src-tauri/binaries/labdeck-engine-x86_64-pc-windows-msvc.exe")
modules = {m.split(".")[0] for k in archive.toc if k.endswith(".pyz")
           for m in archive.open_embedded_archive(k).toc}
for pkg in distributions(path=[".venv-packaging/Lib/site-packages"]):
    name = pkg.name
    label = pkg.metadata.get("License-Expression") or pkg.metadata.get("License", "")
    if len(label) > 120 or label == "UNKNOWN":
        label = ""
    label = {"pyvisa": "MIT", "pyvisa-py": "MIT", "pyusb": "BSD-3-Clause",
             "pyinstaller": "GPL-2.0+ with exception", "pyserial": "BSD-3-Clause"}.get(name.lower(), label)
    files = [pkg.locate_file(f) for f in pkg.files if ".dist-info/" in str(f)
             and f.name.lower().startswith(("license", "copying", "notice"))]
    if name.lower() == "pyserial":
        files = [root / "src/licenses/pyserial.txt"]
    top = {str(f).split("/")[0].split(".")[0] for f in pkg.files if ".dist-info/" not in str(f)}
    found = sorted(top & modules)
    scope = "external" if name.lower() in ("zeroconf", "libusb-package") else "engine" if found else "environment"
    record("pypi", name, pkg.version, label, scope,
           f"https://pypi.org/project/{name}/{pkg.version}/", files, modules=found)

items.sort(key=lambda row: (row["system"], row["name"], row["version"]))
data = dict(target="x86_64-pc-windows-msvc", version=json.loads(read("package.json"))["version"],
            engineModules=sorted(modules), libusbDll=any(k.endswith("libusb-1.0.dll") for k in archive.toc),
            externalLibraries=["engine-libs/zeroconf", "engine-libs/libusb_package/libusb-1.0.dll"],
            dependencies=items)
Path("licenses/inventory.json").write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n",
                                           encoding="utf-8", newline="\n")
with open("licenses/DEPENDENCIES.txt", "w", encoding="utf-8", newline="\n") as out:
    for item in items:
        print(item["system"], item["name"], item["version"], item["license"], item["upstream"],
              ", ".join(item.get("authors", [])), " ".join(item["texts"]) or "SEE UPSTREAM", file=out)
    for digest, body in sorted(texts.items()):
        print(f"\n--- SHA256 {digest} ---\n{body}", file=out)
for system in ("npm", "cargo", "pypi"):
    rows = [i for i in items if i["system"] == system]
    print(system, len(rows), "待查", [i["name"] for i in rows if not i["texts"] and i["scope"] != "dev/optional"])
print("引擎", [i["name"] for i in items if i["scope"] == "engine"], "libusb DLL", data["libusbDll"])
