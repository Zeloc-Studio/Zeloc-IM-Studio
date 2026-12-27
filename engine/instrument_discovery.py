"""枚举当前主机的通讯资源，不向仪器发送命令。"""

import base64
from contextlib import redirect_stdout, suppress
import ctypes
import json
import os
import re
from pathlib import Path
import subprocess
import sys
import time

from ivi_auto_config import _configuration_library, _select_module
from ivi_inventory import inventory as ivi_inventory
from ivi_dmm import _configured_resource, _load_driver, _read_configuration_store, valid_logical_name
from lan_discovery import discover_lan_resources
from visa_backends import _load_pyvisa, _load_pyvisa_ivi, visa_resource
from visa_probe import VisaError, _load_visa, usb_resource


# 仅查询 Windows 已枚举的接口和驱动，避免把本机地址当作仪器地址。
WINDOWS_INVENTORY = r"""
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$lan = @(Get-CimInstance Win32_NetworkAdapterConfiguration -Filter 'IPEnabled=True' |
  ForEach-Object {
    $name = $_.Description
    $_.IPAddress | Where-Object { $_ -match '^\d+\.\d+\.\d+\.\d+$' -and $_ -notmatch '^127\.' } |
      ForEach-Object { @{ name = $name; address = $_ } }
  })
$usb = @(Get-CimInstance Win32_PnPEntity -Filter "PNPDeviceID LIKE 'USB%'" |
  Where-Object { $_.Present -ne $false -and $_.ConfigManagerErrorCode -ne 45 } |
  ForEach-Object {
    $id = $_.PNPDeviceID
    $compatible = @($_.CompatibleID | Where-Object { $_ })
    $service = $_.Service
    # 未装驱动的接口可能没有名称或 WMI 兼容 ID。仅读取该实例自身的登记，不沿用复合父设备的驱动。
    if (!$compatible.Count -and $id -match '^USB\\VID_[0-9A-F]{4}&PID_[0-9A-F]{4}(&MI_[0-9A-F]{2})?\\[^\\]+$') {
      $registration = Get-ItemProperty -LiteralPath ('HKLM:\SYSTEM\CurrentControlSet\Enum\' + $id)
      $compatible = @($registration.CompatibleIDs | Where-Object { $_ })
      if (!$service) { $service = $registration.Service }
    }
    $tmc = @($compatible -match '^USB\\Class_FE&SubClass_03(&Prot_0[01])?$')
    if (!$tmc.Count -and $service -ne 'Usbtmc' -and $_.Name -notmatch 'USBTMC|USB Test and Measurement') { return }
    $parent = $null
    if ($id -match '&MI_[0-9A-F]{2}\\' -and (Get-Command Get-PnpDeviceProperty -ErrorAction SilentlyContinue)) {
      $parent = (Get-PnpDeviceProperty -InstanceId $id -KeyName 'DEVPKEY_Device_Parent' -ErrorAction SilentlyContinue).Data
    }
    @{ name = $_.Name; instance = $id; parent = $parent; problem = $_.ConfigManagerErrorCode;
       compatible = $compatible; service = $service }
  })
$visa = @(Get-ItemProperty -Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
  'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*' |
  ForEach-Object {
    if ($_.DisplayName -match '^(NI-VISA|Keysight IO Libraries Suite|R&S VISA|TekVISA|Anritsu VISA)(?:\s|$)') {
      $Matches[1]
    }
  } | Sort-Object -Unique)
@{ lan = $lan; usb = $usb; visa = $visa } | ConvertTo-Json -Compress -Depth 4
"""


def _windows_inventory():
    if sys.platform != "win32":
        return {}
    executable = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32" / "WindowsPowerShell" / "v1.0" / "powershell.exe"
    encoded = base64.b64encode(WINDOWS_INVENTORY.encode("utf-16-le")).decode("ascii")
    try:
        result = subprocess.run(
            [executable, "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
            capture_output=True, encoding="utf-8-sig", check=True, timeout=8,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
        inventory = json.loads(result.stdout)
    except (OSError, ValueError, subprocess.SubprocessError):
        return {}
    if not isinstance(inventory, dict):
        return {}

    # 某项 WMI 字段缺失时，只丢掉该项，保留其他设备和后端。
    def entries(key):
        value = inventory.get(key)
        return value if isinstance(value, list) else []

    return {
        "lan": [
            item for item in entries("lan")
            if isinstance(item, dict) and isinstance(item.get("name"), str)
            and isinstance(item.get("address"), str) and item["address"]
        ],
        "usb": [
            item for item in entries("usb") if isinstance(item, dict) and
            (isinstance(item.get("name"), str) and item["name"] or isinstance(item.get("instance"), str) and item["instance"])
        ],
        "visa": [item for item in entries("visa") if isinstance(item, str) and item],
    }


def _serial_ports():
    try:
        from serial.tools.list_ports import comports

        return [
            {"port": item.device, "name": item.description if item.description not in (None, "n/a") else item.device}
            for item in sorted(comports())
        ]
    except (ImportError, OSError):
        return []


VI_ERROR_RSRC_NFOUND = ctypes.c_int32(0xBFFF0011).value
VI_ATTR_RSRC_MANF_NAME = 0xBFFF0174


def _visa_implementation(visa, manager):
    """没有匹配的卸载项时，直接向已打开的 VISA 资源管理器请求库厂商名，仅用于展示。"""
    name = ctypes.create_string_buffer(1024)
    visa.viGetAttribute.argtypes = [ctypes.c_uint32, ctypes.c_uint32, ctypes.c_void_p]
    visa.viGetAttribute.restype = ctypes.c_int32
    status = visa.viGetAttribute(manager, VI_ATTR_RSRC_MANF_NAME, name)
    if isinstance(status, int) and status >= 0:
        return name.value.decode("utf-8", errors="replace").strip()
    return None


# Windows 的复合设备子接口实例号通常是端口路径，序列号须从同一 VID/PID 的父设备取。
_PNP_ID = re.compile(r"USB\\VID_([A-F0-9]{4})&PID_([A-F0-9]{4})(?:&MI_([A-F0-9]{2}))?\\([^\\]+)", re.I | re.ASCII)


_USB_TMC_ID = re.compile(r"USB\\Class_FE&SubClass_03(?:&Prot_([0-9A-F]{2}))?", re.I | re.ASCII)


def _usb_device(device):
    """代码 28 只说明未装驱动。接口类别需要独立证据，不能由设备型号、VID 或父设备推断。"""
    name = device.get("name")
    service = device.get("service")
    name = name.strip() if isinstance(name, str) else ""
    service = service.strip() if isinstance(service, str) else ""
    compatible = device.get("compatible", [])
    if isinstance(compatible, str):
        compatible = [compatible]
    if not isinstance(compatible, list):
        compatible = []
    ids = [s.strip() for s in compatible if isinstance(s, str) and s.strip()]
    tmc = [match for s in ids if (match := _USB_TMC_ID.fullmatch(s))]
    protocols = {match[1] for match in tmc if match[1]}
    # 在有明确兼容 ID 时以它为准。仅旧枚举结果或没有兼容 ID 时使用服务和名称。
    if ids and (not tmc or protocols - {"00", "01"}):
        return None
    if not ids and "compatible" in device and service.lower() != "usbtmc" and not re.search(
            "USBTMC|USB Test and Measurement", name, re.I):
        return None
    item = {"name": name or "USBTMC"}
    if protocols == {"01"}:
        item["usbProtocol"] = "USB488"
    elif protocols == {"00"}:
        item["usbProtocol"] = "USBTMC"
    problem = device.get("problem")
    if type(problem) is int and problem > 0:
        item["problem"] = problem
    if service and service.isprintable() and len(service) <= 128 and problem != 28:
        item["driverService"] = service
    return item


def _usb_inventory(devices, addresses):
    """只关联本次由 VISA 报告的地址。实例路径、接口名或同型号都不能单独生成地址。"""
    live = {usb_resource(address)[0]: address for address in _valid_usb_resources(addresses)}
    unmatched = []
    matched = {}
    for device in devices:
        item = _usb_device(device)
        if item is None:
            continue
        instance = device.get("instance")
        match = _PNP_ID.fullmatch(instance) if isinstance(instance, str) else None
        if match:
            vid, pid = int(match[1], 16), int(match[2], 16)
            interface = int(match[3], 16) if match[3] else None
            serial = match[4] if interface is None else ""
            if interface is not None and isinstance(device.get("parent"), str):
                parent = _PNP_ID.fullmatch(device["parent"])
                if parent and not parent[3] and (int(parent[1], 16), int(parent[2], 16)) == (vid, pid):
                    serial = parent[4]
            item["hardware"] = f"{vid:04X}:{pid:04X}"
            if interface is not None:
                item["hardware"] += f" / MI_{interface:02X}"
            # Windows 生成的端口路径含 &，不可作为序列号，也不依据唯一 VID/PID 猜测。
            serial = serial.casefold() if re.fullmatch(r"[a-zA-Z0-9_.-]+", serial) else ""
            same_model = [key for key in live if key[1:3] == (vid, pid)]
            matches = [key for key in same_model if key[3] == serial and (interface is None or key[4] == interface)]
            if len(matches) == 1:
                # 热插拔时 VISA 仍可能暂存地址。保留 Windows 问题码，不能让地址掩盖未装驱动。
                if not item.get("problem"):
                    item.pop("hardware", None)
                if matches[0] not in matched or item.get("problem"):
                    matched[matches[0]] = item
                continue
            if matches or not serial and same_model:
                item["uncertain"] = True
        elif live:
            item["uncertain"] = True
        unmatched.append(item)
    return [*({**matched.get(key, {"name": address}), "resource": address} for key, address in live.items()),
            *unmatched]


def _system_usb_resources(visa, manager, status):
    handle = ctypes.c_uint32
    find_list, count = handle(), handle()
    address = ctypes.create_string_buffer(256)
    visa.viFindRsrc.argtypes = [handle, ctypes.c_char_p, ctypes.POINTER(handle), ctypes.POINTER(handle), ctypes.c_char_p]
    visa.viFindRsrc.restype = ctypes.c_int32
    visa.viFindNext.argtypes = [handle, ctypes.c_char_p]
    visa.viFindNext.restype = ctypes.c_int32
    code = visa.viFindRsrc(manager, b"USB?*::INSTR", ctypes.byref(find_list), ctypes.byref(count), address)
    # 只有“无匹配资源”表示本次未发现设备。驱动错误时仍允许用户手填地址连接。
    if code == VI_ERROR_RSRC_NFOUND:
        return []
    if code < 0:
        raise OSError(code, "viFindRsrc")
    try:
        resources = [address.value.decode("ascii", errors="replace")] if count.value else []
        for _ in range(min(count.value, 256) - 1):
            if visa.viFindNext(find_list, address) < 0:
                # 热插拔过程中后续枚举可能中断，仍保留已得到的地址。
                status["usbEnumerationFailed"] = True
                break
            resources.append(address.value.decode("ascii", errors="replace"))
        return _valid_usb_resources(resources, status)
    finally:
        visa.viClose(find_list)


def _valid_usb_resources(addresses, status=None, *, pyusb=False):
    resources = {}
    for address in addresses:
        resource = usb_resource(address)
        # pyvisa-py 使用字符串格式化序列号，底层 PyUSB 返回 None 时可能生成 ::None::。
        if resource and not (pyusb and resource[0][3] == "none"):
            resources.setdefault(resource[0], address.strip())
        elif status is not None and isinstance(address, str) and address.upper().startswith("USB") and address.upper().endswith("::INSTR"):
            status["usbAddressRejected"] = True
    return sorted(resources.values(), key=str.casefold)


def _system_visa(inventory):
    status = {"available": False, "resources": [], "implementations": inventory.get("visa", [])}
    if sys.platform != "win32":
        return status
    # 安装器检查文件，应用另检查资源管理器，避免将安装不完整误报为未安装。
    root = Path(os.environ.get("SystemRoot", ""))
    status["libraryFound"] = root.is_absolute() and (root / "System32" / "visa64.dll").is_file()
    try:
        visa = _load_visa()
        manager = ctypes.c_uint32()
        if visa.viOpenDefaultRM(ctypes.byref(manager)) < 0:
            return status
        try:
            status["available"] = True
            if not status["implementations"]:
                with suppress(AttributeError, OSError):
                    manufacturer = _visa_implementation(visa, manager)
                    if manufacturer:
                        status["implementations"] = [manufacturer]
            try:
                status["resources"] = _system_usb_resources(visa, manager, status)
                # 即插即用事件可能比 VISA 注册更早到达。仅在首轮为空时短暂重试一次。
                if not status["resources"] and inventory.get("usb") and not status.get("usbAddressRejected"):
                    time.sleep(0.3)
                    status["resources"] = _system_usb_resources(visa, manager, status)
            except (AttributeError, OSError):
                status["usbEnumerationFailed"] = True
        finally:
            visa.viClose(manager)
    except (AttributeError, OSError):
        pass
    return status


def _pyvisa():
    status = {"available": False, "resources": []}
    try:
        manager = _load_pyvisa()
    except Exception:
        # 可选后端可能缺少本机依赖或初始化失败。
        return status
    status["available"] = True
    try:
        # 完整 list_resources 会进行网络广播，仅列举本机 USBTMC。
        from pyvisa_py.usb import USBInstrSession

        status["resources"] = _valid_usb_resources(USBInstrSession.list_resources(), status, pyusb=True)
    except Exception:
        # PyVISA-py 的 LAN 能力独立于可选的 USB 驱动。
        status["usbEnumerationFailed"] = True
    finally:
        with suppress(Exception):
            manager.close()
    return status


def _pyvisa_ivi_usb():
    status = {"available": False, "resources": []}
    try:
        manager = _load_pyvisa_ivi()
    except Exception:
        return status
    status["available"] = True
    try:
        # 仅枚举 USB，既不探测网络，也不打开仪器会话。
        status["resources"] = _valid_usb_resources(manager.list_resources("USB?*::INSTR"), status)
    except Exception:
        status["usbEnumerationFailed"] = True
    finally:
        with suppress(Exception):
            manager.close()
    return status


def _ivi_status():
    result = {"available": False, "logicalNames": [], "logicalResources": {}, "autoDmm6500": False}
    if sys.platform != "win32":
        return result
    try:
        root = _read_configuration_store()
    except (OSError, TypeError, VisaError):
        result.update(ivi_inventory())
        return result
    result.update(ivi_inventory(root))
    for node in root.findall("./{*}LogicalNames/{*}IviLogicalName"):
        name = (node.findtext("./{*}Name") or "").strip()
        # 按同一逻辑名的第一份登记配置处理，避免重复解析整个存储文件。
        if valid_logical_name(name) and name not in result["logicalResources"]:
            resource = _configured_resource(root, name)
            if resource:
                result["logicalResources"][name] = resource[1]
    result["logicalNames"] = sorted(result["logicalResources"], key=str.casefold)
    try:
        _load_driver()
        result["available"] = True
        _configuration_library()
        _select_module(root)
        result["autoDmm6500"] = True
    except (OSError, KeyError, VisaError):
        pass
    return result


def discover_instrument_resources(include_lan=False):
    inventory = _windows_inventory()
    system = _system_visa(inventory)
    pyvisa = _pyvisa()
    pyvisa_ivi = _pyvisa_ivi_usb() if system["available"] else {"available": False, "resources": []}
    ivi = _ivi_status()
    # 不主动探测 LAN 或 GPIB。已登记的 IVI 地址可作为额外候选。
    registered = set(system["resources"])
    registered.update(address for address in ivi["logicalResources"].values() if visa_resource(address))
    # IVI 登记的地址可以离线保存，不能用来断言系统 VISA 本次发现了这台设备。
    system["usbResources"] = system["resources"]
    system["resources"] = sorted(registered, key=str.casefold)
    usb = _usb_inventory(inventory.get("usb", []), [*system["usbResources"], *pyvisa["resources"], *pyvisa_ivi["resources"]])
    lan_addresses = {address for address in registered if address.startswith("TCPIP")}
    if include_lan:
        lan_addresses.update(discover_lan_resources())
    return {
        "serial": _serial_ports(),
        "lan": inventory.get("lan", []),
        "lanResources": sorted(lan_addresses, key=str.casefold),
        "usb": usb,
        "visa": {"system": system, "pyvisa-py": pyvisa, "pyvisa-ivi": pyvisa_ivi},
        "ivi": ivi,
    }


def discover(include_lan=False):
    with redirect_stdout(sys.stderr):
        return discover_instrument_resources(include_lan)
