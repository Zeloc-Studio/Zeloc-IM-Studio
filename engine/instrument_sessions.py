"""管理仪器档案的 VISA、原始 TCP 与串口会话。"""

import base64
from contextlib import ExitStack, contextmanager, suppress
from dataclasses import dataclass
import re
import struct
from typing import Callable

from dmm6500 import MEASUREMENT_TIMEOUT_MS, is_dmm6500, read_legacy_voltage, read_measurement
from ivi_classes import IVI_CLASSES, ChannelDriver, ivi_session
from ivi_dmm import AUTO_DMM6500, IviDmm, valid_logical_name
from serial_session import SerialError, serial_resource, serial_session
from scpi_syntax import has_unresolved_template
from scope_drivers import read_scope_frame, scope_profile
from supply2231a import is_supply2231a, read_supply2231a
from tcp_session import TcpError, tcp_resource, tcp_session
from visa_backends import pyvisa_ivi_session, pyvisa_py_session, system_visa_session, visa_resource
from visa_probe import QUERY, VisaError, _result, probe_usb_visa, query_scpi, usb_resource, visa_session, write_scpi


SCPI_HEADER = re.compile(r"(?:\*[A-Za-z][A-Za-z0-9_]*|:?[A-Za-z][A-Za-z0-9_]*(?::[A-Za-z][A-Za-z0-9_]*)*)\??")
LEGACY_OPERATIONS = {"connectUsb": "connectInstrument", "disconnectUsb": "disconnectInstrument",
                     "readUsbVoltage": "readInstrument", "probeUsbVisa": "probeInstrument"}


class SessionLost(ConnectionError):
    """当前会话已关闭，需要重新连接。"""


@dataclass
class Session:
    owner: str
    identity: str
    exchange: Callable[[bytes, bool], str] | None
    cleanup: ExitStack
    visa_backend: str | None = None
    ivi: IviDmm | ChannelDriver | None = None
    ivi_class: str | None = None
    ivi_name: str | None = None


def _wire_command(mode, wire, raw, query):
    if wire == "text":
        # 仅已显式配置的原始 TCP 和串口可使用非 SCPI 文本。保留协议自带的空格。
        if (mode not in ("tcp", "serial") or type(query) is not bool
                or not isinstance(raw, str) or not re.fullmatch(r"[ -~]{1,1024}", raw)):
            raise ValueError("Expected a single ASCII line over TCP or serial.")
        return raw.encode("ascii") + b"\n"
    if wire == "block":
        if mode == "serial" or query is not True:
            raise ValueError("Expected a non-serial SCPI block query.")
    elif wire is not None:
        raise ValueError("Unknown wire format.")
    return _command(raw, query)


def _block_hex(raw):
    # IEEE 488.2 确定长度块。按字节计数，不能把负载里的 CR、LF 或零字节误删。
    if not isinstance(raw, (bytes, bytearray)) or len(raw) < 3 or raw[0] != 35 or not 49 <= raw[1] <= 57:
        raise ValueError("Expected a definite-length IEEE 488.2 block.")
    start = 2 + raw[1] - 48
    if len(raw) < start or not raw[2:start].isdigit():
        raise ValueError("Invalid IEEE block header.")
    count = int(raw[2:start])
    end = start + count
    if not 1 <= count <= 65536 or len(raw) < end or raw[end:] not in (b"", b"\r", b"\n", b"\r\n"):
        raise ValueError("Invalid IEEE block size or trailer (limit 65536 bytes).")
    return raw[start:end].hex()


def _command(raw, query, identity=False):
    if (not isinstance(raw, str) or len(raw) > 1024 or
            any(not 32 <= ord(char) <= 126 or char == ";" for char in raw)):
        raise ValueError("Expected one printable ASCII SCPI command without semicolons.")
    command = raw.strip(" ")
    if has_unresolved_template(command):
        raise ValueError("Replace the command template placeholders with actual values first.")
    header, _, arguments = command.partition(" ")
    if (type(query) is not bool or not SCPI_HEADER.fullmatch(header) or
            header.endswith("?") != query or (identity and arguments)):
        raise ValueError("SCPI command does not match the selected operation.")
    return command.encode("ascii") + b"\n"


def _generator_wave(session, key, request):
    # USBTMC 用消息结束标志界定二进制数据。串口和裸 TCP 不能套用此格式。
    identity = [field.strip() for field in session.identity.split(",", 2)]
    if (key[0] != "usb" or session.ivi is not None or len(identity) < 2 or
            identity[0].upper() not in {"SIGLENT", "SIGLENT TECHNOLOGIES"} or
            not re.fullmatch(r"SDG10[236]2X *PLUS", identity[1].upper())):
        raise ValueError("GENERATOR_UNSUPPORTED")
    channel, name, data = (request.get(field) for field in ("channel", "name", "data"))
    if type(channel) is not int or channel not in (1, 2):
        raise ValueError("GENERATOR_UNSUPPORTED")
    if not isinstance(name, str) or not re.fullmatch(r"[A-Za-z][A-Za-z0-9_]{0,15}", name) or name.upper() == "EMPTY":
        raise ValueError("GENERATOR_ARB_NAME")
    if not isinstance(data, str) or len(data) > 43692:
        raise ValueError("GENERATOR_ARB_SAMPLES")
    try:
        raw = base64.b64decode(data, validate=True)
    except ValueError as error:
        raise ValueError("GENERATOR_ARB_SAMPLES") from error
    # 与面板的 24~16384 点及 ±32767 码值一致，不能将任意文本作为二进制命令头。
    if (not 48 <= len(raw) <= 32768 or len(raw) % 2 or
            any(value == -32768 for value, in struct.iter_unpack("<h", raw))):
        raise ValueError("GENERATOR_ARB_SAMPLES")
    return channel, name, raw


def _upload_generator_wave(exchange, channel, name, raw):
    # 不能将未知应答解释为空目录。设备端目录可能已被操作员修改，写入前再检查一次。
    reply = exchange(b"STL? USER\n", True).strip()
    if not re.fullmatch(r"(?:STL\s*)?EMPTY,?", reply, re.I):
        listing = re.fullmatch(r"STL\s*WVNM\s*,\s*(.+)", reply, re.I)
        if not listing:
            raise ValueError("GENERATOR_ARB_LIST")
        for token in listing[1].removesuffix(",").split(","):
            entry = token.strip()
            if len(entry) >= 2 and entry.startswith('"') and entry.endswith('"'):
                entry = entry[1:-1]
            if not entry or '"' in entry or ";" in entry:
                raise ValueError("GENERATOR_ARB_LIST")
            if entry.casefold().removesuffix(".bin") == name.casefold():
                raise ValueError("GENERATOR_ARB_EXISTS")
    status = exchange(f"C{channel}:OUTP?\n".encode("ascii"), True)
    if not re.fullmatch(rf"C{channel}:OUTP\s+OFF(?:,[^,]+,[^,]+)*", status.strip(), re.I):
        raise ValueError("GENERATOR_OUTPUT_ACTIVE")
    # §3.8.2、§5.1.5：WAVEDATA 后直接连接小端原始点列，既无块长度头也无尾随换行。
    header = f"C{channel}:WVDT WVNM,{name},WAVEDATA,".encode("ascii")
    exchange(header + raw, False)
    return {"response": ""}


def _identity_command(request):
    query = request.get("identityQuery", "*IDN?")
    return None if query is None else _command(query, True, identity=True)


@contextmanager
def _usb_session(address):
    with visa_session(address) as (visa, session):
        def exchange(command, query, **options):
            report = query_scpi(visa, session, command, **options) if query else write_scpi(visa, session, command)
            if report["status"] != "success":
                raise VisaError(report)
            return report["response"]
        yield exchange


def _target(config):
    if not isinstance(config, dict):
        return None
    mode = config.get("mode")
    if mode == "usb":
        resource = usb_resource(config.get("resource"))
        factory = _usb_session
    elif mode == "visa":
        backend = config.get("backend")
        resource = visa_resource(config.get("resource"))
        if resource is None or backend not in ("system", "pyvisa-py", "pyvisa-ivi"):
            return None
        key, address = resource
        # 来自旧版 AI 或配置的 GPIB 请求与面板复用系统 VISA。
        if address.startswith("GPIB") and backend == "pyvisa-py":
            backend = "system"
        if backend == "pyvisa-ivi":
            if key[0] != "usb":
                return None
            # 保持与系统 VISA 枚举返回的资源写法一致，共用同一个设备锁。
            return key, config["resource"].strip(), pyvisa_ivi_session
        return key, address, system_visa_session if backend == "system" else pyvisa_py_session
    elif mode == "tcp":
        resource = tcp_resource(config.get("host"), config.get("port"))
        factory = tcp_session
    elif mode == "serial":
        resource = serial_resource(config)
        factory = serial_session
    else:
        return None
    if resource:
        key, address = resource
        return (mode, key), address, factory
    return None


class InstrumentSessions:
    def __init__(self):
        self.sessions = {}

    def _close(self, key):
        self.sessions.pop(key).cleanup.close()

    def close(self):
        for key in list(self.sessions):
            with suppress(VisaError, OSError, ValueError):
                self._close(key)

    def dispatch(self, request):
        operation = request.get("operation")
        config = request.get("target")
        legacy = operation in LEGACY_OPERATIONS
        if legacy:
            operation = LEGACY_OPERATIONS[operation]
            config = {"mode": "usb", "resource": request.get("resource")}
        target = _target(config)
        ivi_name = request.get("iviLogicalName")
        ivi_class = request.get("iviClass")
        if ivi_name is not None and ivi_class is None:
            ivi_class = "IviDmm"
        identity_query = None
        serial_remote = request.get("serialRemote", request.get("supplyRemote")) is True
        if (ivi_name is not None or ivi_class is not None) and (
                ivi_class not in IVI_CLASSES or not target or
                not (valid_logical_name(ivi_name) or ivi_class == "IviDmm" and ivi_name == AUTO_DMM6500) or
                not (config["mode"] == "usb" or config["mode"] == "visa" and config.get("backend") == "system")):
            detail = "IVI-C requires a supported class, a valid logical name and a system VISA instrument resource."
            if operation == "probeInstrument":
                return _result("iviConnectFailed", detail=detail)
            raise ValueError(detail)
        if ivi_name is None and operation in {"probeInstrument", "connectInstrument"}:
            try:
                identity_query = _identity_command(request)
            except ValueError as error:
                if operation == "probeInstrument":
                    return _result("sendFailed", detail=str(error))
                raise
        if operation == "probeInstrument":
            return self._probe(target, config, serial_remote, ivi_name, identity_query, ivi_class)
        if target is None:
            raise ValueError("Invalid instrument connection resource.")
        key, address, factory = target
        session = self.sessions.get(key)
        owner = request.get("deviceId")
        if not isinstance(owner, str) or not owner or len(owner) > 128:
            raise ValueError("Invalid instrument profile ID.")
        if session and session.owner != owner:
            raise ValueError("The resource is connected through another instrument profile.")
        backend = config.get("backend") if config["mode"] == "visa" else "system" if config["mode"] == "usb" else None
        if session and session.visa_backend != backend and operation != "disconnectInstrument":
            raise ValueError("Disconnect the active session before changing the VISA backend.")
        if session and (session.ivi_name != ivi_name or session.ivi_class != ivi_class) and operation != "disconnectInstrument":
            raise ValueError("Disconnect the active session before changing the IVI driver.")
        if operation == "connectInstrument":
            if session is None:
                if any(active.owner == owner for active in self.sessions.values()):
                    raise ValueError("Disconnect the old resource before changing the instrument profile.")
                remote = key[0] == "serial" and serial_remote and identity_query is not None
                session = self._connect(key, address, factory, owner, identity_query, legacy, remote, ivi_name, ivi_class)
                session.visa_backend = backend
            return {"identity": session.identity}
        if operation == "disconnectInstrument":
            if session:
                try:
                    self._close(key)
                except (VisaError, OSError, ValueError) as error:
                    raise SessionLost(str(error)) from error
            return None
        if operation not in {"iviControl", "readInstrument", "exchangeInstrument", "readScopeFrame", "uploadGeneratorWave"}:
            raise ValueError("Unknown instrument operation.")
        if session is None:
            raise SessionLost("The instrument is disconnected.")

        if operation == "iviControl":
            if session.ivi is None:
                raise ValueError("An active IVI-C driver session is required.")
            # 驱动拒绝可选功能时保留原会话。真正失联时清理资源，重连也不重放写入。
            from ivi_control import control
            try:
                return control(session.ivi_class, session.ivi, request.get("control"))
            except (OSError, VisaError) as exc:
                if isinstance(exc, VisaError) and not any(code in str(exc).upper() for code in (
                        "0XBFFF000E", "0XBFFF0015", "0XBFFF003E", "0XBFFF00A6", "0XBFFA001D", "0XBFFA0000")):
                    raise
                with suppress(VisaError, OSError, ValueError):
                    self._close(key)
                raise SessionLost(str(exc)) from exc
        if operation == "readScopeFrame":
            profile = scope_profile(session.identity)
            if not profile or config["mode"] not in ("usb", "visa", "tcp") or session.ivi is not None:
                raise ValueError("UNSUPPORTED_SCOPE: Unsupported oscilloscope identity or connection.")
        elif operation == "uploadGeneratorWave":
            wave = _generator_wave(session, key, request)
        elif operation == "exchangeInstrument":
            if session.ivi is not None:
                raise ValueError("The IVI driver session provides instrument capabilities, not raw SCPI exchange.")
            query = request.get("query")
            wire = request.get("wireFormat")
            command = _wire_command(config["mode"], wire, request.get("command"), query)
            timeout = request.get("timeoutMs")
            if timeout is not None and (type(timeout) is not int or not 50 <= timeout <= 10000):
                raise ValueError("Expected a timeout from 50 to 10000 ms.")
        elif session.ivi is None and not (is_dmm6500(session.identity) or not legacy and is_supply2231a(session.identity)):
            raise ValueError("No automatic reading configuration is available for this instrument.")
        try:
            if operation == "readScopeFrame":
                return read_scope_frame(session.exchange, profile)
            if operation == "uploadGeneratorWave":
                return _upload_generator_wave(session.exchange, *wave)
            if operation == "exchangeInstrument":
                options = {"timeout_ms": MEASUREMENT_TIMEOUT_MS} if query and request.get("measurementQuery") is True else {}
                if query and timeout is not None:
                    options["timeout_ms"] = timeout
                if wire == "block":
                    options["binary"] = True
                    return {"response": _block_hex(session.exchange(command, query, **options))}
                return {"response": session.exchange(command, query, **options)}
            if session.ivi is not None:
                return session.ivi.read(request.get("includeRange") is True)
            if legacy:
                return read_legacy_voltage(session.exchange)
            if is_supply2231a(session.identity):
                return read_supply2231a(session.exchange)
            return read_measurement(session.exchange, include_range=request.get("includeRange") is True)
        except (VisaError, OSError, ValueError) as error:
            # 预检失败或完整应答格式不支持时，传输仍可用，允许从终端继续诊断。
            if operation in ("readScopeFrame", "uploadGeneratorWave") and isinstance(error, ValueError):
                raise
            # 仪器通道过多或型号缺少摘要面板的可选属性时，仍可用逐项读写。
            if session.ivi_class and session.ivi_class != "IviDmm" and (
                    isinstance(error, ValueError) or any(code in str(error).upper() for code in (
                    "0XBFFA000C", "0XBFFA000E", "0XBFFA0011", "0XBFFA0012", "0XBFFA0019", "0XBFFA0046"))):
                raise
            with suppress(VisaError, OSError, ValueError):
                self._close(key)
            raise SessionLost(str(error)) from error

    def _probe(self, target, config, serial_remote, ivi_name, identity_query, ivi_class):
        if target is not None and target[0] in self.sessions:
            status = {"usb": "usbConnectFailed", "visa": "visaConnectFailed",
                      "serial": "serialInUse"}.get(config.get("mode"), "connectFailed")
            return {"status": status, "sent": False, "response": "",
                    "detail": "Disconnect the active session before running diagnostics."}
        if ivi_name is not None:
            try:
                with ivi_session(ivi_class, ivi_name, target[0], target[1]) as (_, identity):
                    return {"status": "success", "sent": True, "response": identity}
            except VisaError as error:
                return error.result
        if identity_query == QUERY and isinstance(config, dict) and config.get("mode") == "usb":
            return probe_usb_visa(config.get("resource"))
        if target is None:
            return {"status": "invalidTarget", "sent": False, "response": ""}
        _, address, factory = target
        try:
            with factory(address) as exchange:
                if identity_query is None:
                    return _result("success")
                remote = serial_remote and config.get("mode") == "serial"
                try:
                    if remote:
                        exchange(b"SYST:REM\n", False)
                    response = exchange(identity_query, True)
                finally:
                    if remote:
                        _return_to_local(exchange)
        except (TcpError, SerialError) as error:
            return error.report
        except VisaError as error:
            return error.result
        return {"status": "success", "sent": True, "response": response}

    def _connect(self, key, address, factory, owner, command, legacy, serial_remote, ivi_name, ivi_class):
        with ExitStack() as cleanup:
            if ivi_name is not None:
                driver, identity = cleanup.enter_context(ivi_session(ivi_class, ivi_name, key, address))
                session = Session(owner, identity, None, cleanup.pop_all(), ivi=driver, ivi_name=ivi_name,
                                  ivi_class=ivi_class)
                self.sessions[key] = session
                return session
            exchange = cleanup.enter_context(factory(address))
            if serial_remote:
                # 写入报错可能发生在设备已切换远程模式之后，先登记恢复动作。
                cleanup.callback(_return_to_local, exchange)
                exchange(b"SYST:REM\n", False)
            identity = exchange(command, True) if command is not None else ""
            if legacy and not is_dmm6500(identity):
                raise ValueError("The USB instrument did not identify itself as a DMM6500.")
            session = Session(owner, identity, exchange, cleanup.pop_all())
            self.sessions[key] = session
            return session


def _return_to_local(exchange):
    try:
        exchange(b"SYST:LOC\n", False)
    except OSError:
        # 断线时仍需关闭串口句柄。
        pass
