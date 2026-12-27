"""Build a Zeloc I&M Studio development handoff ZIP from the current project."""

import argparse
from hashlib import file_digest
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import subprocess
from tempfile import NamedTemporaryFile
import tomllib
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
PROJECT_DIR = PurePosixPath("LabDeck")
ROOT_FILES = (
    ".gitignore", "AGENTS.md", "README.md", "LICENSE", "THIRD_PARTY_NOTICES.txt", "src-tauri/ivi-components.json", "LabDeck 开发路线图.md",
    "上位机技术选型与架构.md", "仪器仪表上位机调研与规划.md",
    "package.json", "package-lock.json", "tsconfig.json", "vite.config.ts", "index.html",
    ".codex/config.toml", ".agents/skills/labdeck-sim/SKILL.md", "dist/index.html",
    "src-tauri/Cargo.toml", "src-tauri/build.rs", "src-tauri/tauri.conf.json", "src-tauri/tauri.windows.conf.json",
)
SOURCE_DIRS = ("src", "sdk", "server", "engine", "scripts", "docs", "src-tauri/src", "src-tauri/capabilities", "src-tauri/icons", "src-tauri/installer")
TC_INPUTS = Path("其他/TestController/Devices")
DMM_INPUTS = Path("其他/DMM-PCTOOL/catalog-sources")
DMM_ARCHIVES = (
    "DMM_PC-TOOL_1900x1012_Eng_V3_20260404.7z",
    "DMM_4W4CH-SCANNER PC-TOOL v2.26.10.01 by ZDD.7z",
)


def project_files():
    for name in ROOT_FILES:
        path = ROOT / name
        if not path.is_file():
            raise SystemExit(f"Missing release input: {name}")
        yield path
    lock = ROOT / "src-tauri/Cargo.lock"
    if lock.is_file():
        yield lock
    for directory in SOURCE_DIRS:
        for path in sorted((ROOT / directory).rglob("*")):
            relative = path.relative_to(ROOT / directory)
            if not any(part.startswith(".") or part == "__pycache__" for part in relative.parts) and path.is_file():
                yield path
    yield from sorted((ROOT / TC_INPUTS).glob("*.txt"))


def add_dmm_inputs(output, reference):
    prefix = PROJECT_DIR / DMM_INPUTS.as_posix()
    missing = set()
    for archive in DMM_ARCHIVES:
        folder = ROOT / DMM_INPUTS / archive / "model"
        files = sorted(folder.glob("*.ini"))
        if not files:
            missing.add(archive)
        for path in files:
            output.write(path, prefix / archive / "model" / path.name)
    if reference and missing:
        found = set()
        with ZipFile(reference) as previous:
            for entry in previous.infolist():
                member = PurePosixPath(entry.filename)
                if (member.parent.parent.parent == prefix and member.parent.name == "model"
                        and member.parent.parent.name in missing and member.suffix.lower() == ".ini"
                        and not entry.is_dir()):
                    output.writestr(member.as_posix(), previous.read(entry))
                    found.add(member.parent.parent.name)
        missing -= found
    if missing:
        raise SystemExit("Missing DMM reference inputs: " + ", ".join(sorted(missing))
                         + ". Supply --catalog-reference with a previous complete handoff ZIP.")


def project_version():
    version = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
    lock = json.loads((ROOT / "package-lock.json").read_text(encoding="utf-8"))
    config = json.loads((ROOT / "src-tauri/tauri.conf.json").read_text(encoding="utf-8"))
    cargo = tomllib.loads((ROOT / "src-tauri/Cargo.toml").read_text(encoding="utf-8"))
    cargo_lock = tomllib.loads((ROOT / "src-tauri/Cargo.lock").read_text(encoding="utf-8"))
    crate = next(item for item in cargo_lock["package"] if item["name"] == cargo["package"]["name"])
    if any(item != version for item in (lock["version"], lock["packages"][""]["version"], config["version"], cargo["package"]["version"], crate["version"])):
        raise SystemExit("LabDeck version differs across package.json, package-lock.json and Tauri manifests.")
    return version


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--catalog-reference", type=Path, help="Use DMM model INIs from a previous LabDeck handoff ZIP if absent locally")
    parser.add_argument("--output", type=Path, help="ZIP output path")
    options = parser.parse_args()
    version = project_version()
    destination = (options.output or ROOT / f"Zeloc-IM-Studio-{version}-开发接手包.zip").resolve()
    if destination.exists():
        raise SystemExit(f"Output already exists: {destination}. Choose a new --output path.")
    npm = shutil.which("npm.cmd" if os.name == "nt" else "npm")
    if not npm:
        raise SystemExit("Install Node.js and npm before packaging LabDeck.")
    build_env = os.environ.copy()
    if os.name == "nt":
        temporary = ROOT / ".packaging-cache/temp"
        temporary.mkdir(parents=True, exist_ok=True)
        build_env.update(TEMP=str(temporary), TMP=str(temporary))
    subprocess.run([npm, "run", "build"], cwd=ROOT, env=build_env, check=True)
    destination.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=destination.parent, suffix=".zip.tmp", delete=False) as temporary:
        staging = Path(temporary.name)
    try:
        with ZipFile(staging, "w", compression=ZIP_DEFLATED) as bundle:
            for path in project_files():
                if not path.resolve().is_relative_to(ROOT):
                    raise SystemExit(f"Release input points outside the project: {path.relative_to(ROOT)}")
                bundle.write(path, PROJECT_DIR / path.relative_to(ROOT).as_posix())
            add_dmm_inputs(bundle, options.catalog_reference)
        with ZipFile(staging) as bundle:
            broken = bundle.testzip()
            if broken:
                raise SystemExit(f"ZIP integrity check failed: {broken}")
        with staging.open("rb") as contents:
            digest = file_digest(contents, "sha256").hexdigest()
        staging.replace(destination)
    finally:
        staging.unlink(missing_ok=True)
    print(destination)
    print(f"SHA-256 {digest}")


if __name__ == "__main__":
    main()
