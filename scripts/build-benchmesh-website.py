"""从保存的 BenchMesh 官网目录提取型号、类别和链接。"""

import argparse
from collections import Counter
import hashlib
import html
import json
from pathlib import Path
import re

BASE = "https://benchmesh.online"
KINDS = {"PSU": "supply", "DMM": "dmm", "OSC": "scope", "AWG": "generator"}
VENDORS = {
    "agilent": "Agilent", "bk": "B&K Precision", "feeltech": "FeelTech", "gwinstek": "GW Instek",
    "hantek": "Hantek", "juntek": "Juntek", "keithley": "Keithley", "keysight": "Keysight",
    "korad": "KORAD", "manson": "Manson", "owon": "OWON", "riden": "Riden",
    "rigol": "RIGOL", "siglent": "SIGLENT", "tek": "Tektronix", "tektronix": "Tektronix",
    "tenma": "TENMA", "tti": "Aim-TTi", "unit": "UNI-T",
}
# 个别兼容型号与共享协议的系列使用不同的品牌。
VENDOR_OVERRIDES = {
    ("korad_ka", "PS3005D"): "Velleman",
    ("owon_spe", "DC310S"): "Kiprim", ("owon_spe", "DC605S"): "Kiprim",
}

def extract(source: str):
    payload = []
    for match in re.finditer(r'<script(?: [^>]*)?>(.*?)</script>', source, re.S):
        script = match[1]
        if script.startswith("self.__next_f.push("):
            record = json.loads(script[len("self.__next_f.push("):-1])
            if record[0] == 1:
                payload.append(record[1])
    payload = "".join(payload)
    marker = '"families":'
    if payload.count(marker) != 1:
        raise ValueError("无法识别 BenchMesh 仪器目录数据")
    families, _ = json.JSONDecoder().raw_decode(payload.partition(marker)[2])
    links = {html.unescape(match) for match in re.findall(r'href="([^"]+)"', source)}
    rows = []
    for family in families:
        kinds = [KINDS[code] for code in family["classes"] if code in KINDS]
        if not kinds:
            continue
        vendor = VENDORS[family["id"].partition("_")[0]]
        for model in family["models"]:
            model_name = model["name"]
            brand = VENDOR_OVERRIDES.get((family["id"], model_name), vendor)
            route = "/instruments/" + family["id"] + "/" + model["slug"]
            if route not in links:
                raise ValueError("目录缺少型号链接：" + route)
            rows.extend(dict(vendor=brand, model=model_name, kind=kind, url=BASE + route) for kind in kinds)
    if len(rows) != len({(row["vendor"], row["model"], row["kind"]) for row in rows}):
        raise ValueError("目录存在重复的品牌、型号和类别组合")
    print("catalog:", len(families), "families,", sum(len(family["models"]) for family in families), "models")
    print("selected:", len(rows), "entries,", len({row["url"] for row in rows}), "detail pages;", Counter(row["kind"] for row in rows))
    return rows

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="保存的 /instruments 网页")
    parser.add_argument("output", type=Path, help="输出的型号 JSON")
    args = parser.parse_args()
    source = args.source.read_bytes()
    rows = extract(source.decode("utf-8"))
    args.output.write_text(json.dumps(rows, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    print("source sha256", hashlib.sha256(source).hexdigest())


if __name__ == "__main__":
    main()
