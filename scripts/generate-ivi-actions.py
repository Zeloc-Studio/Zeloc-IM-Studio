"""从已审核的 IVI-C 类头文件重建只读函数签名表。运行程序无需安装 SDK。"""
import argparse
from pathlib import Path
import re


ROOT = Path(__file__).resolve().parents[1]
HEADERS = Path("C:/Program Files/IVI Foundation/IVI/Include")
OUTPUT = ROOT / "engine/ivi_action_specs.py"
COUNTS = {
    "IviDmm": 24, "IviScope": 35, "IviFgen": 53, "IviDCPwr": 17, "IviACPwr": 39,
    "IviSwtch": 17, "IviPwrMeter": 30, "IviSpecAn": 44, "IviRFSigGen": 84,
    "IviCounter": 35, "IviDownconverter": 32, "IviUpconverter": 60, "IviDigitizer": 58,
}


def signatures(cls, source):
    # 基础会话操作单独实现，不将初始化、重置、原生句柄和通用属性访问暴露给用户。
    body = re.sub(r"/\*.*?\*/|//[^\n]*", "", source, flags=re.S)
    rows = re.findall(r"\bViStatus\s+_VI_FUNC\s+" + cls + r"_(\w+)\s*\(([^()]*)\)\s*;", body)
    names = [key for key, _ in rows]
    start = names.index("GetSpecificDriverCHandle") + 1
    result = {}
    for key, signature in rows[start:]:
        if key == "GetSpecificDriverIUnknownPtr":
            continue
        params = signature.split(",")
        if not re.fullmatch(r"\s*ViSession\s+vi\s*", params.pop(0)) or key in result:
            raise ValueError((cls, key))
        encoded = []
        for item in params:
            match = re.fullmatch(
                r"\s*Vi(Int8|Int16|Int32|Int64|Boolean|Real64|ConstString|String|Char)\s*(\*?)\s*(\w+)\s*(\[\])?\s*",
                item)
            if not match:
                raise ValueError((cls, key, item))
            kind, pointer, name, array = match.groups()
            # 输入缓冲区尺寸从相邻数组推导，读取则单独申请空间。新签名须先审核方向和长度。
            if array:
                if key.startswith(("Get", "Read", "Fetch", "Query")):
                    direction = "out"
                elif key.startswith(("Create", "Configure", "Set", "Write")):
                    direction = "in"
                else:
                    raise ValueError((cls, key, item))
            elif pointer:
                direction = "ptr"
            else:
                direction = ""
            encoded.append(f"{direction}{kind}:{name}")
        result[key] = " ".join(encoded)
    if len(result) != COUNTS[cls]:
        raise ValueError(f"{cls}: 请重新审核函数范围和 ABI，发现 {len(result)} 个函数")
    return result


def render(folder):
    lines = ['"""由 scripts/generate-ivi-actions.py 生成，保留 IVI-C 参数次序和大小写。"""',
             "", "SIGNATURES = {"]
    for cls in COUNTS:
        path = folder / (cls + ".h")
        if not path.is_file():
            path = folder / (cls + "_ni.h")
        lines.append(f'    "{cls}": {{')
        for action, signature in signatures(cls, path.read_text("latin1")).items():
            lines.append(f'        "{action}": "{signature}",')
        lines.append("    },")
    return "\n".join(lines + ["}", ""])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--include", type=Path, default=HEADERS)
    parser.add_argument("--check", action="store_true", help="仅比对已生成的签名清单")
    args = parser.parse_args()
    data = render(args.include)
    if args.check:
        if OUTPUT.read_text("utf8") != data:
            raise SystemExit("函数签名已变动，请审核更新。")
    else:
        OUTPUT.write_bytes(data.encode("utf-8"))
    print(f"{len(COUNTS)} classes, {sum(COUNTS.values())} signatures")
