"""为 DMM6500 创建仅当前仪器工作进程可见的 IVI 配置。"""

from contextlib import ExitStack, contextmanager, suppress
import ctypes
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from uuid import uuid4
from xml.etree import ElementTree

from visa_backends import visa_resource
from visa_probe import VisaError, _result


# IVI Foundation IviConfigServer.h：IVI-3.5 C API 的属性编号。
MASTER_LOCATION = 3
PROCESS_DEFAULT_LOCATION = 5
HARDWARE_ASSET_IO_DESCRIPTOR = 3
DRIVER_SESSION_SIMULATE = 9
MAX_CONFIGURATION_SIZE = 4_194_304
HANDLE = ctypes.c_void_p
HANDLE_POINTER = ctypes.POINTER(HANDLE)
INT32 = ctypes.c_int32
BOOLEAN = ctypes.c_uint16
STRING = ctypes.c_char_p


def _error(detail, status="iviConnectFailed"):
    return VisaError(_result(status, detail=detail))


def _dmm6500_resource(expected_key, address):
    if isinstance(address, bytes):
        address = address.decode("ascii", errors="replace")
    resource = visa_resource(address)
    if (resource is None or resource[0] != expected_key or expected_key[0] != "usb" or
            expected_key[1][1:3] != (0x05E6, 0x6500)):
        raise _error("Automatic IVI configuration requires the VISA USB address of a Keithley DMM6500.")
    return resource[1].encode("ascii")


def _configuration_library():
    if sys.platform != "win32" or ctypes.sizeof(HANDLE) != 8:
        raise _error("Automatic IVI configuration requires Windows x64.", "iviUnavailable")
    import winreg

    try:
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\IVI", 0, winreg.KEY_READ | winreg.KEY_WOW64_64KEY) as key:
            root, _ = winreg.QueryValueEx(key, "IviStandardRootDir")
        library = Path(os.path.expandvars(root)) / "Bin" / "IviConfigServerCAPI_64.dll"
        if not library.is_absolute() or not library.is_file():
            raise OSError("IVI configuration server was not found in its registered Windows directory.")
        return ctypes.WinDLL(str(library), winmode=0x00001100)
    except (OSError, TypeError) as error:
        raise _error("Install the x64 IVI Shared Components before configuring the DMM6500.", "iviUnavailable") from error


class _Config:
    def __init__(self, library, handles):
        self.library = library
        self.handles = handles
        self.store = self.get_handle("Initialize", dispose="Close")

    def call(self, operation, types, *values):
        try:
            fn = getattr(self.library, "IviConfig_" + operation)
        except AttributeError as error:
            raise _error(f"The IVI configuration server does not export IviConfig_{operation}.", "iviUnavailable") from error
        fn.restype = INT32
        fn.argtypes = types
        status = fn(*values)
        if status < 0:
            raise _error(f"IviConfig_{operation}: 0x{status & 0xFFFFFFFF:08X}")

    def cleanup(self, operation, handle):
        with suppress(VisaError):
            self.call(operation, [HANDLE], handle)

    def get_handle(self, operation, types=(), *values, dispose="DisposeHandle"):
        handle = HANDLE()
        self.call(operation, [*types, HANDLE_POINTER], *values, ctypes.byref(handle))
        self.handles.callback(self.cleanup, dispose, handle)
        return handle

    def location(self, property_id):
        value = ctypes.create_string_buffer(32_768)
        self.call("GetConfigStorePropertyViString", [HANDLE, INT32, INT32, STRING],
                  self.store, property_id, len(value), value)
        return value.value

    def set_location(self, property_id, value):
        self.call("SetConfigStorePropertyViString", [HANDLE, INT32, STRING], self.store, property_id, value)

    def collection(self, name):
        return self.get_handle(f"GetConfigStore{name}Collection", [HANDLE], self.store)

    def create(self, name, item):
        return self.get_handle("Create" + name, [HANDLE, STRING], self.collection(name), item)

    def add_binding(self, name, resource, module_name):
        module = self.get_handle("GetSoftwareModuleItemByName", [HANDLE, STRING],
                                 self.collection("SoftwareModule"), module_name)
        asset = self.create("HardwareAsset", name)
        self.call("SetHardwareAssetPropertyViString", [HANDLE, INT32, STRING],
                  asset, HARDWARE_ASSET_IO_DESCRIPTOR, resource)
        session = self.create("DriverSession", name)
        self.call("SetSessionHardwareAssetReference", [HANDLE, HANDLE], session, asset)
        self.call("SetSessionSoftwareModuleReference", [HANDLE, HANDLE], session, module)
        self.call("SetDriverSessionPropertyViBoolean", [HANDLE, INT32, BOOLEAN], session, DRIVER_SESSION_SIMULATE, 0)
        logical = self.create("LogicalName", name)
        self.call("SetLogicalNameSessionReference", [HANDLE, HANDLE], logical, session)


def _select_module(root):
    api_ids = {
        api.get("id") for api in root.findall("./{*}PublishedAPIs/{*}IviPublishedAPI")
        if api.get("id") and api.findtext("./{*}Name", "").strip().upper() == "IVIDMM"
        and api.findtext("./{*}Type", "").strip().upper() == "IVI-C"
    }
    matches = []
    for module in root.findall("./{*}SoftwareModules/{*}IviSoftwareModule"):
        models = {model.strip().upper() for model in module.findtext("./{*}SupportedInstrumentModels", "").split(",")}
        refs = {item.get("idref") for item in module.findall("./{*}PublishedAPIs/{*}IviPublishedAPI")}
        name = module.findtext("./{*}Name", "").strip()
        if name and "DMM6500" in models and module.findtext("./{*}ModulePath64", "").strip() and refs & api_ids:
            matches.append(name)
    if not matches:
        raise _error("Install a registered x64 Keithley DMM6500 IVI-C driver that publishes the IviDmm API.", "iviUnavailable")
    if len(matches) != 1:
        raise _error("Multiple DMM6500 x64 IVI-C drivers are registered; use an existing IVI logical name to choose one.")
    return matches[0]


def _master_snapshot(master):
    try:
        path = Path(master.decode("mbcs"))
        if not path.is_absolute():
            raise ValueError("Master store path is not absolute.")
        with path.open("rb") as source:
            content = source.read(MAX_CONFIGURATION_SIZE + 1)
        if len(content) > MAX_CONFIGURATION_SIZE:
            raise ValueError("Configuration exceeds 4 MiB.")
        return content, ElementTree.fromstring(content)
    except (OSError, ValueError, ElementTree.ParseError) as error:
        raise _error(f"Cannot read the IVI master configuration store: {error}") from error


@contextmanager
def auto_ivi_config(expected_resource_key, resource_address):
    """生成私有别名，并在 IVI 会话存活期间启用该进程的配置。"""
    resource = _dmm6500_resource(expected_resource_key, resource_address)
    with TemporaryDirectory(prefix="zeloc-ivi-") as directory, ExitStack() as handles:
        config = _Config(_configuration_library(), handles)
        content, root = _master_snapshot(config.location(MASTER_LOCATION))
        module = _select_module(root)
        source = Path(directory) / "master.xml"
        source.write_bytes(content)
        try:
            config.call("Deserialize", [HANDLE, STRING], config.store, str(source).encode("mbcs"))
            name = "ZelocDmm6500_" + uuid4().hex
            config.add_binding(name.encode("ascii"), resource, module.encode("mbcs"))
            path = Path(directory) / "configuration.xml"
            private_location = str(path).encode("mbcs")
            config.call("Serialize", [HANDLE, STRING], config.store, private_location)
        except UnicodeError as error:
            raise _error("The IVI configuration server cannot represent the Windows path or driver name.") from error

        prior_location = config.location(PROCESS_DEFAULT_LOCATION)
        config.set_location(PROCESS_DEFAULT_LOCATION, private_location)
        try:
            yield name, path
        finally:
            config.set_location(PROCESS_DEFAULT_LOCATION, prior_location)
