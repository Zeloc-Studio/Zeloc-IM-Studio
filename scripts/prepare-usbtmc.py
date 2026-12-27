"""从 NI Package Manager 的原始离线包准备 IVI USBTMC x64 文件，绝不读取 DriverStore。"""
import hashlib
import io
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / ".packaging-cache/driver-sources/USBTMC"
SHA = {
    "ausbtmc.inf": "3eb2e743b5835dfccc72edbbb75a9ca0b52d5f91183ab2d78f481b9741334562",
    "ausbtmc.cat": "b64fcea8f3e4ecadb9ca82d99c9af6b432d9a7334dcd24f128fbb346ac11f045",
    "amd64/ausbtmc.sys": "169664179b6d12c4aa7d6b4a7c41ee479fe3417c874459806362c9e2c845f68d",
    "EULA.rtf": "23c3d86b4339cb467a7b6634eefa4d190d0458774e04471b0424d0e73bc86de8",
}


def verify(data, digest, name):
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError(f"USBTMC SHA-256 mismatch: {name}")
    return data


def prepare():
    if not all((CACHE / f).is_file() for f in SHA):
        source = Path(os.environ["ProgramData"]) / "National Instruments/NI Package Manager"
        seven = shutil.which("7z") or str(Path(os.environ["ProgramFiles"]) / "NVIDIA Corporation/NVIDIA App/7z.exe")

        def extract(package, digest, member):
            path = source / package
            verify(path.read_bytes(), digest, path)
            blob = subprocess.check_output([seven, "e", "-so", str(path), "data.tar.gz"])
            with tarfile.open(fileobj=io.BytesIO(blob)) as archive:
                return archive.extractfile("./" + member).read()

        data = {"EULA.rtf": extract(
            "eulas/eula-ivi_26.0.0.49245-0+f93_windows_x64.nipkg",
            "50f1b2c5d6de0afee4d01c051371ac3506114de3a1394a930bb9f39aaeeff8e5",
            "IVI Foundation Inc License Agreement - English.rtf")}
        with tempfile.TemporaryDirectory() as folder:
            cab = Path(folder) / "visasc64.cab"
            cab.write_bytes(extract(
                "packages/ni-visa-shared-components_8.0.2.49155-0+f3_windows_x64.nipkg",
                "ce4119aacd3c2f7207af69cad5574a4b2004a5e0acc4342a9874d27bc469631d", cab.name))
            for name in SHA:
                if name not in data:
                    data[name] = subprocess.check_output(
                        [seven, "e", "-so", str(cab), "VISAShared64_" + Path(name).name])
        for name, raw in data.items():
            verify(raw, SHA[name], name)
        for name, raw in data.items():
            path = CACHE / name
            path.parent.mkdir(parents=True, exist_ok=True)
            if not path.exists():
                path.write_bytes(raw)
    for name, digest in SHA.items():
        verify((CACHE / name).read_bytes(), digest, name)
    print("IVI USBTMC x64: verified INF, CAT, SYS, EULA")


if __name__ == "__main__":
    prepare()
