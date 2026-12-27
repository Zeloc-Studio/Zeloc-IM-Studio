"""Keithley 2231A-30-3 的三通道状态采集。"""

from contextlib import suppress
import math
import re

from visa_probe import VisaError


MODEL = "2231A-30-3"
CHANNELS = (1, 2, 3)


def is_supply2231a(identity):
    parts = [part.strip().upper() for part in identity.split(",")]
    if len(parts) < 2 or not re.fullmatch(r"KEITHLEY(?: INSTRUMENTS(?: INC\.?)?)?", parts[0]):
        return False
    index = 2 if parts[1] in {"INC", "INC."} else 1
    return index < len(parts) and parts[index] in {MODEL, f"MODEL {MODEL}"}


def _sample_number(response):
    text = response.strip()
    if not re.fullmatch(r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?", text):
        return None
    value = float(text)
    return value if math.isfinite(value) and abs(value) < 1e36 else None


def _read_channel(exchange):
    measured = {
        "voltage": _sample_number(exchange(b"MEAS:VOLT?\n", True)),
        "current": _sample_number(exchange(b"MEAS:CURR?\n", True)),
    }
    for name, command in (("setVoltage", b"VOLT?\n"), ("currentLimit", b"CURR?\n")):
        value = _sample_number(exchange(command, True))
        if value is not None:
            measured[name] = value
    output = _output_state(exchange(b"CHAN:OUTP?\n", True))
    if output is not None:
        measured["output"] = output
    return measured


def _output_state(response):
    return {"0": False, "OFF": False, "1": True, "ON": True}.get(response.strip().upper())


def read_supply2231a(exchange):
    # 保留仪器早先选中的通道。整次采集由同一会话顺序完成。
    selected = exchange(b"INST:NSEL?\n", True).strip().strip('"').upper()
    selected = re.sub(r"^CH(?:ANNEL)?\s*", "", selected)
    result = {"channels": {}}
    output = _output_state(exchange(b"OUTP:STAT?\n", True))
    if output is not None:
        result["output"] = output
    if selected not in {"1", "2", "3"}:
        return result

    original = int(selected)
    active = original
    awaiting_reply = False
    try:
        # 先读当前通道，然后遍历其余通道，最后恢复用户选中的通道。
        for channel in (original, *(item for item in CHANNELS if item != original)):
            if channel != active:
                # 即使切换操作部分完成后才报错，也尝试恢复原通道。
                active = channel
                exchange(f"INST:NSEL {channel}\n".encode("ascii"), False)
            awaiting_reply = True
            result["channels"][f"CH{channel}"] = _read_channel(exchange)
            awaiting_reply = False
    except (VisaError, OSError, ValueError):
        # 未收完查询应答时不能用通道恢复命令打断仪器。仅在选通道本身失败时尝试恢复。
        if not awaiting_reply and active != original:
            with suppress(VisaError, OSError, ValueError):
                exchange(f"INST:NSEL {original}\n".encode("ascii"), False)
        raise
    else:
        if active != original:
            exchange(f"INST:NSEL {original}\n".encode("ascii"), False)
    return result
