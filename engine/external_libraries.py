"""外置库自检。只读取版本和路径，不枚举或连接任何仪器。"""
import ctypes
import sys
from pathlib import Path


def prepare_usb():
    if getattr(sys, "frozen", False):
        # PyUSB 会缓存第一次找到的后端。优先加载用户可换的 DLL，避免被 PATH 中同名库覆盖。
        import libusb_package
        if not libusb_package.get_library_path() or libusb_package.get_libusb1_backend() is None:
            raise OSError("Cannot load engine-libs/libusb_package/libusb-1.0.dll")


def library_info():
    result = {"ok": True}
    base = Path(sys.executable).resolve().parent / "engine-libs"
    try:
        import zeroconf
        import zeroconf.asyncio
        path = Path(zeroconf.__file__).resolve()
        if getattr(sys, "frozen", False) and path.parent != base / "zeroconf":
            raise ImportError(str(path))
        result["zeroconf"] = {"version": zeroconf.__version__, "path": str(path)}
    except Exception as error:
        result.update(ok=False, zeroconfError=str(error))
    try:
        import libusb_package
        import usb.backend.libusb1 as usb_backend
        prepare_usb()
        library = usb_backend._lib if getattr(sys, "frozen", False) else ctypes.CDLL(str(libusb_package.get_library_path()))
        path = Path(library._name).resolve()
        if getattr(sys, "frozen", False) and path.parent != base / "libusb_package":
            raise ImportError(str(path))
        library.libusb_get_version.restype = ctypes.POINTER(ctypes.c_uint16)
        version = library.libusb_get_version()
        result["libusb"] = {"version": ".".join(str(version[i]) for i in range(4)), "path": str(path)}
    except Exception as error:
        result.update(ok=False, libusbError=str(error))
    return result
