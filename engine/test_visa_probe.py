import unittest
from unittest.mock import Mock, patch

from visa_probe import TIMEOUT_MS, VI_ATTR_TMO_VALUE, VI_ERROR_TMO, probe_usb_visa, query_scpi


ADDRESS = "USB0::0x05E6::0x6500::TEST01::INSTR"


class UsbVisaProbeTests(unittest.TestCase):
    def test_slow_query_restores_transport_timeout_even_after_read_failure(self):
        visa = Mock()
        visa.viSetAttribute.return_value = 0

        def send(session, data, length, written):
            written._obj.value = length
            return 0

        visa.viWrite.side_effect = send
        visa.viRead.return_value = VI_ERROR_TMO
        self.assertEqual(query_scpi(visa, 2, b":READ?\n", timeout_ms=7000)["status"], "timeout")
        self.assertEqual(
            [(call[0], call.args[:3]) for call in visa.mock_calls if call[0] != "viRead"],
            [("viWrite", (2, b":READ?\n", len(b":READ?\n"))),
             ("viSetAttribute", (2, VI_ATTR_TMO_VALUE, 7000)),
             ("viSetAttribute", (2, VI_ATTR_TMO_VALUE, TIMEOUT_MS))],
        )

    def test_only_dedicated_usbtmc_resources_reach_visa(self):
        with patch("visa_probe._load_visa") as load:
            for resource in (None, "USBn::0x05E6::0x6500::TEST01::INSTR",
                             ADDRESS.replace("INSTR", "RAW"), ADDRESS.replace("TEST01", "*"),
                             "visa://localhost/" + ADDRESS, ADDRESS.replace("TEST01", "A\x00B")):
                with self.subTest(resource=resource):
                    self.assertEqual(probe_usb_visa(resource)["status"], "invalidTarget")
            load.assert_not_called()

    def test_identity_query_and_timeout_both_release_handles(self):
        def set_count(pointer, value):
            pointer._obj.value = value

        def open_manager(manager):
            set_count(manager, 1)
            return 0

        def open_session(manager, resource, access, timeout, session):
            self.assertEqual(resource, ADDRESS.encode("ascii"))
            self.assertEqual(access, 0)
            self.assertEqual(timeout, 2000)
            set_count(session, 2)
            return 0

        def send(session, data, length, written):
            self.assertEqual(data, b"*IDN?\n")
            set_count(written, length)
            return 0

        def receive(session, buffer, capacity, read):
            response = b"KEITHLEY INSTRUMENTS,MODEL DMM6500,TEST01,1.7.18a\r\n"
            buffer.value = response
            set_count(read, len(response))
            return 0

        for outcome, read in (("success", receive), ("timeout", lambda *_: VI_ERROR_TMO)):
            with self.subTest(outcome=outcome):
                visa = Mock()
                visa.viOpenDefaultRM.side_effect = open_manager
                visa.viOpen.side_effect = open_session
                visa.viSetAttribute.return_value = 0
                visa.viWrite.side_effect = send
                visa.viRead.side_effect = read
                with patch("visa_probe.sys.platform", "win32"), patch("visa_probe._load_visa", return_value=visa):
                    report = probe_usb_visa(ADDRESS)
                self.assertEqual(report["status"], outcome)
                self.assertTrue(report["sent"])
                self.assertEqual([call.args[0].value for call in visa.viClose.call_args_list], [2, 1])
                if outcome == "success":
                    self.assertTrue(report["response"].endswith("1.7.18a"))


if __name__ == "__main__":
    unittest.main()
