"""静态审查用户提供的 TestFlow 快照。命令只用于资料检索，不产生仪器应答或驱动。"""

import csv
import hashlib
import json
import re
from collections import Counter, defaultdict
from html import unescape
from pathlib import Path


KINDS = {
    "Multimeter": "dmm", "Oscilloscope": "scope",
    "Power Supply": "supply", "Power Supply Module": "supply",
    "Function Generator": "generator", "Vector Signal Generator": "generator",
    "Clock Generator": "generator",
}
# 明确区分仪器命令和 TestFlow 自身的变量、等待、公式、图片封装、TSP 等操作。
TOKEN = re.compile(r"<[a-zA-Z0-9_%][a-zA-Z0-9_% ,/|]*>")
HEADER = re.compile(r"(?:\*[A-Z][A-Za-z0-9]*|:?[A-Z][A-Za-z0-9_]*(?::[A-Za-z0-9_]+)*)\??")
WEB_CELL = re.compile(r'<td [^>]*font-mono[^>]*break-all[^>]*>([^<]+)</td>')
READ_VERBS = re.compile(r"^(?:query|queries|reads?|gets?|retrieves?|fetches|returns?)\b", re.I)
SIDE_EFFECT = re.compile(
    r"(^|:)(CAL(?:I\w*)?|DIAG\w*|MMEM\w*|FILE\w*|FORMatdisk|REBOOT|DEL(?:E\w*)?|"
    r"TCAL|DISK|PROGram|SYSTem:COMMunicate|SYSTem:(?:RESet|PRESet)|"
    r"UPD(?:A\w*)?|SEC(?:U\w*)?|PASSWORD|FIRM\w*|SERVICE|LOCK|UNLOCK)(?:[:?]|$)", re.I)


def _rows(path: Path):
    with path.open(encoding="utf-8-sig", newline="") as f:
        yield from csv.DictReader(f)


def _require(valid, where):
    if not valid:
        raise ValueError(f"TestFlow 快照不一致，请先核对文件：{where}")


def _commands(root, row, seen, grades):
    """任何源文件或分级表错位都中止构建，避免质量等级套到另一条语法上。"""
    vendor_slug, slug = row["厂商slug"], row["型号组slug"]
    stem = vendor_slug + "__" + slug
    _require(re.fullmatch(r"[a-z0-9.-]+__[a-z0-9.-]+", stem) and stem not in seen, stem)
    seen.add(stem)
    url = f"https://testflowinc.com/instruments/{vendor_slug}/{slug}"
    page = f"原始HTML/型号参考页/{stem}.html"
    source = f"逐型号JSON/{stem}.json"
    _require((row["源页面URL"], row["原始HTML文件"], row["逐型号JSON"]) == (url, page, source), stem)
    doc = json.loads((root / source).read_text(encoding="utf-8-sig"))
    ins, cmds, meta = doc["instrument"], doc["commands"], doc["source"]
    markup = (root / page).read_bytes()
    _require(meta["url"] == url and meta["raw_html"] == page and
             hashlib.sha256(markup).hexdigest() == meta["raw_html_sha256"] == row["原始HTML_SHA256"], page)
    # 表格的可见命令列应一致。浏览器将连续空格折叠，原文中的 ?、括号和参数不做变换。
    texts = [" ".join(unescape(cell).split()) for cell in WEB_CELL.findall(markup.decode("utf8"))]
    _require(texts == [c["syntax"] for c in cmds], page)
    _require(doc["validation"]["all_hard_counts_match"] is True and
             len(cmds) == int(row["实际提取命令数"]) == int(row["页面声明命令数"]) and
             len(ins["models"]) == int(row["覆盖型号数(页面声明)"]) and
             ins["vendor"] == row["厂商"] and ins["types"] == [row["仪器类型"]] and
             ins["model_slug"] == slug and ins["vendor_slug"] == vendor_slug, source)
    group = grades.pop(source, [])
    _require(len(cmds) == len(group), source)
    for i, (c, grade) in enumerate(zip(cmds, group), 1):
        _require(c["index"] == i == int(grade["型号内序号"]) and grade["源页面URL"] == url and
                 grade["仪器类型"] == row["仪器类型"] and grade["厂商"] == row["厂商"] and
                 grade["原始HTML_SHA256校验"] == "通过" and
                 all(c[k] == grade[col] for k, col in (
                     ("syntax", "命令语法"), ("summary", "指令简称"),
                     ("description", "指令说明"), ("arguments", "参数(Arguments)"))),
                 f"{source} #{i}")
    return ins["models"], cmds, group


def _reason(c, grade, generic):
    if grade != "A":
        return "grade_" + grade
    s = c["syntax"]
    if not s.isascii() or not s.isprintable() or not s or not c["summary"].strip():
        return "encoding"
    if ";" in s:
        return "chain"
    if s.startswith(("wait(", "save2var ", "<Output Variable>", "[PNG:", "test")):
        return "software"
    if re.search(r"[\[\]=\\#]", s) or "..." in s or s.startswith("<"):
        return "script_or_wrapper"
    tokens = TOKEN.findall(s)
    clean = TOKEN.sub("X", s)
    if ("<" in clean or ">" in clean or any(t[1:-1].strip() != t[1:-1] for t in tokens)
            or (tokens and c["arguments"] == "None")):
        return "placeholder"
    head, _, args = clean.partition(" ")
    if not HEADER.fullmatch(head) or "?" in args or "::" in head:
        return "syntax"
    if generic and not (head.startswith("*") or ":" in head.lstrip(":")):
        return "non_scpi"
    if (SIDE_EFFECT.search(head) or re.search(r"\b(?:calibration|factory reset|erase)\b", c["summary"], re.I)
            or head.upper() in {"*CAL?", "*REBOOT?", "*LOCK", "*UNLOCK", "*UNREMOTE"}):
        return "maintenance"
    # 同时比对标题与说明，不能凭页面的语义查询总数把写入当作读取。
    desc = c["description"].removeprefix(c["summary"]).strip()
    if c["qmark"] != head.endswith("?"):
        return "direction"
    if head.endswith("?"):
        if (re.match(r"(sets?|writes?|turns?|enables?|disables?)\b", desc, re.I)
                and not re.search(r"\b(returns?|queries|reports?|reads?)\b", desc, re.I)):
            return "direction"
    elif READ_VERBS.match(c["summary"]) or READ_VERBS.match(desc):
        return "direction"
    if not all(x.isprintable() for x in (c["arguments"], c["summary"])):
        return "encoding"
    if any(s.count(x) % 2 for x in "'\"") or clean.count("(") != clean.count(")"):
        return "syntax"
    if len(c["arguments"]) > 200:
        return "large_enum"
    return None


def extract(root: Path):
    """返回逐型号参考条目及审查统计。同页明确列出的多个型号共用只读命令列表。"""
    root = Path(root)
    grades = defaultdict(list)
    for i, (row, grade) in enumerate(zip(_rows(root / "全部命令.csv"),
                                          _rows(root / "审查" / "全部命令_质量分级.csv"), strict=True), 1):
        _require(i == int(row["全局序号"]) and row.items() <= grade.items(), f"全部命令.csv #{i}")
        grades[row["逐型号JSON"]].append(grade)
    seen, profiles, rejected = set(), [], Counter()
    models_total = total = retained = 0
    for row in _rows(root / "型号目录.csv"):
        models, cmds, group = _commands(root, row, seen, grades)
        vendor, category = row["厂商"], row["仪器类型"]
        kind = KINDS.get(category, "generic")
        total += len(cmds)
        models_total += len(models)
        names = []
        for m in models:
            name = m["name"].removeprefix(vendor + " ")
            if (m["type"] == category and name != m["name"] and re.search(r"\d", name)
                    and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_. -]*", name)
                    and not re.search(r"series|family|xx", name, re.I)):
                names.append(name)
        if not names:
            rejected["unresolved_model"] += len(cmds)
            continue
        commands = []
        for c, g in zip(cmds, group):
            reason = _reason(c, g["质量等级"], kind == "generic")
            if reason:
                rejected[reason] += 1
                continue
            arg = c["arguments"]
            commands.append([c["syntax"], c["summary"].strip().rstrip("."), c["index"],
                             "" if arg == "None" else arg, ""])
        # 只剩 IEEE 488.2 通用命令的页不足以支持一个新的具体型号条目。
        if not any(not item[0].startswith("*") for item in commands):
            rejected["common_only"] += len(commands)
            continue
        retained += len(commands)
        for model in names:
            profiles.append(dict(vendor=vendor, model=model, kind=kind, ref=row["源页面URL"],
                                 commands=commands, subtype=category))
    _require(seen and not grades, "型号目录.csv")
    return profiles, {
        "pages": len(seen), "source_models": models_total, "source_commands": total,
        "kept_pages": len({p["ref"] for p in profiles}), "kept_commands": retained,
        "rejected": dict(sorted(rejected.items())), "models": len(profiles),
        "by_kind": dict(Counter(p["kind"] for p in profiles)),
        "vendors": len({p["vendor"] for p in profiles}),
        "expanded_commands": sum(len(p["commands"]) for p in profiles),
    }


if __name__ == "__main__":
    import sys
    folder = (Path(sys.argv[1]) if len(sys.argv) > 1 else
              Path(__file__).resolve().parents[2] / "OLD/参考资料/其他/TestFlow命令库")
    _, stats = extract(folder)
    print(json.dumps(stats, ensure_ascii=False, indent=2))
