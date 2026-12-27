"""核验引擎排除项，并部署外置的 Python 源码及 USB 动态库。"""
import shutil
import subprocess
import sys
from importlib.metadata import distribution
from pathlib import Path

from PyInstaller.archive.readers import CArchiveReader

root = Path(__file__).resolve().parents[1]
dest = root / "src-tauri/binaries/engine-libs"


def verify_archive(exe):
    archive = CArchiveReader(str(exe))
    modules = {m for k in archive.toc if k.endswith(".pyz")
               for m in archive.open_embedded_archive(k).toc}
    for name in [*modules, *archive.toc]:
        norm = name.lower().replace("\\", "/")
        if (norm.split(".")[0] in ("gpib_ctypes", "gpib", "zeroconf", "libusb_package")
                or norm == "pyvisa_py.gpib" or norm.startswith(("zeroconf/", "libusb_package/", "gpib_ctypes/"))
                or "libusb-1.0" in norm):
            raise ValueError(f"不应打入引擎的组件 {name}")


def stage():
    # 每次构建按清单重建，避免沿用旧版 Cython 扩展而忽略用户替换的源文件。
    source = distribution("zeroconf").locate_file("zeroconf")
    usb = distribution("libusb-package").locate_file("libusb_package")
    if dest.is_symlink() or dest.resolve() != dest:
        raise ValueError(dest)
    if dest.exists():
        shutil.rmtree(dest)
    for folder in (source, usb):
        for path in folder.rglob("*"):
            if path.is_file() and (path.suffix == ".py" or path.name.startswith("libusb-1.0.")):
                out = dest / folder.name / path.relative_to(folder)
                out.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(path, out)
    if sys.platform == "win32":
        subprocess.run([sys.executable, str(root / "lgpl-source/verify.py"), "--check-libs", str(dest)], check=True)


if __name__ == "__main__":
    verify_archive(sys.argv[1])
    stage()
