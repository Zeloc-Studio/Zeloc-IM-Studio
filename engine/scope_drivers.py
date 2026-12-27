"""示波器读帧分派。只使用会话内的身份应答，不接受前端传入的驱动或型号。"""

from math import isfinite
import re

from scope_waveform import decode_block, display_frame, frame_queries, remaining_ms
from siglent_scope import read_scope_frame as read_siglent


# 依据各系列编程手册的型号清单和 WAVeform 章节。未经证明兼容的同品牌型号不试发命令。
_FAMILIES = (
    ("SIGLENT TECHNOLOGIES", r"SDS(?:1102|1202)XHD", "siglent", 2),
    ("SIGLENT TECHNOLOGIES", r"SDS(?:804|814|824|1104|1204|2104|2204|2354|2504)XHD", "siglent", 4),
    ("SIGLENT TECHNOLOGIES", r"SDS2[12]02XPLUS", "siglent-plus", 2),
    ("SIGLENT TECHNOLOGIES", r"SDS(?:2104|2204|2354)XPLUS", "siglent-plus", 4),
    ("RIGOL TECHNOLOGIES", r"DS1[12]02Z-E|DS2[123]02A|MSO2[123]02A(?:-S)?", "rigol", 2),
    ("RIGOL TECHNOLOGIES", r"DS1054Z|DS(?:1074|1104)Z(?:-S)?(?:PLUS)?|MSO(?:1074|1104)Z(?:-S)?", "rigol", 4),
    ("RIGOL TECHNOLOGIES", r"DHO(?:8[01]2|1(?:07|10|20)2)|MSO5(?:07|10)2", "rigol", 2),
    ("RIGOL TECHNOLOGIES", r"DHO(?:8[01]4|9[12]4S?|1(?:07|10|20)4|4[248]04)|MSO5(?:07|10|20|35)4", "rigol", 4),
    ("UNI-T TECHNOLOGIES", r"UPO2072CS|(?:UPO|MSO)2102CS", "unit", 2),
    ("UNI-T TECHNOLOGIES", r"(?:UPO|MSO)2104CS", "unit", 4),
)


def scope_profile(identity):
    parts = [part.strip().upper() for part in identity.split(",", 2)]
    if len(parts) < 2:
        return None
    vendor, model = parts[:2]
    model = re.sub(r"^([DM]SO)-X", r"\1X", "".join(model.split()))
    for manufacturer, pattern, family, channels in _FAMILIES:
        if vendor == manufacturer and re.fullmatch(pattern, model):
            return family, channels
    if vendor == "KEYSIGHT TECHNOLOGIES" or (vendor == "AGILENT TECHNOLOGIES" and re.match(r"[DM]SOX[23]", model)):
        if re.fullmatch(r"EDUX10[05]2[AG]|DSOX(?:1102|120[24])[AG]|[DM]SOX(?:20[012][24]A|30[1-9][24]T)", model):
            return "keysight", int(model[-2])
    return None


def _read_preamble(ask, family):
    # RIGOL DS1000Z PGA19108 p242、InfiniiVision 1000 X p637、UNI-T UPO2000CS p83。
    # 前言的 format 编号不跨品牌通用。查询实际模式与传输格式，不在读帧过程中更改它们。
    keysight = family == "keysight"
    mode = ask(":WAVeform:POINts:MODE" if keysight else ":WAVeform:MODE").upper()
    if (mode not in ("NORM", "NORMAL") or ask(":WAVeform:FORMat").upper() != "BYTE"
            or keysight and ask(":WAVeform:UNSigned").upper() not in ("1", "ON")):
        raise ValueError(f"{family.upper()}_WAVEFORM_FORMAT: Expected normal screen mode, unsigned BYTE.")
    fields = ask(":WAVeform:PREamble").split(",")
    if len(fields) != 10:
        raise ValueError("Expected a ten-field waveform preamble.")
    numbers = [float(field) for field in fields]
    if not all(isfinite(n) and abs(n) <= 1e15 for n in numbers):
        raise ValueError("Invalid numeric waveform preamble.")
    _, _, count, _, dx, xorigin, xref, dy, yorigin, yref = numbers
    if not count.is_integer() or not 0 <= count <= 10000 or dx < 1e-15 or dy < 1e-15:
        raise ValueError("Invalid sample count or increment in waveform preamble.")
    # Keysight 的 YORigin 以伏特给出。RIGOL 和 UNI-T 则以码值给出。
    zero = yref * dy - yorigin if keysight else (yref + yorigin) * dy
    return int(count), dx, dy, zero, xorigin - xref * dx


def _read_screen(exchange, family, channels):
    deadline, ask, number = frame_queries(exchange)
    source = re.fullmatch(r"CHAN(?:NEL)?([1-4])", ask(":WAVeform:SOURce"), re.IGNORECASE)
    if not source or int(source[1]) > channels:
        raise ValueError("Select an available analog channel as the waveform source.")
    channel = int(source[1])
    count, interval, step, zero, origin = _read_preamble(ask, family)
    seconds_per_div = number(":TIMebase:MAIN:SCALe" if family == "rigol" else ":TIMebase:SCALe")
    # UNI-T CS 不提供采样率查询，只能标注传输波形的有效点率。
    rate = 1 / interval if family == "unit" else number(":ACQuire:SRATe")
    scale = number(f":CHANnel{channel}:SCALe")
    offset = number(f":CHANnel{channel}:OFFSet", positive=False)
    if family == "keysight":
        state = int(ask(":OPERegister:CONDition"))
        if not 0 <= state <= 65535:
            raise ValueError("Invalid operation condition register.")
        trigger = "STOP" if not state & 8 else "WAIT" if state & 32 else "TD"
    else:
        trigger = ask(":TRIGger:STATus").upper()
        if family == "unit" and trigger == "REPLAY":
            trigger = "STOP"
    raw = exchange(b":WAVeform:DATA?\n", True, binary=True, timeout_ms=remaining_ms(deadline))
    codes = decode_block(raw, unsigned=True)
    # UNI-T 的 NORMal 模式前言可能以 0 表示屏幕记录，实际点数来自 IEEE 块头。
    if len(codes) > 10000 or (len(codes) != count and not (family == "unit" and count == 0)):
        raise ValueError("Waveform length does not match the screen preamble.")
    if family == "keysight" and any(code in (0, 1, 255) for code in codes):
        raise ValueError("KEYSIGHT_WAVEFORM_CLIPPED: Missing or clipped samples. Adjust the range and retry.")
    frame = display_frame(codes, channel=channel, rate=rate, scale=scale, offset=offset,
                          seconds_per_div=seconds_per_div, trigger=trigger, step=step,
                          zero_volts=zero, interval=interval, deadline=deadline)
    frame["originSeconds"] = origin
    return frame


def read_scope_frame(exchange, profile):
    family, channels = profile
    if family in ("siglent", "siglent-plus"):
        return read_siglent(exchange, plus=family == "siglent-plus", channels=channels)
    return _read_screen(exchange, family, channels)
