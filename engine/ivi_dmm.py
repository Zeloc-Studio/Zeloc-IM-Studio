"""调用 Windows 已安装的 IVI-C DMM 类驱动。"""

from contextlib import contextmanager, suppress
import ctypes
import math
import os
from pathlib import Path
import re
import sys
from xml.etree import ElementTree

from ivi_auto_config import auto_ivi_config
from visa_backends import visa_resource
from visa_probe import VisaError, _result


INHERENT_BASE = 1050000
CLASS_BASE = 1250000
SIMULATE = INHERENT_BASE + 5
IO_RESOURCE = INHERENT_BASE + 304
IDENTITY_ATTRIBUTES = (INHERENT_BASE + 511, INHERENT_BASE + 512, INHERENT_BASE + 510)
FUNCTION = CLASS_BASE + 1
RANGE = CLASS_BASE + 2
OVER_RANGE = 0x3FFA2001
AUTO_DMM6500 = "@dmm6500"
FUNCTIONS = {
    1: ("VOLT:DC", "V"), 2: ("VOLT:AC", "V"), 3: ("CURR:DC", "A"), 4: ("CURR:AC", "A"),
    106: ("VOLT:ACDC", "V"), 107: ("CURR:ACDC", "A"),
    5: ("RES", "Ω"), 101: ("FRES", "Ω"), 104: ("FREQ", "Hz"), 105: ("PER", "s"), 108: ("TEMP", "°C"),
}


def valid_logical_name(value):
    return isinstance(value, str) and len(value) <= 128 and re.fullmatch(r"[A-Za-z0-9_.-][A-Za-z0-9_. -]*", value) is not None


def _registry_value(key_name, value):
    import winreg

    flags = winreg.KEY_READ | (winreg.KEY_WOW64_64KEY if ctypes.sizeof(ctypes.c_void_p) == 8 else winreg.KEY_WOW64_32KEY)
    with suppress(OSError), winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, key_name, 0, flags) as key:
        value, _ = winreg.QueryValueEx(key, value)
        return value


def _driver_path():
    root = _registry_value("SOFTWARE\\IVI", "IviStandardRootDir")
    if not root:
        root = Path(os.environ["ProgramFiles"]) / "IVI Foundation" / "IVI"
    driver_bin = Path(os.path.expandvars(str(root))) / "Bin"
    x64_driver = driver_bin / "ividmm_64.dll"
    if ctypes.sizeof(ctypes.c_void_p) == 8 and x64_driver.is_file():
        return x64_driver
    return driver_bin / "IviDmm.dll"


def _error(status, detail):
    return VisaError(_result(status, detail=detail))


def _read_configuration_store(store=None):
    if store is None:
        store = _registry_value("SOFTWARE\\IVI\\CONFIGURATIONSERVER", "MasterStore")
    if not store:
        raise _error("iviUnavailable", "No IVI master configuration store is registered.")
    path = Path(os.path.expandvars(os.fspath(store)))
    try:
        with path.open("rb") as source:
            contents = source.read(4_194_305)
        if len(contents) > 4_194_304:
            raise ValueError("Configuration exceeds 4 MiB.")
        return ElementTree.fromstring(contents)
    except (OSError, ValueError, ElementTree.ParseError) as error:
        raise _error("iviConnectFailed", f"Cannot read the IVI configuration store: {error}") from error


def _configured_resource(root, logical_name):
    def name(node):
        return (node.findtext("./{*}Name") or "").strip()

    def find(path, identifier):
        return next((node for node in root.findall(path) if identifier and node.get("id") == identifier), None)

    alias = next((node for node in root.findall("./{*}LogicalNames/{*}IviLogicalName")
                  if name(node) == logical_name), None)
    reference = alias.find("./{*}IviDriverSession") if alias is not None else None
    session = find("./{*}DriverSessions/{*}IviDriverSession", reference.get("idref")) if reference is not None else None
    hardware = session.find("./{*}IviHardwareAsset") if session is not None else None
    asset = find("./{*}HardwareAssets/{*}IviHardwareAsset", hardware.get("idref")) if hardware is not None else None
    return visa_resource(asset.findtext("./{*}IOResourceDescriptor")) if asset is not None else None


def _validate_configured_resource(logical_name, expected_key, store=None):
    from ivi_inventory import registration
    root = _read_configuration_store(store)
    resource = _configured_resource(root, logical_name)
    declared = registration(root)["logicalClasses"].get(logical_name)
    if declared and "IviDmm" not in declared:
        raise _error("iviConnectFailed", "The configured module does not declare the IviDmm class.")
    if resource is None or resource[0] != expected_key:
        raise _error("iviConnectFailed", "The IVI logical name has no matching VISA hardware resource.")


def _load_driver():
    if sys.platform != "win32":
        raise _error("iviUnavailable", "IVI-C DMM requires a Windows driver.")
    path = _driver_path()
    if not path.is_absolute() or not path.is_file():
        raise _error("iviUnavailable", "Install a matching IVI-C DMM class driver and its instrument-specific driver.")
    try:
        library = ctypes.WinDLL(str(path), winmode=0x00001100)
        handle = ctypes.c_uint32
        boolean = ctypes.c_uint16
        integer = ctypes.c_int32
        string = ctypes.c_char_p
        signatures = {
            "InitWithOptions": [string, boolean, boolean, string, ctypes.POINTER(handle)],
            "GetAttributeViString": [handle, string, ctypes.c_uint32, integer, ctypes.c_char_p],
            "GetAttributeViBoolean": [handle, string, ctypes.c_uint32, ctypes.POINTER(boolean)],
            "GetAttributeViInt32": [handle, string, ctypes.c_uint32, ctypes.POINTER(integer)],
            "GetAttributeViReal64": [handle, string, ctypes.c_uint32, ctypes.POINTER(ctypes.c_double)],
            "Read": [handle, integer, ctypes.POINTER(ctypes.c_double)],
            "close": [handle],
        }
        functions = {}
        for name, arguments in signatures.items():
            function = getattr(library, "IviDmm_" + name)
            function.argtypes = arguments
            function.restype = integer
            functions[name] = function
        from ivi_control import bind_controls
        bind_controls('IviDmm', library, functions)
        return functions
    except (OSError, AttributeError) as error:
        raise _error("iviUnavailable", f"Unable to load the IVI-C DMM class driver: {error}") from error


class IviDmm:
    def __init__(self, functions, handle):
        self.functions = functions
        self.handle = handle

    def call(self, name, *arguments):
        status = self.functions[name](self.handle, *arguments)
        if status < 0:
            raise _error("iviConnectFailed", f"IviDmm_{name}: 0x{status & 0xFFFFFFFF:08X}")
        return status

    def string(self, attribute):
        value = ctypes.create_string_buffer(256)
        self.call("GetAttributeViString", None, attribute, len(value), value)
        return value.value.decode("ascii", errors="replace").strip()

    def attribute(self, suffix, attribute, value):
        self.call("GetAttributeVi" + suffix, None, attribute, ctypes.byref(value))
        return value.value

    def read(self, include_range):
        function, unit = FUNCTIONS.get(self.attribute("Int32", FUNCTION, ctypes.c_int32()), ("", ""))
        if not function:
            return {"function": "", "value": None, "quality": "unavailable"}
        reading = ctypes.c_double(math.nan)
        status = self.call("Read", 5000, ctypes.byref(reading))
        result = {"function": function, "unit": unit, "value": None, "quality": "unavailable"}
        if status == OVER_RANGE:
            result["quality"] = "overload"
        elif math.isfinite(reading.value):
            result.update(value=reading.value, quality="ok")
            if include_range and unit in {"V", "A", "Ω"}:
                with suppress(VisaError):
                    value = self.attribute("Real64", RANGE, ctypes.c_double())
                    if math.isfinite(value) and value > 0:
                        result["range"] = value
        return result


@contextmanager
def ivi_dmm_session(logical_name, expected_key, address=None):
    if logical_name == AUTO_DMM6500:
        with auto_ivi_config(expected_key, address) as (name, store):
            with _configured_ivi_session(name, expected_key, store) as (driver, identity):
                if identity.split(",")[1].strip().upper() not in ("DMM6500", "MODEL DMM6500"):
                    raise _error("iviConnectFailed", "The IVI driver did not identify the instrument as a DMM6500.")
                yield driver, identity
        return
    if not valid_logical_name(logical_name):
        raise _error("iviConnectFailed", "Enter a valid IVI logical name.")
    with _configured_ivi_session(logical_name, expected_key) as session:
        yield session


@contextmanager
def _configured_ivi_session(logical_name, expected_key, store=None):
    functions = _load_driver()
    _validate_configured_resource(logical_name, expected_key, store)
    handle = ctypes.c_uint32()
    status = functions["InitWithOptions"](logical_name.encode("ascii"), 1, 0, b"Simulate=false,Cache=false", ctypes.byref(handle))
    if status < 0:
        raise _error("iviConnectFailed", f"IviDmm_InitWithOptions: 0x{status & 0xFFFFFFFF:08X}")
    driver = IviDmm(functions, handle)
    try:
        if status == 0x3FFA0065:
            raise _error("iviConnectFailed", "IviDmm: instrument ID query is unsupported.")
        if driver.attribute("Boolean", SIMULATE, ctypes.c_uint16()):
            raise _error("iviConnectFailed", "The IVI logical name resolved to a simulated session.")
        resource = visa_resource(driver.string(IO_RESOURCE))
        if resource is None or resource[0] != expected_key:
            raise _error("iviConnectFailed", "The IVI logical name points to a different VISA resource.")
        manufacturer, model = (driver.string(attr).replace(",", " ") for attr in IDENTITY_ATTRIBUTES[:2])
        if not manufacturer or not model:
            raise _error("iviConnectFailed", "The IVI driver did not return a manufacturer and model.")
        # 有些驱动不支持固件属性。只有这一项允许缺失，资源及厂商型号校验仍须通过。
        firmware = ""
        with suppress(VisaError):
            firmware = driver.string(IDENTITY_ATTRIBUTES[2]).replace(",", " ")
        yield driver, ",".join((manufacturer, model, "", firmware))
    finally:
        functions["close"](handle)
