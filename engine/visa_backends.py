"""校验 VISA 资源并以系统 VISA 或 PyVISA-py 建立文本会话。"""

from collections.abc import Mapping
from contextlib import contextmanager, redirect_stdout, suppress
import ctypes
from pathlib import Path
import re
import sys

from tcp_session import valid_ipv4_or_hostname
from visa_probe import (
    BLOCK_CAPACITY, MAX_REPLY, TIMEOUT_MS, VI_ERROR_TMO, VI_SUCCESS_MAX_CNT, VisaError, _result,
    binary_reply, query_scpi, text_reply, usb_resource, visa_session, write_scpi,
)


GPIB_RESOURCE = re.compile(r"GPIB([0-9]*)::([0-9]+)(?:::([0-9]+))?::INSTR", re.ASCII | re.IGNORECASE)
TCPIP_RESOURCE = re.compile(
    r"TCPIP([0-9]*)::([a-z0-9.-]+)(?:::([a-z0-9_.-]+(?:,[a-z0-9_.-]+)*))?::INSTR",
    re.ASCII | re.IGNORECASE,
)
HISLIP_NAME = re.compile(r"(hislip[0-9]+)(?:,([0-9]+))?", re.ASCII | re.IGNORECASE)


def visa_resource(value):
    if not isinstance(value, str):
        return None
    resource = value.strip()
    if len(resource) >= 256:
        return None
    usb = usb_resource(resource)
    if usb:
        board, vendor, product, _, interface = usb[0]
        serial = resource.split("::")[3]
        address = f"USB{board}::0x{vendor:04X}::0x{product:04X}::{serial}::{interface}::INSTR"
        return ("usb", usb[0]), address

    gpib = GPIB_RESOURCE.fullmatch(resource)
    if gpib:
        board, primary = int(gpib[1] or 0), int(gpib[2])
        secondary = int(gpib[3]) if gpib[3] else None
        if board > 0xFFFFFFFF or primary > 30 or (secondary is not None and secondary > 30):
            return None
        device = str(primary) if secondary is None else f"{primary}::{secondary}"
        return ("visa", ("gpib", board, primary, secondary)), f"GPIB{board}::{device}::INSTR"

    tcpip = TCPIP_RESOURCE.fullmatch(resource)
    if not tcpip:
        return None
    board, host, name = int(tcpip[1] or 0), tcpip[2].lower(), tcpip[3] or "inst0"
    host_key = host.removesuffix(".")
    if board > 0xFFFFFFFF or not valid_ipv4_or_hostname(host):
        return None
    if name.lower().startswith("hislip"):
        hislip = HISLIP_NAME.fullmatch(name)
        if not hislip:
            return None
        port = int(hislip[2] or 4880)
        if not 1 <= port <= 65535:
            return None
        name = hislip[1].lower()
        device = name if port == 4880 else f"{name},{port}"
    else:
        port = None
        device = name
    address = f"TCPIP{board}::{host}::{device}::INSTR"
    if len(address) >= 256:
        return None
    return ("visa", ("tcpip", board, host_key, name, port)), address


@contextmanager
def system_visa_session(address):
    with visa_session(address.encode("ascii"), open_failed="visaConnectFailed") as (visa, session):
        def exchange(command, query, **options):
            report = query_scpi(visa, session, command, **options) if query else write_scpi(visa, session, command)
            if report["status"] != "success":
                raise VisaError(report)
            return report["response"]
        yield exchange


def _load_pyvisa():
    from external_libraries import prepare_usb
    try:
        prepare_usb()
    except (OSError, ImportError):
        # USB 库缺失时仍允许 PyVISA-py 使用局域网。
        pass
    from pyvisa import ResourceManager
    from pyvisa_py import PyVisaLibrary

    return ResourceManager(PyVisaLibrary())


def _load_pyvisa_ivi():
    """只通过 Windows 系统目录的 VISA 库访问现有 USBTMC 驱动。"""
    if sys.platform != "win32":
        raise OSError("PyVISA (system library) requires Windows.")
    from pyvisa import ResourceManager
    from pyvisa.ctwrapper import IVIVisaLibrary

    directory = ctypes.create_unicode_buffer(32768)
    size = ctypes.windll.kernel32.GetSystemDirectoryW(directory, len(directory))
    if not 0 < size < len(directory):
        raise OSError("Cannot locate the Windows system directory.")
    dll = Path(directory.value) / f"visa{ctypes.sizeof(ctypes.c_void_p) * 8}.dll"
    return ResourceManager(IVIVisaLibrary(str(dll)))


def _pyvisa_error(name, operation, error, status, *, sent=False):
    if isinstance(error, TimeoutError) or getattr(error, "error_code", None) == VI_ERROR_TMO:
        status = "timeout"
    reason = str(error) or type(error).__name__
    return VisaError(_result(status, sent=sent, detail=f"{name} {operation}: {reason}"))


_pyvisa_users = {}


def _usb_serial_unreadable(address):
    """仅在匹配失败时读取同型号的 USB 描述符，不按型号猜测目标或发送 SCPI。"""
    resource = usb_resource(address)
    if not resource:
        return False
    _, vendor, product, _, _ = resource[0]
    try:
        from pyvisa_py.protocols.usbtmc import find_tmc_devices
        from usb.util import dispose_resources

        found = False
        for device in find_tmc_devices(vendor, product):
            found = True
            try:
                if device.serial_number:
                    # 多台同型号设备中只要有可读序列号，就不能排除档案地址填错。
                    return False
            except (NotImplementedError, ValueError, OSError):
                pass
            finally:
                dispose_resources(device)
        return found
    except Exception:
        # 补充诊断失败时保留最初的打开错误。
        return False


def _check_pyvisa_usb_interface(resource, address):
    """部分 PyVISA-py 版本会固定取首个 USBTMC 接口，属性中的接口号却仍来自地址。"""
    usb = usb_resource(address)
    if not usb:
        return
    # 只核对已打开会话的真实 USB 描述符，不再次枚举。其他版本没有这些内部字段时兼容原路径。
    sessions = getattr(resource.visalib, "sessions", None)
    if not isinstance(sessions, Mapping):
        return
    session = sessions.get(resource.session)
    descriptor = getattr(getattr(session, "interface", None), "usb_intf", None)
    actual = getattr(descriptor, "bInterfaceNumber", None)
    expected = usb[0][-1]
    if isinstance(actual, int) and actual != expected:
        raise ValueError(
            f"USBTMC interface mismatch: requested {expected}, opened {actual}. "
            "Check the USB resource or use the system VISA library."
        )


def pyvisa_py_session(address):
    return _pyvisa_session(address, _load_pyvisa, "PyVISA-py")


def pyvisa_ivi_session(address):
    return _pyvisa_session(address, _load_pyvisa_ivi, "PyVISA (system library)")


@contextmanager
def _pyvisa_session(address, load_manager, name):
    try:
        manager = load_manager()
    except Exception as error:
        raise _pyvisa_error(name, "load backend", error, "visaUnavailable") from error

    # PyVISA 会复用 ResourceManager，仍有会话时须保留管理器。
    _pyvisa_users[manager] = _pyvisa_users.get(manager, 0) + 1
    resource = None
    try:
        try:
            # HiSLIP 协商日志不能混入工作进程的 JSON 输出。
            with redirect_stdout(sys.stderr):
                resource = manager.open_resource(address, open_timeout=TIMEOUT_MS)
            if load_manager is _load_pyvisa and address.startswith("USB"):
                _check_pyvisa_usb_interface(resource, address)
            resource.timeout = TIMEOUT_MS
        except Exception as error:
            # PyVISA-py 的 VXI-11 打开错误也可能是未细分类型的 Exception。
            # USBTMC 匹配失败发生在发送指令之前，保留原始错误并让诊断页提供其他路径。
            missing_usb = (load_manager is _load_pyvisa and address.startswith("USB") and isinstance(error, ValueError)
                           and str(error).strip().rstrip(".").casefold() == "no device found")
            if missing_usb and _usb_serial_unreadable(address):
                raise VisaError(_result("pyUsbSerialUnreadable", detail=(
                    f"PyVISA-py USB serial unreadable: {address}. {error}"
                ))) from error
            status = "pyUsbNotFound" if missing_usb else "visaConnectFailed"
            raise _pyvisa_error(name, f"open {address}", error, status) from error

        def exchange(command, query, *, timeout_ms=TIMEOUT_MS, binary=False):
            try:
                written = resource.write_raw(command)
            except Exception as error:
                raise _pyvisa_error(name, "write", error, "sendFailed") from error
            if written != len(command):
                raise VisaError(_result("sendFailed", detail=f"{name} write: {written}/{len(command)} bytes"))
            if not query:
                return ""
            slow = timeout_ms != TIMEOUT_MS
            try:
                if slow:
                    resource.timeout = timeout_ms
                try:
                    raw, status = resource.visalib.read(resource.session, BLOCK_CAPACITY if binary else MAX_REPLY)
                finally:
                    if slow:
                        resource.timeout = TIMEOUT_MS
            except Exception as error:
                raise _pyvisa_error(name, "read", error, "readFailed", sent=True) from error
            report = binary_reply(raw, status) if binary else text_reply(raw, incomplete=status == VI_SUCCESS_MAX_CNT)
            if report["status"] != "success":
                raise VisaError(report)
            return report["response"]

        yield exchange
    finally:
        if resource is not None:
            with suppress(Exception):
                resource.close()
        _pyvisa_users[manager] -= 1
        if not _pyvisa_users[manager]:
            del _pyvisa_users[manager]
            with suppress(Exception):
                manager.close()
