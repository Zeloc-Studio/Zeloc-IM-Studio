import codecs
from copy import deepcopy
import unittest
from pathlib import Path
from unittest.mock import patch
from xml.etree import ElementTree

from ivi_auto_config import auto_ivi_config, _select_module
from visa_backends import visa_resource
from visa_probe import VisaError


def configuration(*, model="DMM6500", api_type="IVI-C", module_path64="KtDmm.dll"):
    return ElementTree.fromstring(f"""<IviConfigurationStore>
      <PublishedAPIs><IviPublishedAPI id="api"><Name>IviDmm</Name><Type>{api_type}</Type></IviPublishedAPI></PublishedAPIs>
      <SoftwareModules><IviSoftwareModule id="module"><Name>KtDmm</Name>
        <ModulePath64>{module_path64}</ModulePath64><SupportedInstrumentModels>{model}</SupportedInstrumentModels>
        <PublishedAPIs><IviPublishedAPI idref="api"/></PublishedAPIs>
      </IviSoftwareModule></SoftwareModules>
    </IviConfigurationStore>""")


class FakeConfig:
    def __init__(self, *_args, **_kwargs):
        self.store = object()
        self.locations = {3: b"C:\\ProgramData\\IVI Foundation\\IVI\\IviConfigurationStore.xml", 5: b""}
        self.calls = []

    def location(self, property_id):
        return self.locations[property_id]

    def call(self, operation, _types, *values):
        self.calls.append(operation)
        if operation == "Deserialize":
            self.content = Path(values[-1].decode("mbcs")).read_bytes()
        elif operation == "Serialize":
            Path(values[-1].decode("mbcs")).write_bytes(self.content)

    def add_binding(self, name, resource, module):
        self.calls.append(("add_binding", name, resource, module))

    def set_location(self, property_id, value):
        self.calls.append(("set_location", property_id, value))
        self.locations[property_id] = value


class IviAutoConfigTests(unittest.TestCase):
    def test_selects_only_an_x64_dmm6500_ivi_c_module(self):
        self.assertEqual(_select_module(configuration()), "KtDmm")

    def test_rejects_wrong_class_or_model(self):
        for values in ({"model": "DMM6500", "api_type": "IVI-COM"},
                       {"model": "DAQ6510", "api_type": "IVI-C"},
                       {"model": "DMM6500", "module_path64": ""}):
            with self.subTest(values=values), self.assertRaisesRegex(VisaError, "registered x64"):
                _select_module(configuration(**values))

    def test_rejects_ambiguous_model_drivers(self):
        root = configuration()
        modules = root.find("SoftwareModules")
        another = deepcopy(modules[0])
        another.find("Name").text = "AnotherDmmDriver"
        modules.append(another)
        with self.assertRaisesRegex(VisaError, "Multiple DMM6500"):
            _select_module(root)

    def test_refuses_a_different_device_before_loading_the_configuration_server(self):
        address = "USB0::0x05E6::0x6500::SN-A::INSTR"
        key, _ = visa_resource(address)
        for mismatched_address in ("USB0::0x05E6::0x6500::SN-B::INSTR", "USB0::0x05E6::0x6510::SN-A::INSTR"):
            with (self.subTest(address=mismatched_address),
                  patch("ivi_auto_config._configuration_library") as library,
                  self.assertRaisesRegex(VisaError, "requires the VISA USB address"),
                  auto_ivi_config(key, mismatched_address)):
                self.fail("Expected an error before entering the context")
            library.assert_not_called()

    def test_builds_private_store_and_restores_process_default(self):
        fake = FakeConfig()
        content = ElementTree.tostring(configuration(), encoding="utf-8")
        try:
            codecs.lookup("mbcs")
        except LookupError:
            self.skipTest("Windows ANSI codec not available")
        with (patch("ivi_auto_config._configuration_library", return_value=object()),
              patch("ivi_auto_config._Config", return_value=fake),
              patch("ivi_auto_config._master_snapshot", return_value=(content, configuration()))):
            with auto_ivi_config(("usb", (0, 0x05E6, 0x6500, "sn", 0)), "USB0::0x05E6::0x6500::SN::INSTR") as result:
                name, path = result
                self.assertTrue(name.startswith("ZelocDmm6500_"))
                self.assertEqual(path.read_bytes(), content)
                self.assertEqual(fake.locations[5], str(path).encode("mbcs"))
            self.assertEqual(fake.locations[5], b"")
            self.assertEqual(fake.calls[-1][0:2], ("set_location", 5))
            self.assertFalse(path.exists())


if __name__ == "__main__":
    unittest.main()
