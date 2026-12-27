from contextlib import ExitStack
from pathlib import Path
import tempfile
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch
from xml.etree import ElementTree

import instrument_discovery as discovery
from lan_discovery import HISLIP_SERVICE, VXI11_SERVICE, _instrument_address
from visa_probe import VisaError


class InstrumentDiscoveryTests(unittest.TestCase):
    def test_system_visa_file_and_runtime_are_independent(self):
        with tempfile.TemporaryDirectory() as temp, patch.dict(discovery.os.environ, {"SystemRoot": temp}), \
                patch.object(discovery.sys, "platform", "win32"), \
                patch.object(discovery, "_load_visa", side_effect=OSError()):
            self.assertFalse(discovery._system_visa({})["libraryFound"])
            folder = Path(temp) / "System32"
            folder.mkdir()
            (folder / "visa64.dll").touch()
            status = discovery._system_visa({})
            self.assertTrue(status["libraryFound"])
            self.assertFalse(status["available"])

    def test_windows_inventory_keeps_valid_rows_when_other_fields_are_missing(self):
        result = SimpleNamespace(stdout='{"lan":[{"name":"Lab","address":"192.0.2.10"},null,{"address":"192.0.2.11"}],'
                                       '"usb":[{"name":"Meter"},{"name":null}],"visa":null}')
        with (patch.object(discovery.sys, "platform", "win32"),
              patch.object(discovery.subprocess, "CREATE_NO_WINDOW", 0, create=True),
              patch.object(discovery.subprocess, "run", return_value=result)):
            inventory = discovery._windows_inventory()
            result.stdout = "null"
            self.assertEqual(discovery._windows_inventory(), {})
        self.assertEqual(inventory, {"lan": [{"name": "Lab", "address": "192.0.2.10"}],
                                     "usb": [{"name": "Meter"}], "visa": []})

    def test_windows_usb_visa_merge_preserves_serial_interface_and_board(self):
        meter = {"name": "Meter", "instance": r"USB\VID_05E6&PID_6500\04710001"}
        second = {"name": "Meter B", "instance": r"USB\VID_05E6&PID_6500\4710001"}
        online = "USB0::0x05E6::0x6500::04710001::INSTR"
        alias = "USB::1510::25856::04710001::0::instr"
        self.assertEqual(discovery._usb_inventory([meter, second], [online, alias]), [
            {"name": "Meter", "resource": online}, {"name": "Meter B", "hardware": "05E6:6500"}])
        # 同型号不同板卡、接口不能盲目选择，复合设备父实例与 MI 匹配后才关联。
        chan = alias.replace("::0::", "::1::")
        composite = {"name": "Composite", "instance": r"USB\VID_05E6&PID_6500&MI_01\7&1234&0&0001",
                     "parent": meter["instance"]}
        self.assertEqual(discovery._usb_inventory([composite], [online, chan]), [
            {"name": online, "resource": online}, {"name": "Composite", "resource": chan}])
        for values in ([online, chan], [online, online.replace("USB0", "USB2")]):
            self.assertEqual(discovery._usb_inventory([meter], values)[-1],
                             {"name": "Meter", "hardware": "05E6:6500", "uncertain": True})
        composite["parent"] = r"USB\VID_1234&PID_6500\04710001"
        self.assertTrue(discovery._usb_inventory([composite], [chan])[-1]["uncertain"])

    def test_windows_device_without_visa_is_never_an_address(self):
        meter = {"name": None, "problem": 28, "instance": r"USB\VID_1234&PID_0001\5&56789A&0&1"}
        self.assertEqual(discovery._usb_inventory([meter], []), [
            {"name": "USBTMC", "hardware": "1234:0001", "problem": 28}])
        status = {}
        self.assertEqual(discovery._valid_usb_resources(["USB0::123::456::None::0::INSTR",
                         "USB0::0x0123::0x456::???::INSTR"], status, pyusb=True), [])
        self.assertTrue(status["usbAddressRejected"])

    @unittest.skipUnless(sys.platform == "win32", "Windows PowerShell")
    def test_windows_inventory_uses_usb_interface_compatible_ids_when_name_and_service_are_missing(self):
        # 替换全部系统查询，实际运行 PowerShell 枚举、筛选和 JSON 序列化代码。
        stubs = r"""
function Get-CimInstance($class, $Filter) {
  if ($class -ne 'Win32_PnPEntity') { return }
  [pscustomobject]@{PNPDeviceID='USB\VID_0000&PID_0101\A'; ConfigManagerErrorCode=28; CompatibleID='USB\Class_08&SubClass_06'}
  [pscustomobject]@{PNPDeviceID='USB\VID_F4EC&PID_0101&MI_02\X'; ConfigManagerErrorCode=28; Name=$null}
  [pscustomobject]@{PNPDeviceID='USB\VID_F4EC&PID_0101\B'; Present=$false; CompatibleID='USB\Class_FE&SubClass_03'}
  [pscustomobject]@{PNPDeviceID='USB\VID_F4EC&PID_0101\C'; Service='WinUSB'; CompatibleID='USB\Class_FE&SubClass_03&Prot_00'}
}
function Get-ItemProperty($LiteralPath, $Name, $Path) {
  if ($LiteralPath -like '*MI_02*') {
    [pscustomobject]@{CompatibleIDs=@('USB\Class_FE&SubClass_03&Prot_01', 'USB\Class_FE&SubClass_03')}
  }
}
function Get-PnpDeviceProperty($InstanceId, $KeyName, $ErrorAction) {
  [pscustomobject]@{Data='USB\VID_F4EC&PID_0101\A'}
}
"""
        with patch.object(discovery, "WINDOWS_INVENTORY", stubs + discovery.WINDOWS_INVENTORY):
            inventory = discovery._windows_inventory()
        self.assertEqual(len(inventory["usb"]), 2)
        self.assertEqual(inventory["usb"][0]["parent"], r"USB\VID_F4EC&PID_0101\A")
        self.assertEqual(discovery._usb_inventory(inventory["usb"], []), [
            {"name": "USBTMC", "usbProtocol": "USB488", "problem": 28, "hardware": "F4EC:0101 / MI_02"},
            {"name": "USBTMC", "usbProtocol": "USBTMC", "driverService": "WinUSB", "hardware": "F4EC:0101"}])

    def test_missing_usb_driver_is_identified_on_interface_even_when_visa_has_a_resource(self):
        address = "USB0::0xF4EC::0x0101::0001::2::INSTR"
        device = {"name": None, "service": "Usbtmc", "problem": 28,
                  "instance": r"USB\VID_F4EC&PID_0101&MI_02\6&0001&0&0002",
                  "parent": r"USB\VID_F4EC&PID_0101\0001",
                  "compatible": [r"USB\Class_FE&SubClass_03", r"usb\class_fe&subclass_03&prot_01"]}
        expected = {"name": "USBTMC", "problem": 28, "hardware": "F4EC:0101 / MI_02", "usbProtocol": "USB488"}
        self.assertEqual(discovery._usb_inventory([device], [address]), [dict(expected, resource=address)])
        self.assertEqual(discovery._usb_inventory([device], []), [expected])
        no_parent = {**device, "parent": None}
        self.assertEqual(discovery._usb_inventory([no_parent], [address])[-1], dict(expected, uncertain=True))

    def test_unrelated_usb_interfaces_are_not_missing_usbtmc_drivers(self):
        for compatible in ([r"USB\Class_03&SubClass_01&Prot_01"], [r"USB\Class_FE&SubClass_01"],
                           [r"USB\Class_FE&SubClass_030"], [r"USB\Class_08"], [r"USB\COMPOSITE"],
                           [r"USB\Class_FE&SubClass_03", r"USB\Class_FE&SubClass_03&Prot_FF"]):
            with self.subTest(compatible=compatible):
                device = {"name": "USBTMC parent", "problem": 28, "compatible": compatible}
                self.assertEqual(discovery._usb_inventory([device], []), [])
        self.assertEqual(discovery._usb_inventory([{"name": "Unknown", "problem": 28, "compatible": []}], []), [])

    def test_existing_driver_is_reported_without_assuming_visa_compatibility(self):
        for service in ("WinUSB", "Usbtmc", "VendorTmc"):
            device = {"name": "Scope", "problem": 0, "service": service,
                      "compatible": r"USB\Class_FE&SubClass_03&Prot_00"}
            self.assertEqual(discovery._usb_inventory([device], []), [
                {"name": "Scope", "driverService": service, "usbProtocol": "USBTMC"}])
        self.assertEqual(discovery._usb_inventory([{"name": "Scope", "service": "Usbtmc", "compatible": []}], []),
                         [{"name": "Scope", "driverService": "Usbtmc"}])

    def test_retry_short_pnp_lag_and_keep_partial_results_without_opening_instrument(self):
        address = "USB0::0x05E6::0x6500::04710001::INSTR"
        def find(manager, pattern, handle, count, buffer):
            self.assertEqual(pattern, b"USB?*::INSTR")
            if visa.viFindRsrc.call_count == 1:
                return discovery.VI_ERROR_RSRC_NFOUND
            count._obj.value = 2
            buffer.value = address.encode()
            return 0

        with (patch.object(discovery.sys, "platform", "win32"), patch.object(discovery.time, "sleep") as sleep,
              patch.object(discovery, "_load_visa") as load):
            visa = load.return_value
            visa.viOpenDefaultRM.return_value = 0
            visa.viFindRsrc.side_effect = find
            visa.viFindNext.return_value = -1
            status = discovery._system_visa({"usb": [{"name": "Meter"}], "visa": ["Example"]})
        self.assertTrue(status["usbEnumerationFailed"])
        self.assertEqual(status["resources"], [address])
        self.assertEqual(visa.viFindRsrc.call_count, 2)
        sleep.assert_called_once_with(0.3)
        self.assertEqual(visa.viClose.call_count, 2)
        visa.viOpen.assert_not_called()

    def test_pyvisa_resource_check_uses_only_local_usb_enumeration(self):
        manager = Mock()
        usb = Mock(return_value=[
            "USB0::0x05E6::0x6500::TEST::INSTR", "USB::1510::25856::test::0::INSTR",
            "TCPIP0::instrument.local::inst0::INSTR", "USB0::1510::25856::TEST::RAW",
        ])
        with (patch.object(discovery, "_load_pyvisa", return_value=manager),
              patch.dict("sys.modules", {"pyvisa_py.usb": SimpleNamespace(USBInstrSession=SimpleNamespace(list_resources=usb))})):
            result = discovery._pyvisa()
        self.assertEqual(result, {"available": True, "resources": ["USB0::0x05E6::0x6500::TEST::INSTR"]})
        usb.assert_called_once_with()
        manager.list_resources.assert_not_called()
        manager.open_resource.assert_not_called()
        manager.close.assert_called_once()

    def test_pyvisa_ivi_enumerates_only_usb_and_does_not_open_devices(self):
        manager = Mock()
        address = "USB0::0x05E6::0x6500::04710001::INSTR"
        manager.list_resources.return_value = [address, "GPIB0::5::INSTR"]
        with patch.object(discovery, "_load_pyvisa_ivi", return_value=manager):
            self.assertEqual(discovery._pyvisa_ivi_usb(), {"available": True, "resources": [address]})
        manager.list_resources.assert_called_once_with("USB?*::INSTR")
        manager.open_resource.assert_not_called()
        manager.close.assert_called_once()

    def test_system_visa_shows_provider_without_known_registry_product(self):
        def manufacturer(manager, attribute, buffer):
            self.assertEqual(attribute, discovery.VI_ATTR_RSRC_MANF_NAME)
            buffer.value = b"Fixture Instruments"
            return 0

        with patch.object(discovery.sys, "platform", "win32"), patch.object(discovery, "_load_visa") as load:
            visa = load.return_value
            visa.viOpenDefaultRM.return_value = 0
            visa.viGetAttribute.side_effect = manufacturer
            visa.viFindRsrc.return_value = discovery.VI_ERROR_RSRC_NFOUND
            self.assertEqual(discovery._system_visa({})["implementations"], ["Fixture Instruments"])
            self.assertEqual(discovery._system_visa({"visa": ["Lab VISA"]})["implementations"], ["Lab VISA"])
            visa.viGetAttribute.assert_called_once()
            visa.viOpen.assert_not_called()

    def test_system_visa_distinguishes_empty_list_from_driver_failure(self):
        for code, failed in ((discovery.VI_ERROR_RSRC_NFOUND, False), (-1, True)):
            with self.subTest(code=code), patch.object(discovery.sys, "platform", "win32"), \
                    patch.object(discovery, "_load_visa") as load:
                visa = load.return_value
                visa.viOpenDefaultRM.return_value = 0
                visa.viFindRsrc.return_value = code
                result = discovery._system_visa({})
                self.assertTrue(result["available"])
                self.assertEqual(result["resources"], [])
                self.assertEqual(result.get("usbEnumerationFailed", False), failed)
                visa.viClose.assert_called_once()

    def test_missing_system_visa_preserves_other_resources(self):
        system = {"available": False, "resources": [], "implementations": []}
        pyvisa = {"available": True, "resources": ["USB0::0x05E6::0x6500::TEST::INSTR"]}
        ivi = {"available": False, "logicalNames": ["LabMeter"], "autoDmm6500": False,
               "logicalResources": {"LabMeter": "TCPIP0::meter.local::inst0::INSTR"}}
        inventory = {"lan": [{"name": "Test adapter", "address": "192.0.2.2"}], "usb": [{"name": "Test USB"}]}
        with ExitStack() as stack:
            for name, result in (("_windows_inventory", inventory), ("_serial_ports", [{"port": "COM3", "name": "Test COM"}]),
                                 ("_system_visa", system), ("_pyvisa", pyvisa), ("_ivi_status", ivi)):
                stack.enter_context(patch.object(discovery, name, return_value=result))
            discover_lan = stack.enter_context(patch.object(discovery, "discover_lan_resources"))
            detected = discovery.discover_instrument_resources()
        discover_lan.assert_not_called()
        self.assertEqual(detected["visa"]["system"]["resources"], [ivi["logicalResources"]["LabMeter"]])
        self.assertFalse(detected["visa"]["system"]["available"])
        self.assertEqual(detected["visa"]["pyvisa-py"], pyvisa)
        self.assertEqual(detected["lan"], inventory["lan"])
        self.assertEqual(detected["lanResources"], [ivi["logicalResources"]["LabMeter"]])
        self.assertEqual(detected["serial"], [{"port": "COM3", "name": "Test COM"}])
        self.assertEqual(detected["usb"], [{"name": pyvisa["resources"][0], "resource": pyvisa["resources"][0]},
                                           {"name": "Test USB", "uncertain": True}])

    def test_pyvisa_usb_enumeration_failure_does_not_disable_lan(self):
        manager = Mock()
        usb = Mock(side_effect=OSError("USB backend unavailable"))
        with (patch.object(discovery, "_load_pyvisa", return_value=manager),
              patch.dict("sys.modules", {"pyvisa_py.usb": SimpleNamespace(USBInstrSession=SimpleNamespace(list_resources=usb))})):
            self.assertEqual(discovery._pyvisa(), {"available": True, "resources": [], "usbEnumerationFailed": True})
        manager.close.assert_called_once()

    def test_ivi_registration_is_not_live_usb_discovery(self):
        online = "USB0::0x05E6::0x6500::04710001::INSTR"
        saved = "USB0::0x0957::0x1234::OFFLINE::INSTR"
        with (patch.object(discovery, "_windows_inventory", return_value={}),
              patch.object(discovery, "_serial_ports", return_value=[]),
              patch.object(discovery, "_system_visa", return_value={"available": True, "resources": [online]}),
              patch.object(discovery, "_pyvisa", return_value={"available": True, "resources": []}),
              patch.object(discovery, "_pyvisa_ivi_usb", return_value={"available": True, "resources": [online]}),
              patch.object(discovery, "_ivi_status", return_value={"logicalResources": {"Offline": saved}})):
            result = discovery.discover_instrument_resources()
            system = result["visa"]["system"]
        self.assertEqual(result["usb"], [{"name": online, "resource": online}])
        self.assertEqual(system["usbResources"], [online])
        self.assertIn(saved, system["resources"])

    def test_ivi_keeps_registered_aliases_when_class_driver_is_unavailable(self):
        root = ElementTree.fromstring("""<IviConfigurationStore>
          <LogicalNames>
            <IviLogicalName><Name>LabMeter</Name><IviDriverSession idref="meter"/></IviLogicalName>
            <IviLogicalName><Name>Empty</Name><IviDriverSession idref="missing"/></IviLogicalName>
          </LogicalNames>
          <DriverSessions>
            <IviDriverSession id="meter"><IviHardwareAsset idref="resource"/></IviDriverSession>
          </DriverSessions>
          <HardwareAssets><IviHardwareAsset id="resource">
            <IOResourceDescriptor>TCPIP::meter.local::INSTR</IOResourceDescriptor>
          </IviHardwareAsset></HardwareAssets>
        </IviConfigurationStore>""")
        with (patch.object(discovery.sys, "platform", "win32"),
              patch.object(discovery, "_read_configuration_store", return_value=root),
              patch.object(discovery, "_load_driver", side_effect=VisaError({"detail": "Missing class driver"})),
              patch.object(discovery, "_configuration_library") as config_server):
            result = discovery._ivi_status()
        config_server.assert_not_called()
        self.assertEqual(result["logicalNames"], ["LabMeter"])
        self.assertEqual(result["logicalResources"], {"LabMeter": "TCPIP0::meter.local::inst0::INSTR"})
        self.assertFalse(result["available"])
        self.assertFalse(result["autoDmm6500"])

    def test_advertised_lan_services_preserve_port_and_protocol(self):
        host = "192.0.2.5"
        self.assertEqual(_instrument_address(HISLIP_SERVICE, host, 4888, {b"subaddress": b"hislip2"}),
                         "TCPIP0::192.0.2.5::hislip2,4888::INSTR")
        self.assertEqual(_instrument_address(VXI11_SERVICE, host, 111, {}), "TCPIP0::192.0.2.5::inst0::INSTR")
        self.assertIsNone(_instrument_address("_lxi._tcp.local.", host, 80, {}))
        self.assertIsNone(_instrument_address(VXI11_SERVICE, host, 3010, {}))
        self.assertIsNone(_instrument_address(HISLIP_SERVICE, host, 4888, {b"subaddress": b"inst0"}))
