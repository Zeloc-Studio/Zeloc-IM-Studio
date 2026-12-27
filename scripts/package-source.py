"""从已提交版本生成配套源码。只包含构建输入、测试、使用文档，不收录本机设置或外部参考库。"""
import json
import subprocess
import sys
from pathlib import Path
from zipfile import ZipFile

root = Path(__file__).resolve().parents[1]


def git(*args):
    return subprocess.check_output(["git", *args], cwd=root)


subprocess.run([sys.executable, "scripts/check-source.py"], cwd=root, check=True)
revision = git("rev-parse", "HEAD").decode().strip()
version = json.loads(git("show", revision + ":package.json"))["version"]
prefix = f"Zeloc-IM-Studio_{version}/"
output = root / "release" / f"Zeloc-IM-Studio_{version}_source.zip"
output.parent.mkdir(exist_ok=True)
if git("status", "--porcelain").strip():
    raise RuntimeError("请先检查并提交改动，再按提交生成归档")
git("archive", "--format=zip", "--prefix=" + prefix, "--output=" + str(output), revision)
with ZipFile(output) as archive:
    invalid = archive.testzip()
    if invalid:
        raise RuntimeError(invalid)
    if archive.comment.decode() != revision:
        raise ValueError("归档版本不符")
    for name in ["lgpl-source/verify.py", "lgpl-source/sources.json",
                 "lgpl-source/zeroconf-0.154.1.tar.gz", "lgpl-source/libusb-1.0.30.tar.gz",
                 "lgpl-source/libusb-package-1.0.30.1.tar.gz", "README.md", "docs/quickstart.md", "docs/DISTRIBUTION.md",
                 "licenses/inventory.json", "licenses/DEPENDENCIES.txt", "LICENSE", "THIRD_PARTY_NOTICES.txt", "src/defaultTheme.json", "src/brandNames.ts",
                 "src-tauri/ivi-components.json", "src-tauri/Cargo.lock", "engine/worker.py",
                 ".agents/skills/labdeck-sim/SKILL.md", "docs/desktop-skill/SKILL.md", "src/assets/fonts/MapleMono-NF-CN-Bold.woff2"]:
        if archive.read(prefix + name) != git("show", revision + ":" + name):
            raise ValueError(name)
    print(output.name, revision, len(archive.namelist()))
