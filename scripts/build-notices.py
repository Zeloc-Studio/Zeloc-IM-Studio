"""按本机已安装的直接依赖重建离线许可索引。更新依赖后用 Python 3.11+ 运行。"""
import json
import sys
import tomllib
from importlib.metadata import distributions
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sections = ["Zeloc I&M Studio · 第三方声明 / Third-party notices\n"
            "下列项目保留各自的许可。 / The projects below retain their own licenses."]


def read(path):
    return path.read_text(encoding="utf-8-sig")


def add(group, name, license_name, texts):
    # AboutProject 按同样的标记拆分，保留每一份上游版权声明。
    if not texts:
        raise FileNotFoundError(name)
    body = "\n\n".join("\n".join(line.rstrip() for line in text.strip().splitlines()) for text in texts)
    sections.append(f"@@ {group} | {name} | {license_name}\n{body}")


def licenses(package):
    return [read(file) for file in sorted(package.iterdir()) if file.is_file()
            and file.name.lower().startswith(("license", "notice"))]


for name, label, file in [
    ("TC-Drivers", "MIT", "src/licenses/TC-Drivers.txt"),
    ("BenchMesh", "MIT", "src/licenses/BenchMesh.txt"),
    ("scopehal-docs", "BSD-3-Clause", "docs/scopehal-docs-LICENSE.txt"),
    ("scopehal-apps", "BSD-3-Clause", "docs/scopehal-apps-LICENSE.txt"),
    ("RsInstrument", "MIT", "engine/rs_scpi/LICENSE"),
    ("Rohde & Schwarz query references", "MIT", "licenses/assets/Rohde-Schwarz-Queries-MIT.txt"),
    ("tm_devices 3.8.0 (query index adapted by Zeloc)", "Apache-2.0", "licenses/assets/tm_devices-3.8.0-LICENSE.md"),
]:
    add("instruments", name, label, [read(ROOT / file)])

for name, file in [("Maple Mono NF CN", "Maple-Mono"), ("Inter Variable", "Inter"), ("IBM Plex Mono", "IBM-Plex-Mono")]:
    add("fonts", name, "OFL-1.1", [read(ROOT / "src/licenses" / (file + ".txt"))])

package_json = json.loads(read(ROOT / "package.json"))
for name in [*package_json["dependencies"], "@modelcontextprotocol/sdk", "zod", "vite", "typescript", "esbuild"]:
    if name.startswith("@fontsource"):
        continue
    package = ROOT / "node_modules" / name
    meta = json.loads(read(package / "package.json"))
    group = "tools" if name in ("vite", "typescript", "esbuild") else "ui"
    label = {"@xyflow/react": "React Flow", "xlsx": "SheetJS (xlsx)", "lucide-react": "Lucide React"}.get(name, name)
    add(group, f"{label} {meta['version']}", meta["license"], licenses(package))

cargo = tomllib.loads(read(ROOT / "src-tauri/Cargo.lock"))
for crate in cargo["package"]:
    name = crate["name"]
    if name not in ("tauri", "tokio", "serde", "serde_json", "sha2", "windows", "font-kit", "tauri-build"):
        continue
    package = next(Path.home().glob(f".cargo/registry/src/*/{name}-{crate['version']}"))
    meta = tomllib.loads(read(package / "Cargo.toml"))["package"]
    add("desktop", f"{name} {crate['version']}", meta["license"], licenses(package))

site_packages = ROOT / ".venv-packaging/Lib/site-packages"
installed = {d.name.lower(): d for d in distributions(path=[str(site_packages)])}
labels = {"pyinstaller": "GPL-2.0+ with exception", "pyserial": "BSD-3-Clause", "pyvisa": "MIT",
          "pyvisa-py": "MIT", "pyusb": "BSD-3-Clause", "libusb-package": "Apache-2.0",
          "zeroconf": "LGPL-2.1+", "ifaddr": "MIT"}
for line in read(ROOT / "engine/requirements-packaging.txt").splitlines():
    name, version = line.split("==")
    dist = installed[name.lower()]
    if dist.version != version:
        raise ValueError(name)
    files = [read(dist.locate_file(f)) for f in dist.files if f.name.lower().startswith(("license", "copying"))]
    if name == "pyserial":  # 3.5 的 wheel 不含 LICENSE.txt，取自同版本源码包。
        files = [read(ROOT / "src/licenses/pyserial.txt")]
    add("tools" if name == "PyInstaller" else "engine", line.replace("==", " "), labels[name.lower()], files)
    if name == "zeroconf":
        add("engine", "libusb", "LGPL-2.1+", ["https://libusb.info/\n" + read(ROOT / "lgpl-source/libusb-COPYING.txt")])

for name, license_name in [("typing_extensions", "PSF-2.0"), ("packaging", "Apache-2.0 OR BSD-2-Clause"),
                           ("importlib_resources", "Apache-2.0"), ("setuptools", "MIT")]:
    dist = installed[name]
    files = [read(dist.locate_file(f)) for f in dist.files if f.name.lower().startswith(("license", "copying"))
             and ".dist-info/" in str(f)]
    add("engine", f"{name} {dist.version}", license_name, files)

add("engine", "CPython", "PSF-2.0", [read(Path(sys.base_prefix) / "LICENSE.txt")])
(ROOT / "THIRD_PARTY_NOTICES.txt").write_text("\n\n".join(sections) + "\n", encoding="utf-8", newline="\n")
print(f"已收录 {len(sections) - 1} 份项目声明")
