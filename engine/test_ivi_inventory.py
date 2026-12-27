"""用独立配置库验证绑定，不加载系统驱动。"""
import tempfile
from pathlib import Path
import unittest
from unittest.mock import patch
from xml.etree.ElementTree import fromstring

import ivi_dmm
import ivi_inventory as inventory


class InventoryTests(unittest.TestCase):
    def setUp(self):
        self.root = fromstring("""<Store xmlns="urn:example">
          <PublishedAPIs><IviPublishedAPI id="api"><Name>IVIFGEN</Name>
            <Type>IVI-C</Type></IviPublishedAPI></PublishedAPIs>
          <SoftwareModules><IviSoftwareModule id="drv"><Name>Demo</Name>
            <PublishedAPIs><IviPublishedAPI idref="api"/></PublishedAPIs>
          </IviSoftwareModule></SoftwareModules>
          <DriverSessions><IviDriverSession id="s"><IviSoftwareModule idref="drv"/>
          </IviDriverSession></DriverSessions>
          <LogicalNames><IviLogicalName><Name>Bench</Name><IviDriverSession idref="s"/>
          </IviLogicalName></LogicalNames>
        </Store>""")

    def test_shared_components_need_registration_library_and_store(self):
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp)
            (folder / "Bin").mkdir()
            config = folder / "store.xml"
            library = folder / "Bin" / "IviConfigServerCAPI_64.dll"
            with patch.object(inventory, "_registry_value",
                              side_effect=lambda key, name: str(config if name == "MasterStore" else folder)):
                self.assertFalse(inventory._shared_files())
                library.touch()
                self.assertFalse(inventory._shared_files())
                config.touch()
                self.assertTrue(inventory._shared_files())
            with patch.object(inventory, "_registry_value", return_value=None):
                self.assertFalse(inventory._shared_files())

    def test_class_and_registration(self):
        self.assertEqual(len(set(inventory.CLASSES)), 13)
        with patch.object(inventory.sys, "platform", "other"):
            info = inventory.inventory(self.root)
        self.assertEqual(info["logicalClasses"], {"Bench": ["IviFgen"]})
        self.assertEqual(info["classes"], {})
        self.assertFalse(info["modules"][0]["registered64"])

    def test_non_c_api_is_not_a_c_class(self):
        self.root.find(".//{*}Type").text = "IVI-COM"
        self.assertEqual(inventory.registration(self.root)["logicalClasses"]["Bench"], [])

    def test_dmm_refuses_generator_even_on_matching_resource(self):
        with patch.object(ivi_dmm, "_read_configuration_store", return_value=self.root), \
                patch.object(ivi_dmm, "_configured_resource", return_value=("key", "resource")):
            with self.assertRaises(ivi_dmm.VisaError):
                ivi_dmm._validate_configured_resource("Bench", "key")
