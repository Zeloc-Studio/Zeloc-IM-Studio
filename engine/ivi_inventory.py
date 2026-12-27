"""只读检查 IVI 组件、类库文件和配置库引用，不加载厂商模块或初始化仪器。"""
import os
from pathlib import Path
import re
import sys

from ivi_dmm import _driver_path, _registry_value, valid_logical_name

CLASSES = ("IviScope", "IviDmm", "IviFgen", "IviDCPwr", "IviACPwr", "IviSwtch",
           "IviPwrMeter", "IviSpecAn", "IviRFSigGen", "IviCounter", "IviDownconverter",
           "IviUpconverter", "IviDigitizer")


def class_path(name):
    if name not in CLASSES or sys.platform != "win32":
        return None
    path = _driver_path()
    if not path.is_absolute():
        return None
    if name == "IviDmm":
        return path if path.is_file() else None
    for suffix in ("_64.dll", ".dll", "_ni_64.dll"):
        candidate = path.parent / (name + suffix)
        if candidate.is_file():
            return candidate
    return None


def _installed_packages():
    import winreg
    packages = []
    key = r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall"
    with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, key, 0, winreg.KEY_READ | winreg.KEY_WOW64_64KEY) as parent:
        for i in range(winreg.QueryInfoKey(parent)[0]):
            try:
                with winreg.OpenKey(parent, winreg.EnumKey(parent, i)) as app:
                    title = str(winreg.QueryValueEx(app, "DisplayName")[0])
                    if not re.match(r"^(?:IVI|VISA)(?:\.NET)?\s", title, re.I):
                        continue
                    if not re.search(r"shared component|driver\s*core|class driver", title, re.I):
                        continue
                    try:
                        version = str(winreg.QueryValueEx(app, "DisplayVersion")[0])
                    except OSError:
                        version = ""
                    packages.append({"name": title[:160], "version": version[:60]})
            except OSError:
                continue
    return sorted(packages, key=lambda p: p["name"])[:80]


def registration(root):
    def field(item, key):
        return (item.findtext("./{*}" + key) or "").strip() if item is not None else ""

    def ref(item, key):
        node = item.find("./{*}" + key) if item is not None else None
        return node.get("idref") if node is not None else None

    def items(group, tag):
        return root.findall("./{*}" + group + "/{*}" + tag)

    apis = {api.get("id"): (field(api, "Name"), field(api, "Type"))
            for api in items("PublishedAPIs", "IviPublishedAPI") if api.get("id")}
    modules = {}
    for module in items("SoftwareModules", "IviSoftwareModule"):
        published = [apis[x.get("idref")] for x in module.findall("./{*}PublishedAPIs/{*}IviPublishedAPI")
                     if x.get("idref") in apis]
        names = {name.upper() for name, lang in published if lang.upper() == "IVI-C"}
        if module.get("id"):
            modules[module.get("id")] = {
                "name": field(module, "Name")[:128],
                "classes": [name for name in CLASSES if name.upper() in names],
                "apis": sorted({lang for _, lang in published if lang}),
                "models": field(module, "SupportedInstrumentModels")[:1024],
                "registered64": bool(field(module, "ModulePath64")),
            }
    sessions = {s.get("id"): ref(s, "IviSoftwareModule")
                for s in items("DriverSessions", "IviDriverSession") if s.get("id")}
    bindings = {}
    for logical in items("LogicalNames", "IviLogicalName"):
        name = field(logical, "Name")
        module = modules.get(sessions.get(ref(logical, "IviDriverSession")))
        if valid_logical_name(name) and module:
            bindings.setdefault(name, module["classes"])
    return {"modules": list(modules.values()), "logicalClasses": bindings}


def _shared_files():
    """与安装器的检查一致，保留文件存在和配置库可解析的区别。"""
    root = _registry_value(r"SOFTWARE\IVI", "IviStandardRootDir")
    store = _registry_value(r"SOFTWARE\IVI\CONFIGURATIONSERVER", "MasterStore")
    if not isinstance(root, str) or not isinstance(store, str):
        return False
    folder = Path(os.path.expandvars(root))
    path = Path(os.path.expandvars(store))
    return (folder.is_absolute() and path.is_absolute() and path.is_file()
            and (folder / "Bin" / "IviConfigServerCAPI_64.dll").is_file())


def inventory(root=None):
    result = {"configuration": root is not None, "classes": {}, "components": [], "packages": []}
    if root is not None:
        result.update(registration(root))
    if sys.platform != "win32":
        return result
    try:
        result["sharedFiles"] = _shared_files()
    except (ImportError, OSError, ValueError):
        pass
    try:
        result["packages"] = _installed_packages()
    except (ImportError, OSError):
        pass
    try:
        folder = _driver_path().parent
        if folder.is_absolute():
            result["components"] = [f for f in ("IviConfigServer.dll", "IviConfigServerCAPI_64.dll",
                "IviCShared_64.dll", "IviFloat_64.dll", "IviSessionFactory.dll", "IviDriverTypeLib.dll",
                "IviSharedComponentVersion.dll") if (folder / f).is_file()]
            result["classes"] = {name: path.name for name in CLASSES if (path := class_path(name))}
    except (ImportError, OSError, KeyError):
        pass
    return result
