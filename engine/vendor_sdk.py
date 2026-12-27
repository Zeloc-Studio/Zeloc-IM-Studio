"""仅在本机解析文本应答，不打开 VISA、不执行命令。"""

import math
import re

from rs_scpi import Conversions as rs

_NUMBER = re.compile(
    r"([+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[Ee][+-]?[0-9]+)?)"
    r"[ \t]*([fpnuµμmkMGT]?)(Hz|V|A|W|F|s|m)?"
)
_SCALE = {
    "": 1, "f": 1e-15, "p": 1e-12, "n": 1e-9, "u": 1e-6, "µ": 1e-6,
    "μ": 1e-6, "m": 1e-3, "k": 1e3, "M": 1e6, "G": 1e9, "T": 1e12,
}


def _convert(item):
    value = rs.string_to_pure_bool(item)
    if value is not None:
        return {"raw": item, "value": value, "unit": ""}
    # 不接受厂商将 MAX、OFF 等换成数字哨兵的途径，禁止使用任意表达式。
    match = _NUMBER.fullmatch(item)
    if not match:
        raise ValueError
    number, prefix, unit = match.groups()
    if prefix == "m" and not unit:
        prefix, unit = "", "m"
    if prefix and not unit:
        raise ValueError
    factor = _SCALE[prefix]
    suffix = prefix + (unit or "")
    # 上游 1.132.0 把 pF 标成 1E-2。只有与 SI 表一致的换算才委托给上游。
    if suffix and rs.number_si_suffix.get(suffix) == factor:
        value = rs.str_to_float(number + suffix)
    else:
        value = rs.str_to_float(number) * factor
    if not math.isfinite(value) or (value == 0 and any(c in '123456789' for c in number.lower().split('e')[0])):
        raise ValueError
    return {"raw": item, "value": value, "unit": unit or ""}


def parse_vendor_response(text):
    if not isinstance(text, str) or not text.strip():
        return {"ok": False, "code": "empty"}
    if len(text) > 4096 or text.count(",") >= 128:
        return {"ok": False, "code": "too_long"}
    values = []
    for index, item in enumerate(text.split(",")):
        try:
            values.append(_convert(item.strip()))
        except (ValueError, OverflowError):
            return {"ok": False, "code": "unsupported", "index": index}
    return {"ok": True, "library": "RsInstrument", "version": "1.132.0", "values": values}
