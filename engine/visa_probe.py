"""通过 Windows 系统 VISA 收发仪器文本。"""

import ctypes
import re
import sys
from contextlib import contextmanager


QUERY = b"*IDN?\n"
TIMEOUT_MS = 2000
MAX_REPLY = 4096
MAX_BLOCK_BYTES = 16 * 1024 * 1024
# IEEE 488.2 定长块的长度头和结尾换行不计入采样数据上限。
BLOCK_CAPACITY = MAX_BLOCK_BYTES + 16
VI_ATTR_TMO_VALUE = 0x3FFF001A
VI_ERROR_TMO = ctypes.c_int32(0xBFFF0015).value
VI_SUCCESS_MAX_CNT = 0x3FFF0006
LOAD_LIBRARY_SEARCH_SYSTEM32 = 0x00000800
USB_RESOURCE = re.compile(
    r"USB([0-9]*)::(0x[0-9a-f]{1,4}|[0-9]{1,5})::(0x[0-9a-f]{1,4}|[0-9]{1,5})"
    r"::([a-z0-9_.-]+)(?:::([0-9]{1,5}))?::INSTR", re.ASCII | re.IGNORECASE,
)


def usb_resource(resource):
    if not isinstance(resource, str):
        return None
    resource = resource.strip()
    match = USB_RESOURCE.fullmatch(resource) if len(resource) < 256 else None
    if not match:
        return None
    board, vendor, model, serial, interface = match.groups()
    board = int(board or 0)
    vendor, model = (int(value, 16 if value.lower().startswith("0x") else 10)
                     for value in (vendor, model))
    if board > 0xFFFFFFFF or vendor > 65535 or model > 65535:
        return None
    key = board, vendor, model, serial.casefold(), int(interface or 0)
    return key, resource.encode("ascii")


def _result(status, *, sent=False, response="", detail=None):
    return {"status": status, "sent": sent, "response": response, "detail": detail}


def _failure(operation, code, status, *, sent=False, response=""):
    return _result(
        "timeout" if code == VI_ERROR_TMO else status, sent=sent,
        response=response, detail=f"{operation}: 0x{code & 0xFFFFFFFF:08X}",
    )


def _load_visa():
    bitness = ctypes.sizeof(ctypes.c_void_p) * 8
    visa = ctypes.WinDLL(f"visa{bitness}.dll", winmode=LOAD_LIBRARY_SEARCH_SYSTEM32)
    handle = ctypes.c_uint32
    output = ctypes.POINTER(handle)
    signatures = {
        "viOpenDefaultRM": [output],
        "viOpen": [handle, ctypes.c_char_p, ctypes.c_uint32, ctypes.c_uint32, output],
        "viSetAttribute": [handle, ctypes.c_uint32, ctypes.c_size_t],
        "viWrite": [handle, ctypes.c_char_p, ctypes.c_uint32, output],
        "viRead": [handle, ctypes.POINTER(ctypes.c_char), ctypes.c_uint32, output],
        "viClose": [handle],
    }
    for name, arguments in signatures.items():
        function = getattr(visa, name)
        function.argtypes = arguments
        function.restype = ctypes.c_int32
    return visa


def write_scpi(visa, session, command):
    count = ctypes.c_uint32()
    status = visa.viWrite(session, command, len(command), ctypes.byref(count))
    if status < 0:
        return _failure("viWrite", status, "sendFailed")
    if count.value != len(command):
        return _result("sendFailed", detail=f"viWrite: {count.value}/{len(command)} bytes")
    return _result("success", sent=True)


def query_scpi(visa, session, query, *, timeout_ms=TIMEOUT_MS, binary=False):
    sent = write_scpi(visa, session, query)
    if sent["status"] != "success":
        return sent
    if timeout_ms == TIMEOUT_MS:
        return _read_scpi(visa, session, binary)
    status = visa.viSetAttribute(session, VI_ATTR_TMO_VALUE, timeout_ms)
    if status < 0:
        return _failure("viSetAttribute", status, "readFailed", sent=True)
    try:
        result = _read_scpi(visa, session, binary)
    finally:
        status = visa.viSetAttribute(session, VI_ATTR_TMO_VALUE, TIMEOUT_MS)
    return _failure("viSetAttribute", status, "readFailed", sent=True) if status < 0 else result


def _read_scpi(visa, session, binary=False):
    buffer = ctypes.create_string_buffer(BLOCK_CAPACITY if binary else MAX_REPLY)
    count = ctypes.c_uint32()
    status = visa.viRead(session, buffer, len(buffer), ctypes.byref(count))
    if binary:
        if status < 0:
            return _failure("viRead", status, "readFailed", sent=True)
        return binary_reply(buffer[:count.value], status)
    raw = buffer.raw[:count.value]
    if status < 0:
        response = raw.rstrip(b"\r\n").decode("ascii", errors="replace")
        return _failure("viRead", status, "readFailed", sent=True, response=response)
    return text_reply(raw, incomplete=status == VI_SUCCESS_MAX_CNT)


def binary_reply(raw, status):
    # 尚未读到消息结束时不能再复用会话，否则下一个文本查询会收到残留波形。
    if status < 0:
        return _failure("viRead", status, "readFailed", sent=True)
    if status == VI_SUCCESS_MAX_CNT or len(raw) >= BLOCK_CAPACITY:
        return _result("incomplete", sent=True, detail="Incomplete waveform block or size limit exceeded.")
    return _result("success", sent=True, response=raw)


def text_reply(raw, *, incomplete=False):
    raw = raw.rstrip(b"\r\n")
    response = raw.decode("ascii", errors="replace")
    if incomplete:
        return _result("incomplete", sent=True, response=response)
    if not response.strip() or any(not 0x20 <= byte <= 0x7E for byte in raw):
        return _result("invalidReply", sent=True, response=response)
    return _result("success", sent=True, response=response)


class VisaError(Exception):
    def __init__(self, result):
        super().__init__(result["detail"] or result["status"])
        self.result = result


@contextmanager
def visa_session(address, *, open_failed="usbConnectFailed"):
    if sys.platform != "win32":
        raise VisaError(_result("visaUnavailable", detail="System VISA requires a matching Windows VISA runtime."))
    try:
        visa = _load_visa()
    except (AttributeError, OSError) as error:
        raise VisaError(_result("visaUnavailable", detail=str(error))) from error

    manager = ctypes.c_uint32()
    status = visa.viOpenDefaultRM(ctypes.byref(manager))
    if status < 0:
        raise VisaError(_failure("viOpenDefaultRM", status, "visaUnavailable"))
    try:
        session = ctypes.c_uint32()
        status = visa.viOpen(manager, address, 0, TIMEOUT_MS, ctypes.byref(session))
        if status < 0:
            raise VisaError(_failure("viOpen", status, open_failed))
        try:
            status = visa.viSetAttribute(session, VI_ATTR_TMO_VALUE, TIMEOUT_MS)
            if status < 0:
                raise VisaError(_failure("viSetAttribute", status, open_failed))
            yield visa, session
        finally:
            visa.viClose(session)
    finally:
        visa.viClose(manager)


def probe_usb_visa(resource):
    target = usb_resource(resource)
    if target is None:
        return _result("invalidTarget")
    try:
        with visa_session(target[1]) as (visa, session):
            return query_scpi(visa, session, QUERY)
    except VisaError as error:
        return error.result
