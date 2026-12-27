"""示波器共用的有界 IEEE 488.2 块解析、采样统计和显示抽取。"""

from array import array
from math import isfinite, sqrt
import sys
import time

from visa_probe import MAX_BLOCK_BYTES, TIMEOUT_MS

DISPLAY_POINTS = 10_000
_CHUNK_POINTS = 262_144
# BYTE 先将有符号码平移为 0..255，平方拆为高低字节，分两次用内置 sum 累加。
_SIGN_BIAS = bytes(i ^ 128 for i in range(256))
_SQUARE_LOW = bytes(i * i & 255 for i in range(256))
_SQUARE_HIGH = bytes(i * i >> 8 for i in range(256))
# 单次读帧在 12 秒内结束，为侧车序列化和传输预留时间。
FRAME_TIMEOUT = 11.5


def remaining_ms(deadline):
    remaining = int((deadline - time.monotonic()) * 1000)
    if remaining <= 0:
        raise ValueError("Waveform capture could not finish within 12 seconds. Reduce acquisition depth and retry.")
    return remaining


def decode_block(raw, width="BYTE", order=None, *, unsigned=False):
    # 依赖块头给出的精确长度切片，不能 strip，否则会丢掉值为 0x0A / 0x0D 的采样点。
    if not raw.startswith(b"#") or not b"1" <= raw[1:2] <= b"9":
        raise ValueError("Expected an IEEE 488.2 definite-length waveform block.")
    start = 2 + int(raw[1:2])
    size = raw[2:start]
    if len(raw) < start or not size.isdigit():
        raise ValueError("Invalid waveform block length.")
    length = int(size)
    end = start + length
    if (not 0 < length <= MAX_BLOCK_BYTES or end > len(raw)
            or raw[end:] not in (b"", b"\n", b"\n\n", b"\r\n") or width == "WORD" and length % 2):
        raise ValueError("Unexpected size or trailing data in waveform block.")
    codes = array("B" if unsigned else "b" if width == "BYTE" else "h")
    codes.frombytes(memoryview(raw)[start:end])
    if len(codes) < 2:
        raise ValueError("A waveform needs at least two samples.")
    if width == "WORD" and (order == "LSB") != (sys.byteorder == "little"):
        codes.byteswap()
    return codes


def _rising_edges(codes, low, high, deadline):
    # 越过迟滞带上下界才再次计数。跨块保留 armed，避免恰好在边界上的上升沿丢失。
    armed = False
    if codes.itemsize != 1:
        for i, value in enumerate(codes):
            if i % _CHUNK_POINTS == 0:
                remaining_ms(deadline)
            if value <= low:
                armed = True
            elif armed and value >= high:
                armed = False
                yield i
        return

    # 将每个原始字节映射为低电平、迟滞带或高电平，在 C 层跳过连续采样点。
    values = array(codes.typecode, bytes(range(256)))
    table = bytes(1 if value <= low else 2 if value >= high else 0 for value in values)
    raw = memoryview(codes)
    for start in range(0, len(codes), _CHUNK_POINTS):
        remaining_ms(deadline)
        states = raw[start:start + _CHUNK_POINTS].tobytes().translate(table)
        pos = 0
        while True:
            if not armed:
                pos = states.find(b"\x01", pos)
                if pos < 0:
                    break
                armed = True
                pos += 1
            pos = states.find(b"\x02", pos)
            if pos < 0:
                break
            armed = False
            yield start + pos
            pos += 1


def _frequency(codes, mean, span, interval, deadline):
    if span < 4:
        return None
    low, high = mean - span * 0.1, mean + span * 0.1
    first = last = None
    shortest, longest, cycles = len(codes), 0, 0
    for i in _rising_edges(codes, low, high, deadline):
        if first is None:
            first = i
        else:
            period = i - last
            if period < shortest:
                shortest = period
            if period > longest:
                longest = period
            # 最短周期只会缩短，最长周期只会增加，后续不可能重新满足条件。
            if shortest < 3 or longest > shortest * 1.5:
                return None
            cycles += 1
        last = i
    if cycles < 2:
        return None
    return cycles / ((last - first) * interval)


def _statistics(codes, step, offset, interval, deadline):
    # 用整数累加，按整个返回块计算。只在送往界面时抽取点，保留峰值和直流分量。
    low = high = codes[0]
    total = squares = 0
    for start in range(0, len(codes), _CHUNK_POINTS):
        remaining_ms(deadline)
        chunk = codes[start:start + _CHUNK_POINTS]
        if chunk.itemsize == 1:
            signed = chunk.typecode == "b"
            values = chunk.tobytes().translate(_SIGN_BIAS) if signed else chunk.tobytes()
            bias = 128 if signed else 0
            low, high = min(low, min(values) - bias), max(high, max(values) - bias)
            subtotal = sum(values)
            total += subtotal - bias * len(values)
            # sum((x - bias)²) 完整保留整数精度，在算均值和方差前还原有符号码。
            squares += sum(values.translate(_SQUARE_LOW)) + (sum(values.translate(_SQUARE_HIGH)) << 8)
            squares += bias * (bias * len(values) - 2 * subtotal)
        else:
            low, high = min(low, min(chunk)), max(high, max(chunk))
            total += sum(chunk)
            squares += sum(value * value for value in chunk)
    count = len(codes)
    center = total / count
    mean = center * step - offset
    variance = (squares * count - total * total) / (count * count)
    return {
        "min": low * step - offset, "max": high * step - offset, "mean": mean,
        "rms": sqrt(variance * step * step + mean * mean), "peakToPeak": (high - low) * step,
        "frequency": _frequency(codes, center, high - low, interval, deadline),
    }


def frame_queries(exchange):
    deadline = time.monotonic() + FRAME_TIMEOUT

    def ask(command):
        timeout = min(TIMEOUT_MS, remaining_ms(deadline))
        return exchange((command + "?\n").encode("ascii"), True, timeout_ms=timeout).strip()

    def number(command, *, positive=True, integer=False):
        value = float(ask(command))
        if (not isfinite(value) or abs(value) > 1e15 or positive and value < 1e-15
                or integer and not value.is_integer()):
            raise ValueError(f"Invalid waveform setting for {command}.")
        return int(value) if integer else value

    return deadline, ask, number


def display_frame(codes, *, channel, rate, scale, offset, seconds_per_div, trigger,
                  step, zero_volts, interval, deadline):
    # 电压换算的零点和仪器面板的偏移量不一定相等。不要用显示偏移代替前言中的零点。
    skip = (len(codes) + DISPLAY_POINTS - 1) // DISPLAY_POINTS
    stats = _statistics(codes, step, zero_volts, interval, deadline)
    remaining_ms(deadline)
    return {
        "channel": channel, "rate": rate, "points": len(codes), "scale": scale, "offset": offset,
        "secondsPerDiv": seconds_per_div, "trigger": trigger,
        "samples": [value * step - zero_volts for value in codes[::skip]],
        "interval": interval * skip, "stats": stats,
    }
