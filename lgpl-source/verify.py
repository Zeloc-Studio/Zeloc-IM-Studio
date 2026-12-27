"""在不导入、执行第三方文件的前提下检查源码、准备重建目录。"""
import argparse
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path, PurePosixPath
import tarfile
from urllib.request import urlopen
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parent
META = json.loads((ROOT / "sources.json").read_text(encoding="utf-8"))


def check(ok, detail):
    if not ok:
        raise SystemExit("检查失败 " + str(detail))


def download(entry):
    with urlopen(entry["url"], timeout=60) as resp:
        content = resp.read(10 * 1024 * 1024)
    check(sha256(content).hexdigest() == entry["sha256"], entry["file"])
    return content


def sources(entry, refresh):
    path = ROOT / entry["file"]
    if refresh:
        content = download(entry)
        if not path.exists():
            path.write_bytes(content)
    content = path.read_bytes()
    check(sha256(content).hexdigest() == entry["sha256"], path.name)
    with tarfile.open(fileobj=BytesIO(content), mode="r:gz") as archive:
        if "commit" in entry:
            check(archive.pax_headers.get("comment") == entry["commit"], path.name)
        results = {}
        for member in archive:
            # 仅解读普通文件。跳过 libusb 指向 README 的 README.md 软链接。
            if not member.isfile():
                continue
            rel = PurePosixPath(member.name)
            check(not rel.is_absolute() and len(rel.parts) > 1 and ".." not in rel.parts
                  and ":" not in member.name and "\\" not in member.name, member.name)
            results[PurePosixPath(*rel.parts[1:]).as_posix()] = archive.extractfile(member).read()
    license_text = results.get("COPYING", results.get("LICENSE"))
    check(license_text == (ROOT / entry["licenseFile"]).read_bytes(), entry["licenseFile"])
    print("OK", path.name, len(results))
    return results


def check_python(files, original):
    normalize = lambda data: data.replace(b"\r\n", b"\n")
    check(files.keys() == original.keys(), "zeroconf 文件清单")
    for name, data in files.items():
        check(normalize(data) == normalize(original[name]), name)


def check_wheels(original):
    for entry in META["wheels"]:
        with ZipFile(BytesIO(download(entry))) as wheel:
            if entry["file"].startswith("libusb_package-"):
                check(sha256(wheel.read("libusb_package/libusb-1.0.dll")).hexdigest()
                      == META["libusbDllSHA256"], "DLL")
                check(META["sources"][1]["commit"][:9].encode()
                      in wheel.read("libusb_package/_version.py"), "pyOCD 提交")
            else:
                check_python({n: wheel.read(n) for n in wheel.namelist()
                              if n.startswith("zeroconf/") and n.endswith(".py")}, original)
        print("OK", entry["file"])


def prepare(target, usb, package, zeroconf):
    # 拒绝覆盖已有工作区，禁止直接向安装目录写入。
    target.mkdir(parents=True, exist_ok=False)
    for folder, files in [("libusb-package", package), ("libusb-package/src/libusb", usb),
                          ("zeroconf-src", zeroconf)]:
        for name, data in files.items():
            out = target / folder / name
            out.parent.mkdir(parents=True, exist_ok=True)
            with out.open("xb") as output:
                output.write(data)
    print("OK", target)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--download", action="store_true", help="复查上游源码和 wheel，下载缺失归档")
    parser.add_argument("--prepare", type=Path, help="解出到一个全新的构建目录")
    parser.add_argument("--check-libs", type=Path, help="核对原始 engine-libs 目录")
    args = parser.parse_args()
    zeroconf, package, usb = [sources(entry, args.download) for entry in META["sources"]]
    check(b"LIBUSB_NANO 12037" in usb["libusb/version_nano.h"], "libusb 版本")
    check("msvc/libusb_dll.vcxproj" in usb and "setup.py" in package, "libusb 工程")
    original = {k[4:]: v for k, v in zeroconf.items() if k.startswith("src/zeroconf/") and k.endswith(".py")}
    check(len(original) == 33 and "build_ext.py" in zeroconf, "zeroconf 源文件")
    if args.download:
        check_wheels(original)
    if args.check_libs:
        folder = args.check_libs
        dll = folder / "libusb_package/libusb-1.0.dll"
        check(sha256(dll.read_bytes()).hexdigest() == META["libusbDllSHA256"], dll)
        check(not any((folder / "zeroconf").rglob("*.pyd")), "zeroconf 中存在编译模块")
        check_python({p.relative_to(folder).as_posix(): p.read_bytes()
                      for p in (folder / "zeroconf").rglob("*.py")}, original)
        print("OK", folder)
    if args.prepare:
        prepare(args.prepare, usb, package, zeroconf)


if __name__ == "__main__":
    main()
