"""Windows COM 串口的有界文本通讯。"""

from contextlib import contextmanager, suppress
import re
from time import monotonic, sleep

from visa_probe import MAX_REPLY, TIMEOUT_MS


PORT_NAME = re.compile(r"COM([0-9]+)", re.ASCII | re.IGNORECASE)
PARITY = {"none": "N", "odd": "O", "even": "E", "mark": "M", "space": "S"}
FLOW_CONTROL = {"none", "rts-cts", "xon-xoff", "dtr-high", "dtr-dsr"}
TERMINATORS = {"lf": b"\n", "cr": b"\r", "crlf": b"\r\n"}
# 保持一个短读等待，整个应答仍共用一个截止时间。
READ_INTERVAL = 0.05
READ_CHUNK = 512

# 由本次会话的身份应答选择时序，串口线的握手选项并不能说明仪器型号。
# TestController / AgilentHP34401A 的串口设置写后等待 500 ms，查询后留 20 ms。
_METER_34401A = re.compile(
    r"^(HEWLETT-PACKARD|HP|AGILENT(?: TECHNOLOGIES)?|KEYSIGHT TECHNOLOGIES)\s*,\s*(?:MODEL\s+)?34401A\s*(?:,|$)",
    re.IGNORECASE,
)
_METER_WRITE_DELAY = 0.5
_METER_QUERY_DELAY = 0.02
_METER_ID_DELAY = 0.1
_METER_TIMEOUT_MS = 5000


class SerialError(ConnectionError):
    def __init__(self, status, detail, *, sent=False, response=""):
        super().__init__(detail)
        self.report = {"status": status, "detail": detail, "sent": sent, "response": response}


def serial_resource(config):
    port = config.get("port")
    if not isinstance(port, str) or len(port) > 32:
        return None
    match = PORT_NAME.fullmatch(port.strip())
    if not match or not 1 <= int(match[1]) <= 0xFFFFFFFF:
        return None
    baud = config.get("baudRate")
    bits = config.get("dataBits")
    stop = config.get("stopBits")
    parity = config.get("parity")
    flow = config.get("flowControl")
    ending = config.get("terminator")
    if (type(baud) is not int or not 1 <= baud <= 0xFFFFFFFF or type(bits) is not int or not 5 <= bits <= 8 or
            type(stop) not in (int, float) or stop not in (1, 1.5, 2) or
            not isinstance(parity, str) or parity not in PARITY or
            not isinstance(flow, str) or flow not in FLOW_CONTROL or
            not isinstance(ending, str) or ending not in TERMINATORS):
        return None
    name = "COM" + str(int(match[1]))
    settings = {"baudrate": baud, "bytesize": bits, "stopbits": stop, "parity": PARITY[parity],
                "rtscts": flow == "rts-cts", "xonxoff": flow == "xon-xoff"}
    settings["dsrdtr"] = flow == "dtr-dsr"
    return name, (name, settings, TERMINATORS[ending], flow == "dtr-high")


@contextmanager
def serial_session(address):
    try:
        from serial import Serial
    except ImportError as error:
        raise SerialError("serialConnectFailed", "The serial communication component is unavailable.") from error
    name, settings, terminator, dtr_high = address
    try:
        stream = Serial(port=None, timeout=READ_INTERVAL, write_timeout=TIMEOUT_MS / 1000, **settings)
        stream.port = name
        # 34401A 等仪器通过 DSR 判断主机是否能接收。握手模式由驱动控制，勿再次拉低 DTR。
        if not settings["dsrdtr"]:
            stream.dtr = dtr_high
        if not settings["rtscts"]:
            stream.rts = False
        stream.open()
    except (OSError, ValueError) as error:
        # Windows 的 pySerial 将底层异常包装成 SerialException，保留原异常类型名。
        # 打不开端口时尚未发送命令，不能把资源冲突误报为仪器无应答。
        detail = str(error)
        if isinstance(error, PermissionError) or "PermissionError(" in detail or getattr(error, "winerror", None) in (5, 32):
            raise SerialError("serialBusy", f"SERIAL_BUSY: {detail}") from error
        if isinstance(error, FileNotFoundError) or "FileNotFoundError(" in detail or getattr(error, "winerror", None) in (2, 3):
            raise SerialError("serialMissing", f"SERIAL_MISSING: {detail}") from error
        raise SerialError("serialConnectFailed", detail) from error
    try:
        # 查询超时后可能仍有仪器数据待发。禁止在同一串口补发 SYST:LOC 等清理指令。
        pending_reply = False
        meter_34401a = False

        def send(command, query, **options):
            nonlocal pending_reply, meter_34401a
            if pending_reply:
                raise SerialError("incomplete", "Previous serial query did not complete.")
            if meter_34401a and query:
                options.setdefault("timeout_ms", _METER_TIMEOUT_MS)
            try:
                reply = exchange(stream, terminator, command, query, **options)
            except SerialError as error:
                if query and error.report["sent"]:
                    pending_reply = True
                raise
            # 只在完整收到身份行后启用。设置写入没有应答，操作系统写完并不表示仪器已切档。
            # 在同一个串口事务内等待，面板、终端、连续采集、后台连接均不会抢先发下一条命令。
            header = command.strip().upper().lstrip(b":")
            if query and header == b"*IDN?":
                meter_34401a = bool(_METER_34401A.match(reply.strip()))
            if meter_34401a:
                if query:
                    sleep(_METER_ID_DELAY if header == b"*IDN?" else _METER_QUERY_DELAY)
                else:
                    sleep(0.05 if header == b"SYST:LOC" else _METER_WRITE_DELAY)
            elif (dtr_high or settings["dsrdtr"]) and header == b"SYST:REM":
                sleep(0.5)
            return reply

        if dtr_high or settings["dsrdtr"]:
            sleep(0.1)
        yield send
    finally:
        with suppress(OSError):
            stream.close()


def exchange(stream, terminator, command, query, *, timeout_ms=TIMEOUT_MS):
    from serial import SerialTimeoutException

    deadline = monotonic() + timeout_ms / 1000
    wire = command.removesuffix(b"\n") + terminator
    try:
        written = stream.write(wire)
    except SerialTimeoutException as error:
        raise SerialError("timeout", str(error)) from error
    except OSError as error:
        raise SerialError("sendFailed", str(error)) from error
    if written != len(wire):
        raise SerialError("sendFailed", "Serial write ended before all command bytes were sent.")
    if not query:
        return ""

    line = bytearray()
    allow_late_lf = terminator == b"\r"
    while monotonic() < deadline:
        try:
            # 有数据时批量读取，缓冲为空时仍只等待一个字节。
            available = min(stream.in_waiting, READ_CHUNK, MAX_REPLY + max(2, len(terminator)) - len(line))
            fragment = stream.read(max(1, available))
        except OSError as error:
            raise SerialError("readFailed", str(error), sent=True, response=_text(line)) from error
        if not fragment:
            continue
        if allow_late_lf:
            # 有些仪器接受 CR 指令，但用 CRLF 回包。LF 也可能在下一次读取才到达。
            fragment = fragment.removeprefix(b"\n")
            allow_late_lf = False
            if not fragment:
                continue
        previous = len(line)
        line.extend(fragment)
        end = line.find(terminator, max(0, previous - len(terminator) + 1))
        if end >= 0:
            content = line[:end]
            if terminator == b"\n":
                content = content.removesuffix(b"\r")
            extra = line[end + len(terminator):]
            if terminator == b"\r":
                extra = extra.removeprefix(b"\n")
            if (extra or len(content) > MAX_REPLY or
                    not content.strip() or any(not 32 <= byte <= 126 for byte in content)):
                raise SerialError("invalidReply", "Expected one bounded ASCII line.", sent=True, response=_text(content[:MAX_REPLY]))
            return content.decode("ascii")
        if len(line) >= MAX_REPLY + max(2, len(terminator)):
            raise SerialError("invalidReply", "Serial response exceeded the size limit.", sent=True, response=_text(line[:MAX_REPLY]))
    raise SerialError("incomplete" if line else "timeout", "Serial response timed out.", sent=True, response=_text(line))


def _text(data):
    return data.decode("ascii", errors="replace")
