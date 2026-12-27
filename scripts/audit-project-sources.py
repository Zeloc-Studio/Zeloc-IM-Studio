"""只读核对项目原料与内置参考表。用法见 docs/命令库审查-项目来源.md。"""
from collections import Counter, defaultdict
from hashlib import sha256
import json
from io import BytesIO
from zipfile import ZipFile
from pathlib import Path
import re
import runpy
import sys
import argparse
import subprocess
from zlib import crc32
from types import SimpleNamespace
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
OLD = ROOT.parent / "OLD" / "参考资料" / "其他"
CACHE = ROOT / ".labdeck-ai"
REVISION = "e54f8759cd7f59bea2043bb18d370ab4d20833a5"
HEADER = re.compile(r"(?:\*[A-Za-z][A-Za-z0-9_]*|:?[A-Za-z][A-Za-z0-9_]*(?::[A-Za-z][A-Za-z0-9_]*)*)\??")
MARKERS = re.compile(r"\(value\)|#|\{\w+\}|%[dsf]", re.I)


def load(path):
    return json.loads((ROOT / path).read_text(encoding="utf-8"))


def table(name):
    return load("src/" + name + ".json")


def check(name, rebuilt, saved):
    if json.loads(json.dumps(rebuilt)) != saved:
        raise ValueError(f"{name} 与原料重建结果不同，请核对版本和提取规则")
    print(name, "重建一致", len(saved))


def inventory(name, rows):
    values = [cmd for row in rows for cmd, *_ in row["commands"]]
    print(name, "档案 / 有命令 / 命令行 / 查询头 / 简单占位标志 / 非标准头",
          len(rows), sum(bool(p["commands"]) for p in rows), len(values),
          sum(cmd.split()[0].endswith("?") for cmd in values),
          sum(bool(MARKERS.search(cmd)) for cmd in values),
          sum(not HEADER.fullmatch(cmd.split()[0]) for cmd in values))
    print("  按类别", dict(Counter(row["kind"] for row in rows)))


def check_archives(catalog, selected, seven_zip):
    """只解压已知资料包中的 model/*.ini 到内存，核对原始字节和非优先版本的差异。"""
    root = OLD / "DMM-PCTOOL"
    for archive in sorted(root.rglob("*.7z")):
        if archive.is_dir():
            continue
        # 压缩包旁的说明文件注明通用解压口令。
        args = ["-p123456", "-sccUTF-8", str(archive), "model/*.ini"]
        listing = subprocess.check_output([seven_zip, "l", "-slt", *args]).decode("utf-8").replace("\r", "")
        raw = subprocess.check_output([seven_zip, "e", "-so", *args])
        source = root / "catalog-sources" / archive.name
        offset = same = 0
        for part in listing.split("\n\n"):
            fields = dict(line.split(" = ", 1) for line in part.splitlines() if " = " in line)
            path = fields.get("Path", "").replace("\\", "/")
            if not path.startswith("model/"):
                continue
            size = int(fields["Size"])
            blob = raw[offset:offset + size]
            offset += size
            if f"{crc32(blob):08X}" != fields["CRC"]:
                raise ValueError(f"{archive.name} {path} 数据顺序或 CRC 不同")
            if source.exists():
                if blob != (source / path).read_bytes():
                    raise ValueError(f"{archive.name} {path} 与索引原料不同")
                same += 1
            else:
                profile = catalog["dmm_profile"](path, catalog["decode"](blob), archive.name)
                saved = selected.get(profile["id"].casefold())
                if saved is None:
                    print("  其他 INI", path, len(profile["commands"]))
                else:
                    same += 1
                    diff = {c[0].upper() for c in profile["commands"]} - {c[0].upper() for c in saved["commands"]}
                    if diff:
                        print("  旧版 INI 相比收录版本额外命令", path, len(diff))
        if not offset or offset != len(raw):
            raise ValueError(f"{archive.name} 文件大小不一致或没有 INI")
        print(archive.name, "原料一致数" if source.exists() else "型号命中数", same)


def chain_candidates(rows, texts):
    # 原文中命令头前存在分号，可能依赖前序路径或状态。仅保留行号用于只读标记。
    result = {}
    for row in rows:
        lines = set()
        for command, _, line in row["commands"]:
            raw = texts[row["file"]][line - 1]
            if command not in raw:
                raise ValueError(f"命令无法回查 {row['file']}:{line}")
            if not command.startswith((":", "*")) and ";" in raw.partition(command)[0]:
                lines.add(line)
        if lines:
            result[row["id"]] = sorted(lines)
    return result


def sources(catalog, seven_zip):
    # 只读取定义文本，不启动旧项目。保留两个同名 INI 的命令差集，避免只看优先归档。
    tc = OLD / "TestController/Devices"
    paths = sorted(tc.glob("*.txt"), key=lambda p: p.name.casefold())
    mirror = ROOT / "其他/TestController/Devices"
    if {p.name: p.read_bytes() for p in paths} != {p.name: p.read_bytes() for p in mirror.glob("*.txt")}:
        raise ValueError("TestController 两处设备定义不同")
    profiles = [catalog["tc_profile"](p) for p in paths]
    texts = {p.name: catalog["decode"](p.read_bytes()).splitlines() for p in paths}
    archive_root = OLD / "DMM-PCTOOL/catalog-sources"
    meters = {}
    duplicates = changed = differences = 0
    for archive in ("DMM_PC-TOOL_1900x1012_Eng_V3_20260404.7z",
                    "DMM_4W4CH-SCANNER PC-TOOL v2.26.10.01 by ZDD.7z"):
        entries = list(catalog["dmm_files"](archive_root / archive, None, None))
        print(archive, len(entries))
        for path, content in entries:
            current = catalog["dmm_profile"](path, content, archive)
            texts[current["file"]] = content.splitlines()
            first = meters.setdefault(current["id"].casefold(), current)
            if current is not first:
                duplicates += 1
                a, b = [{x[0].upper() for x in p["commands"]} for p in (first, current)]
                changed += a != b
                differences += len(b - a)
                if b - a:
                    print("  次优先库独有", current["id"], len(b - a), sorted(b - a)[:2])
    print("DMM 同名 / 命令集不同 / 次优先库独有行", duplicates, changed, differences)
    if seven_zip:
        check_archives(catalog, meters, seven_zip)
    english = next((OLD / "DMM-PCTOOL").rglob("*Eng_V3_20250818.zip"))
    previous = [catalog["dmm_profile"](path, text, english.name)
                for path, text in catalog["dmm_files"](english, "123456", None)]
    extra = 0
    for row in previous:
        saved = meters.get(row["id"].casefold(), {"commands": []})
        extra += len({c[0].upper() for c in row["commands"]} - {c[0].upper() for c in saved["commands"]})
    print("20250818 旧版英文包型号 / 额外命令", len(previous), extra)
    dmm = list(meters.values())
    check("catalog.generated", profiles + dmm, table("catalog.generated"))
    for name, rows in (("TestController", profiles), ("DMM PC-TOOL", dmm)):
        inventory(name, rows)
        chained = []
        for row in rows:
            for cmd, _, line in row["commands"]:
                raw = texts[row["file"]][line - 1]
                if cmd not in raw:
                    raise ValueError(f"{row['file']}:{line} 找不到 {cmd}")
                # 同一行前方有分号只是复核信号，不能断言是相对 SCPI 路径。
                if ";" in raw.partition(cmd)[0] and not cmd.startswith((":", "*")):
                    chained.append((row["file"], line, cmd))
        print("  源码行号可回查，前方有分号且非根命令候选", len(chained), chained[:3])
    return {p["id"]: p for p in profiles}, chain_candidates(profiles + dmm, texts)


def licensed(catalog, tc, verify_mit):
    rows = table("catalog.licensed")
    inventory("TC-Drivers", rows)
    overlap = []
    for row in rows:
        other = tc.get(row["id"])
        if other and [i[:2] for i in row["commands"]] == [i[:2] for i in other["commands"]]:
            overlap.append(row)
            print("  同命令及标签", row["id"], len(row["commands"]),
                  "不同字段", [k for k in ("name", "aliases", "kind", "connection") if row[k] != other[k]])
    print("同命令及标签档案 / 行", len(overlap), sum(len(r["commands"]) for r in overlap))
    if not verify_mit:
        print("未联网重建 TC-Drivers，可加 --verify-mit")
        return
    rebuilt = []
    texts = {}
    url = f"https://api.github.com/repos/Cyclotronic/TC-Drivers/zipball/{REVISION}"
    with urlopen(url, timeout=20) as response:
        bundle = ZipFile(BytesIO(response.read()))
    root = bundle.namelist()[0].split("/")[0]
    for row in rows:
        filename = row["file"]
        stem = Path(filename).stem
        if not re.fullmatch(r"[\w-]+\.txt", filename):
            raise ValueError(filename)
        raw = bundle.read(f"{root}/drivers/{stem}/{filename}")
        profile = catalog["tc_profile"](SimpleNamespace(name=filename, stem=stem, read_bytes=lambda: raw))
        texts[filename] = catalog["decode"](raw).splitlines()
        profile["source"] = "mit"
        rebuilt.append(profile)
    check("catalog.licensed", rebuilt, rows)
    return chain_candidates(rows, texts)


def benchmesh():
    if (CACHE / "benchmesh-pyyaml").exists():
        sys.path.append(str(CACHE / "benchmesh-pyyaml"))
    builder = runpy.run_path(str(ROOT / "scripts/build-benchmesh-catalog.py"))
    project = OLD / "benchmesh-develop/benchmesh-develop"
    profiles = builder["build"](project)
    print("BenchMesh 设备文件 / 基类 / 引用设备文件", len(list((project / "devices").glob("*.yaml"))),
          len(list((project / "devices/bases").glob("*.yaml"))), len({r["file"] for r in profiles}))
    counts = []
    for row in profiles:
        count = row.pop("channels")
        if row["kind"] != "dmm" and type(count) is int and count > 0:
            counts.append([row["kind"], row["vendor"], row["model"], count])
    connections = {row["id"]: row.pop("connection") for row in profiles}
    check("benchmesh.commands", profiles, table("benchmesh.commands"))
    check("benchmesh.channels", counts, table("benchmesh.channels"))
    check("benchmesh.connections", connections, table("benchmesh.connections"))
    inventory("BenchMesh", profiles)
    for kind in sorted({r["kind"] for r in profiles}):
        inventory(kind, [r for r in profiles if r["kind"] == kind])
    site = table("benchmesh.models")
    path = CACHE / "benchmesh-instruments.html"
    if path.exists():
        website = runpy.run_path(str(ROOT / "scripts/build-benchmesh-website.py"))
        raw = path.read_bytes()
        print("网页快照 SHA-256", sha256(raw).hexdigest())
        check("benchmesh.models", website["extract"](raw.decode("utf-8")), site)
    else:
        print("缺少 BenchMesh 网页快照，跳过网页重建")
    # 与 modelReferences.ts 一致，用系列、类别和型号比对。贴牌设备的厂商以 YAML 身份匹配为依据另查。
    local = {(Path(p["file"]).stem, p["kind"], p["model"]): p["vendor"] for p in profiles}
    online = {(p["url"].split("/")[-2], p["kind"], p["model"]): p["vendor"] for p in site}
    print("本地独有", sorted(local.keys() - online.keys()), "网站独有", sorted(online.keys() - local.keys()))
    for key, brand in online.items():
        if key in local and local[key].casefold() != brand.casefold():
            print("  品牌标注差异", key, local[key], brand)

    examples = [builder["read_definition"](p, False)
                for p in sorted((project / "devices/examples").glob("*.yaml"))]
    included = {(family, model) for family, _, model in local}
    selected = [r for r in examples if (r["definition"], r["model"]) in included]
    # send 是正则模板，只对比相同模式文本。保留回复空格，仅去掉传输终止符。
    replies = defaultdict(set)
    for sample in selected:
        for pair in sample.get("replies", []):
            replies[sample["definition"], sample["model"], pair["send"]].add(pair["reply"].rstrip("\r\n"))
    for subset in (examples, selected):
        print("应答样例文件 / 应答行", len(subset), sum(len(s.get("replies", [])) for s in subset))
    print("同系列、型号、发送模式组", len(replies), "应答差异", [k for k, v in replies.items() if len(v) > 1])


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    catalog = runpy.run_path(str(ROOT / "scripts/build-catalog.py"))
    options = argparse.ArgumentParser(description=__doc__)
    options.add_argument("--verify-mit", action="store_true", help="在线核对固定版本 TC-Drivers")
    options.add_argument("--seven-zip", help="指定 7z 命令以核对原始 DMM 压缩包")
    options.add_argument("--write-chains", action="store_true", help="全量复核后保存分号链行号")
    args = options.parse_args()
    tc, chains = sources(catalog, args.seven_zip)
    licensed_chains = licensed(catalog, tc, args.verify_mit)
    benchmesh()
    path = ROOT / "src/catalogChains.json"
    if args.write_chains:
        if licensed_chains is None:
            options.error("生成前请同时指定 --verify-mit")
        path.write_bytes((json.dumps({"reference": chains, "mit": licensed_chains},
                                    ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode())
    stored = json.loads(path.read_text(encoding="utf-8"))
    check("catalogChains.reference", chains, stored["reference"])
    if licensed_chains is not None:
        check("catalogChains.mit", licensed_chains, stored["mit"])
    scope = load("docs/scopehal-models-0.3.json")
    print("scopehal 型号索引", dict(Counter(p["listing"] for p in scope)))
