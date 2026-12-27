"""原始 TCP 文本通讯和示波器定长二进制块读取。"""

from contextlib import contextmanager
from ipaddress import ip_address
import re
import socket
from time import monotonic

from visa_probe import MAX_BLOCK_BYTES, MAX_REPLY, TIMEOUT_MS


class TcpError(ConnectionError):
    def __init__(self, status, detail, *, sent=False, response=""):
        super().__init__(detail)
        self.report = {"status": status, "detail": detail, "sent": sent, "response": response}


DNS_LABEL = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", re.ASCII | re.IGNORECASE)
NUMERIC_LABEL = re.compile(r"(?:[0-9]+|0x[0-9a-f]*)", re.ASCII | re.IGNORECASE)


def valid_ipv4_or_hostname(host):
    """原始 TCP 与 VISA 共用规则，避免不同平台将 127.1 等名字解析成其他地址。"""
    name = host.removesuffix(".")
    if not 1 <= len(name) <= 253:
        return False
    labels = name.split(".")
    if all(NUMERIC_LABEL.fullmatch(label) for label in labels):
        try:
            return str(ip_address(name)) == name
        except ValueError:
            return False
    return all(DNS_LABEL.fullmatch(label) for label in labels)


def tcp_resource(host, port):
    if not isinstance(host, str) or not 1 <= len(host) <= 254 or type(port) is not int or not 1 <= port <= 65535:
        return None
    host = host.strip()
    if host.startswith("[") and host.endswith("]"):
        host = host[1:-1]
        if ":" not in host:
            return None
    try:
        if "%" in host:
            return None
        host = str(ip_address(host))
    except ValueError:
        if not valid_ipv4_or_hostname(host):
            return None
        host = host.lower()
    return (host.rstrip("."), port), (host, port)


@contextmanager
def tcp_session(address):
    try:
        stream = socket.create_connection(address, timeout=TIMEOUT_MS / 1000)
        try:
            # 连续的小指令不等待上一个 TCP 段确认后再发送。
            stream.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        except OSError:
            stream.close()
            raise
    except OSError as error:
        status = "timeout" if isinstance(error, TimeoutError) else "connectFailed"
        raise TcpError(status, str(error)) from error
    with stream:
        after_block = False

        def communicate(command, query, **options):
            nonlocal after_block
            data = exchange(stream, command, query, after_block=after_block, **options)
            if query:
                after_block = options.get("binary", False)
            return data

        yield communicate


def _block(stream, deadline, after_block):
    # 只按声明长度读完负载，0x00、LF、CR 均可能是采样值。尾随终止符留到下次查询前剥离。
    def take(count):
        result = bytearray()
        while len(result) < count:
            remaining = deadline - monotonic()
            if remaining <= 0:
                raise TimeoutError("Waveform transfer timed out.")
            stream.settimeout(remaining)
            part = stream.recv(min(count - len(result), 65536))
            if not part:
                raise TcpError("incomplete", "Peer disconnected during waveform transfer.", sent=True)
            result.extend(part)
        return result

    try:
        first = take(1)
        if after_block and first in (b"\n", b"\r"):
            first = take(1)
            if first == b"\n":
                first = take(1)
        if first != b"#":
            # 完整的单行错误仍有明确的消息边界，可保留会话供后续诊断。
            if 32 <= first[0] <= 126:
                for _ in range(MAX_REPLY):
                    value = take(1)[0]
                    if value == 10:
                        raise ValueError("Expected a waveform block, received a text response.")
                    if value != 13 and not 32 <= value <= 126:
                        break
            raise TcpError("invalidReply", "Expected an IEEE 488.2 waveform block.", sent=True)
        digits = take(1)
        if not b"1" <= digits <= b"9":
            raise TcpError("invalidReply", "Expected a definite-length waveform block.", sent=True)
        length = take(int(digits))
        if not length.isdigit() or not 0 < int(length) <= MAX_BLOCK_BYTES:
            raise TcpError("invalidReply", "Invalid waveform length or waveform exceeds 16 MiB.", sent=True)
        return b"#" + digits + length + take(int(length))
    except TcpError:
        raise
    except OSError as error:
        status = "timeout" if isinstance(error, TimeoutError) else "readFailed"
        raise TcpError(status, str(error), sent=True) from error


def exchange(stream, command, query, *, timeout_ms=TIMEOUT_MS, binary=False, after_block=False):
    deadline = monotonic() + timeout_ms / 1000
    try:
        stream.settimeout(TIMEOUT_MS / 1000)
        stream.sendall(command)
    except OSError as error:
        status = "timeout" if isinstance(error, TimeoutError) else "sendFailed"
        raise TcpError(status, str(error)) from error
    if not query:
        return ""

    if binary:
        return _block(stream, deadline, after_block)

    line = bytearray()
    skip = 2 if after_block else 0
    while len(line) <= MAX_REPLY + 1:
        remaining = deadline - monotonic()
        try:
            if remaining <= 0:
                raise TimeoutError("TCP response timed out.")
            stream.settimeout(remaining)
            received = stream.recv(min(512, MAX_REPLY + 2 - len(line)))
        except OSError as error:
            # 已收到部分字节却缺少终止符时，与串口诊断统一报告应答不完整。
            status = ("incomplete" if line else "timeout") if isinstance(error, TimeoutError) else "readFailed"
            raise TcpError(status, str(error), sent=True, response=line.decode("ascii", errors="replace")) from error
        if not received:
            status = "incomplete" if line else "disconnected"
            raise TcpError(status, "TCP peer disconnected.", sent=True, response=line.decode("ascii", errors="replace"))
        # 部分设备发送双 LF，部分只发送 LF 或不附终止符。按字节处理分段到达的尾巴。
        while skip and received and received[0] in (10, 13):
            received = received[1:]
            skip -= 1
        if not received:
            continue
        skip = 0
        line.extend(received)
        if b"\n" in received:
            content, _, extra = line.partition(b"\n")
            content = content.removesuffix(b"\r")
            if extra or len(content) > MAX_REPLY or not content.strip() or any(not 32 <= byte <= 126 for byte in content):
                raise TcpError("invalidReply", "Expected one bounded ASCII line.", sent=True,
                               response=content.decode("ascii", errors="replace"))
            return content.decode("ascii")
    raise TcpError("invalidReply", "TCP response exceeded the size limit.", sent=True,
                   response=line[:MAX_REPLY].decode("ascii", errors="replace"))
