"""SIGLENT SDS X HD 和 SDS2000X Plus 单帧读取。不切换通道、位宽或采集状态。"""

import re

from scope_waveform import decode_block, display_frame, frame_queries, remaining_ms
from visa_probe import MAX_BLOCK_BYTES


def read_scope_frame(exchange, *, plus=False, channels=4):
    deadline, ask, number = frame_queries(exchange)
    source = re.fullmatch(r"C([1-4])", ask(":WAVeform:SOURce"), re.IGNORECASE)
    if not source or int(source[1]) > channels:
        raise ValueError("Select an analog channel C1–C4 as the waveform source on the oscilloscope.")
    channel = int(source[1])
    width = ask(":WAVeform:WIDTh").upper()
    # 2000X Plus 的 10 位模式不可套用 HD 系列的 WORD 码值换算。
    if plus and (width != "BYTE" or ask(":ACQuire:RESolution").upper() != "8BITS"):
        raise ValueError("SIGLENT_WAVEFORM_FORMAT: SDS2000X Plus requires 8Bits and BYTE.")
    if width not in ("BYTE", "WORD"):
        raise ValueError("Waveform capture supports BYTE and WORD only.")
    order = ask(":WAVeform:BYTeorder").upper() if width == "WORD" else None
    if order not in (None, "MSB", "LSB"):
        raise ValueError("Unsupported waveform byte order.")
    stride = number(":WAVeform:INTerval", integer=True)
    seconds_per_div = number(":TIMebase:SCALe")
    rate = number(":ACQuire:SRATe")
    points = number(":ACQuire:POINts", integer=True)
    bytes_per_point = 1 if width == "BYTE" else 2
    if points * bytes_per_point > MAX_BLOCK_BYTES:
        raise ValueError("Waveform exceeds 16 MiB. Reduce the acquisition depth on the scope and retry.")
    trigger = ask(":TRIGger:STATus")
    scale = number(f":CHANnel{channel}:SCALe")
    offset = number(f":CHANnel{channel}:OFFSet", positive=False)

    raw = exchange(b":WAVeform:DATA?\n", True, binary=True, timeout_ms=remaining_ms(deadline))
    # SDS1204X HD 恢复运行后过早冻结，可能明确返回零点 DAT2。
    # 仅识别本通道的完整空帧，损坏或截断的块仍交给严格解析器报错。
    if re.fullmatch(rb"C" + str(channel).encode() + rb":WF DAT2,#9000000000(?:\r?\n|\n\n)?", raw):
        raise ValueError("SCOPE_FRAME_NOT_READY")
    codes = decode_block(raw, width, order)
    # BYTE 每格 30 码。WORD 按左对齐的 16 位换算，实机核验范围见阶段记录。
    step = scale / (30 if width == "BYTE" else 7680)
    interval = stride / rate
    return display_frame(codes, channel=channel, rate=rate, scale=scale, offset=offset, seconds_per_div=seconds_per_div,
                         trigger=trigger, step=step, zero_volts=offset, interval=interval, deadline=deadline)
