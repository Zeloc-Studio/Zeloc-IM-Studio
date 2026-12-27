"""在已有、已核对身份的 IVI-C 会话内执行单项操作。类型和权限只取自本地规范表。"""
import ctypes as ct
import json
import math
import re
from functools import lru_cache
from pathlib import Path

from ivi_actions import action_specs, bind_actions, run_action
from ivi_dmm import CLASS_BASE, INHERENT_BASE, _error
from ivi_inventory import CLASSES
from visa_probe import VisaError


TYPES = {"Int32": ct.c_int32, "Int64": ct.c_int64, "Boolean": ct.c_uint16,
         "Real64": ct.c_double, "String": ct.c_char_p}
# 重复能力的名称及计数必须由相应类驱动提供，不能推测 CH1、CH2 等名字。
NAMES = {
    "Channel": ("Channel", INHERENT_BASE + 203),
    "OutputChannel": ("Channel", INHERENT_BASE + 203),
    "OutputPhase": ("OutputPhase", CLASS_BASE + 36),
    "DataMarker": ("DataMarker", CLASS_BASE + 603),
    "SparseMarker": ("SparseMarker", CLASS_BASE + 702),
    "Trace": ("Trace", CLASS_BASE + 18),
    "TriggerSource": ("TriggerSource", CLASS_BASE + 22),
    "ArmSource": ("ArmSource", CLASS_BASE + 1008),
}
# 下列选择器是全局属性。查询相关属性时不得擅自切换当前目标。
SELECTORS = {
    "ACTIVE_TRIGGER_SOURCE": ("TriggerSource", 22), "ACTIVE_ARM_SOURCE": ("ArmSource", 1008),
    "ACTIVE_IF_OUTPUT": ("IFOutput", 4), "ACTIVE_RF_INPUT": ("RFInput", 11),
    "ACTIVE_IF_INPUT": ("IFInput", 7), "ACTIVE_RF_OUTPUT": ("RFOutput", 12),
    "ACTIVE_LF_GENERATOR": ("LFGenerator", 104), "ACTIVE_MARKER": ("Marker", 203),
}
COMMON = {
    "reset": ("复位仪器", "Reset instrument", True),
    "ResetWithDefaults": ("按默认值复位", "Reset with defaults", True),
    "Disable": ("禁用仪器输出与功能", "Disable instrument", True),
    "self_test": ("运行仪器自检", "Run self-test", True),
    "revision_query": ("查询驱动和固件版本", "Query driver and firmware revisions", False),
    "error_query": ("取出一条仪器错误", "Pop instrument error", True),
    "ClearError": ("清除驱动错误", "Clear driver error", True),
    "GetError": ("读取驱动错误", "Read driver error", False),
    "GetNextInterchangeWarning": ("取出下一条互换性警告", "Pop interchange warning", True),
    "GetNextCoercionRecord": ("取出下一条值调整记录", "Pop coercion record", True),
    "ClearInterchangeWarnings": ("清空互换性警告", "Clear interchange warnings", True),
    "ResetInterchangeCheck": ("复位互换性检查", "Reset interchange check", True),
}
TEXT_SIZE = 65536
UNSUPPORTED = {0xBFFA000C, 0xBFFA000D, 0xBFFA000E, 0xBFFA0011, 0xBFFA0012, 0xBFFA0046}


def bind_controls(name, library, functions):
    bind_actions(name, library, functions)
    attr = [ct.c_uint32, ct.c_char_p, ct.c_uint32]
    for kind, typ in TYPES.items():
        for verb in ("Get", "Set", "Check"):
            key = verb + "AttributeVi" + kind
            fn = getattr(library, name + "_" + key, None)
            if fn is None:
                continue
            out = [ct.c_int32, typ] if kind == "String" else [ct.POINTER(typ)]
            fn.argtypes = attr + (out if verb == "Get" else [typ])
            fn.restype = ct.c_int32
            functions[key] = fn
    # 使用标准 C 字符缓冲区，长度参数仅出现在相应原型中。
    text = [ct.c_int32, ct.c_char_p]
    signatures = {
        "self_test": [ct.POINTER(ct.c_int16), ct.c_char_p],
        "error_query": [ct.POINTER(ct.c_int32), ct.c_char_p],
        "revision_query": [ct.c_char_p, ct.c_char_p],
        "GetError": [ct.POINTER(ct.c_int32), *text],
        "GetNextInterchangeWarning": text, "GetNextCoercionRecord": text,
    }
    for key in COMMON:
        fn = getattr(library, name + "_" + key, None)
        if fn is not None:
            fn.argtypes = [ct.c_uint32, *signatures.get(key, [])]
            fn.restype = ct.c_int32
            functions[key] = fn


@lru_cache(maxsize=1)
def catalog():
    data = json.loads(Path(__file__).with_name("ivi_attributes.json").read_text(encoding="utf-8"))
    if set(data) != set(CLASSES):
        raise ValueError("Incomplete IVI class catalog.")
    return {name: {row["key"]: row for row in rows} for name, rows in data.items()}


def _check(status, context):
    if status < 0:
        code = status & 0xffffffff
        hint = "IVI_UNSUPPORTED: " if code in UNSUPPORTED else ""
        raise _error("iviConnectFailed", f"{hint}{context}: 0x{code:08X}")
    return status


def _text(value):
    if b"\0" not in value.raw:
        raise ValueError("Incomplete IVI string.")
    return value.value.decode("ascii", errors="replace")


def _common(driver, key):
    args, result = [], {}
    message = ct.create_string_buffer(TEXT_SIZE)
    if key == "revision_query":
        revision = ct.create_string_buffer(TEXT_SIZE)
        args = [revision, message]
    elif key in ("self_test", "error_query", "GetError"):
        code = ct.c_int16() if key == "self_test" else ct.c_int32()
        args = [ct.byref(code), TEXT_SIZE, message] if key == "GetError" else [ct.byref(code), message]
    elif key.startswith("GetNext"):
        args = [TEXT_SIZE, message]
    status = _check(driver.functions[key](driver.handle, *args), key)
    if status:
        result["warning"] = f"0x{status:08X}"
    if key == "revision_query":
        result.update(driver=_text(revision), firmware=_text(message))
    elif args:
        result["message"] = _text(message)
        if not key.startswith("GetNext"):
            result["code"] = code.value
    return result


def _get(driver, kind, identifier, channel, key):
    fn = driver.functions.get("GetAttributeVi" + kind)
    if not fn:
        raise ValueError("IVI_UNSUPPORTED: " + key)
    if kind == "String":
        buf = ct.create_string_buffer(TEXT_SIZE)
        if _check(fn(driver.handle, channel, identifier, TEXT_SIZE, buf), key):
            raise ValueError("Incomplete IVI string: " + key)
        return _text(buf)
    out = TYPES[kind]()
    status = _check(fn(driver.handle, channel, identifier, ct.byref(out)), key)
    if status or not math.isfinite(out.value):
        raise ValueError(f"{key}: invalid reading or driver warning 0x{status:08X}")
    if kind == "Boolean":
        if out.value not in (0, 1):
            raise ValueError("Invalid IVI boolean.")
        return bool(out.value)
    # JSON 到浏览器的数值精度只有 53 位。
    return str(out.value) if kind == "Int64" else out.value


def _typed(kind, value):
    if kind == "String":
        if isinstance(value, str) and value.isascii() and value.isprintable() and len(value) < TEXT_SIZE:
            return value.encode("ascii")
    elif kind == "Boolean":
        if type(value) is bool:
            return value
    elif kind == "Real64":
        if type(value) in (int, float) and abs(value) <= 1.7976931348623157e308 and math.isfinite(value):
            return float(value)
    else:
        bits = 64 if kind == "Int64" else 32
        if bits == 64 and isinstance(value, str) and re.fullmatch(r"-?[0-9]{1,19}", value):
            value = int(value)
        if type(value) is int and -(1 << (bits-1)) <= value < (1 << (bits-1)):
            return value
    raise ValueError("Invalid IVI " + kind + " value.")


def _names(driver, scope):
    if scope in SELECTORS:
        suffix, offset = SELECTORS[scope]
        identifier = CLASS_BASE + offset
    else:
        suffix, identifier = NAMES[scope]
    fn = driver.functions.get("Get" + suffix + "Name")
    if not fn:
        raise ValueError("IVI_UNSUPPORTED: " + scope)
    count = _get(driver, "Int32", identifier, None, scope)
    if not 0 <= count <= 65536:
        raise ValueError("Invalid IVI repeated capability count.")
    result = []
    for index in range(1, min(count, 256) + 1):
        buf = ct.create_string_buffer(1024)
        status = _check(fn(driver.handle, index, len(buf), buf), scope)
        value = _text(buf)
        if status or not value or not value.isascii() or not value.isprintable():
            raise ValueError("Invalid IVI repeated capability name.")
        result.append(value)
    return {"names": result, "total": count}


def _channel(field, channel):
    if not field["scope"]:
        if channel not in ("", None):
            raise ValueError("Global IVI attribute does not accept a channel.")
        return None
    # 仅接受一个名称，禁止广播语法及通道列表。未枚举出名称时允许厂商定义的物理名。
    if not isinstance(channel, str) or not re.fullmatch(r"[a-zA-Z0-9_.+/\-][a-zA-Z0-9_.+/\- ]{0,255}", channel):
        raise ValueError("Enter a single IVI repeated capability name.")
    return channel.encode("ascii")


def _read(driver, rows, field, channel):
    result = {}
    if field.get("selector"):
        s = rows[field["selector"]]
        result["selected"] = _get(driver, s["type"], s["id"], None, s["key"])
        if result["selected"] == "":
            raise ValueError("No active selector: " + s["key"])
    result["value"] = _get(driver, field["type"], field["id"], channel, field["key"])
    return result


def _set(driver, rows, field, channel, request):
    key, kind = field["key"], field["type"]
    if not field["write"] or request.get("confirmed") is not True:
        raise ValueError("IVI attribute is read-only or unconfirmed.")
    value = _typed(kind, request.get("value"))
    setter = driver.functions.get("SetAttributeVi" + kind)
    if not setter:
        raise ValueError("IVI_UNSUPPORTED: " + key)
    before = _read(driver, rows, field, channel)
    expected = request.get("expected")
    if before != expected or type(before["value"]) is bool and type(expected["value"]) is not bool:
        raise ValueError("IVI_CHANGED: " + key)
    args = (driver.handle, channel, field["id"], value)
    check = driver.functions.get("CheckAttributeVi" + kind)
    if not check:
        raise ValueError("IVI_UNSUPPORTED: CheckAttributeVi" + kind)
    # 类型、值或当前模式预检不通过时不调用 SetAttribute，避免跨版本强行写入。
    if _check(check(*args), key):
        raise ValueError("IVI preflight warning: " + key)
    status = _check(setter(*args), key)
    try:
        after = _read(driver, rows, field, channel)
    except VisaError as exc:
        raise _error("iviConnectFailed", "IVI_UNVERIFIED: " + str(exc)) from exc
    except ValueError as exc:
        raise ValueError("IVI_UNVERIFIED: " + str(exc)) from exc
    if after.get("selected") != before.get("selected"):
        raise ValueError("IVI_UNVERIFIED: selector changed")
    if status:
        after["warning"] = f"0x{status:08X}"
    return after


def _actions(name, functions):
    return action_specs(name, functions) + [
        {"key": key, "label": label, "en": en, "write": write, "params": []}
        for key, (label, en, write) in COMMON.items() if key in functions
    ]


def control(name, driver, request):
    if not isinstance(request, dict) or name not in CLASSES:
        raise ValueError("Invalid IVI control request.")
    op, key = request.get("op"), request.get("key")
    rows = catalog()[name]
    functions = driver.functions
    if op == "catalog":
        fields = [{**f, "write": f["write"] and all(verb + "AttributeVi" + f["type"] in functions
                                                    for verb in ("Check", "Set"))}
                  for f in rows.values() if "GetAttributeVi" + f["type"] in functions]
        return {"iviClass": name, "attributes": fields, "actions": _actions(name, functions)}
    if not isinstance(key, str):
        raise ValueError("Missing IVI operation name.")
    if op == "action":
        spec = next((s for s in _actions(name, functions) if s["key"] == key), None)
        if spec is None:
            raise ValueError("IVI_UNSUPPORTED: " + key)
        if spec["write"] and request.get("confirmed") is not True:
            raise ValueError("IVI action requires explicit confirmation.")
        if key in COMMON:
            return _common(driver, key)
        return run_action(name, functions, driver.handle, key, request.get("args", {}))
    if key not in rows:
        raise ValueError("Unknown IVI attribute.")
    field = rows[key]
    if op == "names":
        return _names(driver, field["scope"] or key) if field["scope"] or key in SELECTORS else {"names": []}
    channel = _channel(field, request.get("channel"))
    if op == "read":
        return _read(driver, rows, field, channel)
    if op == "write":
        return _set(driver, rows, field, channel, request)
    raise ValueError("Unknown IVI operation.")


def overview(name, driver):
    """无固定通道表的类别仅自动读取少量全局状态，不触发采集、清除或切换。"""
    values = {}
    for key, field in catalog()[name].items():
        if field["scope"] or field.get("selector") or not (
                key.endswith("_COUNT") or key.startswith("ACTIVE_")):
            continue
        try:
            values[key] = _get(driver, field["type"], field["id"], None, key)
        except VisaError as error:
            if "IVI_UNSUPPORTED" not in str(error):
                raise
        if len(values) >= 4:
            break
    return {"iviClass": name, "channels": [{"name": name, "values": values}]}
