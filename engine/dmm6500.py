"""读取 Keithley DMM6500 当前测量功能及其结果。"""

import math
from time import monotonic


FUNCTION_UNITS = {
    "VOLT:DC": "V",
    "RES": "Ω",
    "FRES": "Ω",
    "CURR:DC": "A",
    "CURR:AC": "A",
    "FREQ": "Hz",
    "PER": "s",
    "DIOD": "V",
    "CONT": "Ω",
    "VOLT:DC:RAT": "V/V",
    "CAP": "F",
}
FUNCTION_ALIASES = {
    "VOLTAGE:DC": "VOLT:DC",
    "FREQ:VOLT": "FREQ",
    "FREQ:CURR": "FREQ",
    "PER:VOLT": "PER",
    "PER:CURR": "PER",
}
TEMPERATURE_UNITS = {
    "CELS": "°C",
    "FAHR": "°F",
    "KELV": "K",
}
AC_VOLTAGE_UNITS = {
    "VOLT": "V",
    "DB": "dB",
    "DBM": "dBm",
}
RANGE_FUNCTIONS = {"VOLT:DC", "VOLT:AC", "CURR:DC", "CURR:AC", "RES", "FRES", "CAP"}
# DMM6500 参考手册 3-36，通断档使用 1 kΩ 固定量程。
CONTINUITY_RANGE = 1000
# DMM6500 用接近 9.91E37 的标量表示超量程。
OVERLOAD_THRESHOLD = 1e36
# 自动量程和低频交流检测的首笔测量可能长于普通 SCPI 查询。
MEASUREMENT_TIMEOUT_MS = 7000
# 在 Rust 的 12 秒等待时间内，为 VISA 写入和读取各留 2 秒及调度余量。
RANGE_QUERY_START_LIMIT_SECONDS = 7.5


def is_dmm6500(identity):
    fields = [field.strip().upper() for field in identity.split(",")]
    if len(fields) < 2 or fields[0] not in {"KEITHLEY INSTRUMENTS", "KEITHLEY INSTRUMENTS INC", "KEITHLEY INSTRUMENTS INC."}:
        return False
    index = 2 if fields[1] in {"INC", "INC."} else 1
    return index < len(fields) and fields[index] in {"DMM6500", "MODEL DMM6500"}


def _scpi_token(response):
    return response.strip().strip('"').upper()


def read_measurement(exchange, *, include_range=False):
    started = monotonic()
    function = _scpi_token(exchange(b":SENS:FUNC?\n", True))
    function = FUNCTION_ALIASES.get(function, function)
    result = {"function": function, "value": None, "quality": "unavailable"}
    unit = FUNCTION_UNITS.get(function)
    if function == "TEMP":
        unit = TEMPERATURE_UNITS.get(_scpi_token(exchange(b":TEMP:UNIT?\n", True)))
    elif function == "VOLT:AC":
        unit = AC_VOLTAGE_UNITS.get(_scpi_token(exchange(b":VOLT:AC:UNIT?\n", True)))
    if unit is None:
        return result
    result["unit"] = unit
    if include_range and function == "CONT":
        result["range"] = CONTINUITY_RANGE

    response = exchange(b":READ?\n", True, timeout_ms=MEASUREMENT_TIMEOUT_MS)
    try:
        value = float(response)
    except ValueError:
        return result
    if not math.isfinite(value):
        return result
    if abs(value) >= OVERLOAD_THRESHOLD:
        result["quality"] = "overload"
        return result

    result.update(value=value, quality="ok")
    if (include_range and function in RANGE_FUNCTIONS and unit not in {"dB", "dBm"} and
            monotonic() - started < RANGE_QUERY_START_LIMIT_SECONDS):
        # 自动量程可能在本次测量中切换，测量完成后再读取当前量程。
        response = exchange(f":{function}:RANG?\n".encode("ascii"), True)
        try:
            active_range = float(response)
        except ValueError:
            return result
        if math.isfinite(active_range) and active_range > 0:
            result["range"] = active_range
    return result


def read_legacy_voltage(exchange):
    function = _scpi_token(exchange(b":SENS:FUNC?\n", True))
    voltage = None
    if function in {"VOLT:DC", "VOLTAGE:DC"}:
        function = "VOLT:DC"
        value = float(exchange(b":READ?\n", True))
        if math.isfinite(value) and abs(value) < OVERLOAD_THRESHOLD:
            voltage = value
    return {"function": function, "voltage": voltage}
