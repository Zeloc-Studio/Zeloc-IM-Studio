"""下载固定版本的 IVI 官方规范原件，逐一核对元数据。"""
import hashlib
from http.client import HTTPException
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.request import urlopen

root = Path(__file__).resolve().parents[1]
folder = root / ".packaging-cache/ivi-specs"
folder.mkdir(parents=True, exist_ok=True)


def check(item, data):
    return (len(data) == item["bytes"] and data.startswith(b"%PDF-")
            and hashlib.sha1(b"blob " + str(len(data)).encode() + b"\x00" + data).hexdigest() == item["blob"]
            and hashlib.sha256(data).hexdigest() == item["sha256"])


def download(item):
    path = folder / item["file"]
    if path.exists() and check(item, path.read_bytes()):
        return True
    source = item["source"].removeprefix("https://github.com/")
    urls = ["https://cdn.jsdelivr.net/gh/" + source.replace("/blob/", "@"),
            "https://raw.githubusercontent.com/" + source.replace("/blob/", "/")]
    for url in urls:
        try:
            with urlopen(url, timeout=26) as response:
                data = response.read(item["bytes"] + 1)
            if check(item, data):
                path.write_bytes(data)
                print(path.name, len(data), flush=True)
                return True
        except (OSError, HTTPException) as error:
            print(path.name, error, flush=True)
    return False


if __name__ == "__main__":
    specs = json.loads((root / "src/iviStandards.json").read_text(encoding="utf-8"))
    with ThreadPoolExecutor(6) as pool:
        results = list(pool.map(download, specs))
    if not specs or not all(results):
        raise SystemExit("未能下载或核对的文件 " + str([x["file"] for x, ok in zip(specs, results) if not ok]))
    print("已核对官方规范", len(specs))
