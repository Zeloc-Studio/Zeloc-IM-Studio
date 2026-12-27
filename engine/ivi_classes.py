"""IVI-C 多通道类驱动。连接时不复位或更改输出，用户操作在独立入口执行。"""

from contextlib import contextmanager, suppress
import ctypes
import math
import sys

from ivi_dmm import (
    CLASS_BASE, IDENTITY_ATTRIBUTES, INHERENT_BASE, IO_RESOURCE, SIMULATE,
    _configured_resource, _error, _read_configuration_store, ivi_dmm_session, valid_logical_name,
)
from ivi_inventory import CLASSES, registration
from visa_backends import visa_resource
from visa_probe import VisaError


# 属性编号来自 IVI/Include/ivi.h、IviScope.h、IviDCPwr.h、IviFgen.h。
CHANNEL_COUNT = INHERENT_BASE + 203
MAX_CHANNELS = 64
CHANNEL_FIELDS = {
    "IviScope": (
        ("enabled", "Boolean", 5), ("verticalRange", "Real64", 1),
        ("verticalOffset", "Real64", 2), ("probeAttenuation", "Real64", 4),
    ),
    "IviDCPwr": (
        ("outputEnabled", "Boolean", 6), ("voltageLevel", "Real64", 1),
        ("currentLimit", "Real64", 5), ("ovpEnabled", "Boolean", 2), ("ovpLimit", "Real64", 3),
    ),
    "IviFgen": (("outputEnabled", "Boolean", 3), ("outputImpedance", "Real64", 4)),
}
STANDARD_WAVE = (("frequency", "Real64", 104), ("amplitude", "Real64", 102), ("offset", "Real64", 103))
IVI_CLASSES = CLASSES
# 仅明确不支持、不可读、不可用的属性可缺省。传输和会话错误不可吞掉。
UNAVAILABLE_ATTRIBUTES = {0xBFFA000C, 0xBFFA000E, 0xBFFA0011, 0xBFFA0012, 0xBFFA0019, 0xBFFA0046}
ATTR_TYPES = {"Boolean": ctypes.c_uint16, "Int32": ctypes.c_int32, "Real64": ctypes.c_double}


def _load_class(name):
    if name not in CLASSES or sys.platform != "win32":
        raise _error("iviUnavailable", f"{name} requires a supported Windows IVI-C class driver.")
    try:
        from ivi_inventory import class_path

        path = class_path(name)
        if not path or not path.is_absolute() or not path.is_file():
            raise _error("iviUnavailable", f"Install {name} IVI-C and the instrument-specific driver.")
        library = ctypes.WinDLL(str(path), winmode=0x00001100)
        # 即使进程为 x64，ViSession、ViAttr 仍为 32 位，ViBoolean 为 16 位。
        session, boolean = ctypes.c_uint32, ctypes.c_uint16
        integer, string = ctypes.c_int32, ctypes.c_char_p
        signatures = {
            "InitWithOptions": [string, boolean, boolean, string, ctypes.POINTER(session)],
            "GetAttributeViString": [session, string, ctypes.c_uint32, integer, string],
            "close": [session],
        }
        for suffix, ctype in ATTR_TYPES.items():
            signatures["GetAttributeVi" + suffix] = [session, string, ctypes.c_uint32, ctypes.POINTER(ctype)]
        functions = {}
        for suffix, signature in signatures.items():
            fn = getattr(library, name + "_" + suffix)
            fn.argtypes = signature
            fn.restype = integer
            functions[suffix] = fn
        from ivi_control import bind_controls
        bind_controls(name, library, functions)
        return functions
    except (ImportError, OSError, AttributeError, KeyError) as exc:
        raise _error("iviUnavailable", f"Cannot load {name} IVI-C: {exc}") from exc


class ChannelDriver:
    def __init__(self, name, functions, handle):
        self.name = name
        self.functions = functions
        self.handle = handle

    def _call(self, suffix, *args, optional=False):
        status = self.functions[suffix](self.handle, *args)
        if status < 0:
            code = status & 0xFFFFFFFF
            if optional and code in UNAVAILABLE_ATTRIBUTES:
                return None
            raise _error("iviConnectFailed", f"{self.name}_{suffix}: 0x{code:08X}")
        return status

    def _text(self, suffix, *args):
        buffer = ctypes.create_string_buffer(1024)
        status = self._call(suffix, *args, len(buffer), buffer)
        if status > 0 or not buffer.raw.endswith(b"\0"):
            raise _error("iviConnectFailed", f"{self.name}_{suffix}: incomplete string.")
        return buffer.value.decode("ascii", errors="replace").strip()

    def string(self, attribute):
        return self._text("GetAttributeViString", None, attribute)

    def attribute(self, kind, attribute, channel=None, *, optional=False):
        value = ATTR_TYPES[kind]()
        if self._call("GetAttributeVi" + kind, channel, attribute, ctypes.byref(value), optional=optional) is None:
            return None
        if kind == "Boolean":
            return bool(value.value)
        return value.value if math.isfinite(value.value) else None

    def read(self, include_range=False):
        if self.name not in CHANNEL_FIELDS:
            from ivi_control import overview
            return overview(self.name, self)
        count = self.attribute("Int32", CHANNEL_COUNT)
        if count > MAX_CHANNELS or "GetChannelName" not in self.functions:
            raise ValueError(f"IVI_UNSUPPORTED: {self.name} channel count {count} or GetChannelName")
        if count < 1:
            raise _error("iviConnectFailed", f"{self.name}: invalid or unsupported channel count {count}.")
        fields = CHANNEL_FIELDS[self.name]
        # 仅在明确为标准函数模式时读取标准波形属性，不能将旧设定解释为当前任意波参数。
        standard = self.name == "IviFgen" and self.attribute("Int32", CLASS_BASE + 1, optional=True) == 0
        channels, names = [], set()
        for index in range(1, count + 1):
            name = self._text("GetChannelName", index)
            if not name or not name.isascii() or not name.isprintable() or name.casefold() in names:
                raise _error("iviConnectFailed", f"{self.name}: invalid or duplicate channel name at {index}.")
            names.add(name.casefold())
            channel = name.encode("ascii")
            channel_fields = fields
            if standard:
                waveform = self.attribute("Int32", CLASS_BASE + 101, channel, optional=True)
                # IVIFGEN_VAL_WFM_DC 的频率和幅值不会影响信号。未知波形也不能解释旧属性。
                if waveform is not None:
                    channel_fields += STANDARD_WAVE[-1:] if waveform == 6 else STANDARD_WAVE
            values = {}
            for field, kind, offset in channel_fields:
                value = self.attribute(kind, CLASS_BASE + offset, channel, optional=True)
                if value is not None:
                    values[field] = value
            channels.append({"name": name, "values": values})
        if not any(channel["values"] for channel in channels):
            raise ValueError(f"IVI_UNSUPPORTED: {self.name}: no supported channel attributes.")
        return {"iviClass": self.name, "channels": channels}


@contextmanager
def ivi_session(name, logical_name, expected_key, address):
    if name == "IviDmm":
        with ivi_dmm_session(logical_name, expected_key, address) as session:
            yield session
        return
    if not valid_logical_name(logical_name):
        raise _error("iviConnectFailed", "Enter a valid IVI logical name.")
    functions = _load_class(name)
    root = _read_configuration_store()
    configured = _configured_resource(root, logical_name)
    if configured is None or configured[0] != expected_key:
        raise _error("iviConnectFailed", "The IVI logical name has no matching VISA hardware resource.")
    # 仅在配置库明确声明了可用类别时阻止错配，旧驱动未发布类信息时交给类驱动校验。
    declared = registration(root)["logicalClasses"].get(logical_name)
    if declared and name not in declared:
        raise _error("iviConnectFailed", f"{name}: the logical name declares a different IVI-C class.")
    handle = ctypes.c_uint32()
    # 只请求身份校验。禁用复位、仿真及 IVI 属性缓存，避免反复返回驱动的旧设定。
    status = functions["InitWithOptions"](
        logical_name.encode("ascii"), 1, 0, b"Simulate=false,Cache=false", ctypes.byref(handle))
    if status < 0:
        raise _error("iviConnectFailed", f"{name}_InitWithOptions: 0x{status & 0xFFFFFFFF:08X}")
    driver = ChannelDriver(name, functions, handle)
    try:
        if status == 0x3FFA0065:
            raise _error("iviConnectFailed", f"{name}: instrument ID query is unsupported.")
        if driver.attribute("Boolean", SIMULATE):
            raise _error("iviConnectFailed", f"{name}: simulated driver session rejected.")
        actual = visa_resource(driver.string(IO_RESOURCE))
        if actual is None or actual[0] != expected_key:
            raise _error("iviConnectFailed", f"{name}: the driver opened a different VISA resource.")
        manufacturer, model = (driver.string(attr).replace(",", " ") for attr in IDENTITY_ATTRIBUTES[:2])
        if not manufacturer or not model:
            raise _error("iviConnectFailed", f"{name}: missing instrument manufacturer or model.")
        firmware = ""
        with suppress(VisaError):
            firmware = driver.string(IDENTITY_ATTRIBUTES[2]).replace(",", " ")
        yield driver, ",".join((manufacturer, model, "", firmware))
    finally:
        functions["close"](handle)
