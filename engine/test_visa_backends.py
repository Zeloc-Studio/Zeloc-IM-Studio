import unittest
from unittest.mock import Mock, PropertyMock, patch
from types import SimpleNamespace

from instrument_sessions import InstrumentSessions, SessionLost
from tcp_session import tcp_resource
from visa_backends import pyvisa_py_session, visa_resource
from visa_probe import MAX_REPLY, TIMEOUT_MS, VI_ERROR_TMO, VI_SUCCESS_MAX_CNT, VisaError


class MockVisaError(Exception):
    error_code = VI_ERROR_TMO


class VisaBackendTests(unittest.TestCase):
    def setUp(self):
        self.instruments = InstrumentSessions()
        self.addCleanup(self.instruments.close)
        self.manager = Mock()
        self.device = self.manager.open_resource.return_value
        self.device.write_raw.side_effect = len
        self.device.visalib.read.return_value = b"MAKER,MODEL,SERIAL,1.0\r\n", 0
        self.loader = self.enterContext(patch("visa_backends._load_pyvisa", return_value=self.manager))

    def dispatch(self, operation, *, resource="TCPIP::meter.test::INSTR", backend="pyvisa-py", owner="first", **fields):
        return self.instruments.dispatch({
            "operation": operation, "deviceId": owner,
            "target": {"mode": "visa", "resource": resource, "backend": backend},
            **fields,
        })

    def test_tcp_and_visa_reject_ambiguous_ipv4_before_connect(self):
        for host in ("127.1", "0x7f000001", "0177.0.0.1", "192.0.2.300", "lab..test"):
            with self.subTest(host=host):
                self.assertIsNone(tcp_resource(host, 5500))
                self.assertIsNone(visa_resource(f"TCPIP2::{host}::inst1::INSTR"))
        for host in ("192.0.2.12", "Scope-2.Test.", "controller.42"):
            self.assertIsNotNone(tcp_resource(host, 5500))
            self.assertIsNotNone(visa_resource(f"TCPIP2::{host}::inst1::INSTR"))
        self.assertEqual(tcp_resource("[2001:db8::1]", 5025)[0], ("2001:db8::1", 5025))

    def test_structured_resources_only_and_address_aliases(self):
        self.assertEqual(visa_resource("gpib01::05::0::instr")[1], "GPIB1::5::0::INSTR")
        self.assertEqual(visa_resource(" TCPIP::Meter.Example.::inst0::instr ")[0],
                         visa_resource("TCPIP0::meter.example::INSTR")[0])
        self.assertEqual(visa_resource("TCPIP::meter.example::HiSLIP0,04880::instr"),
                         visa_resource("TCPIP0::meter.example::hislip0::INSTR"))
        self.assertNotEqual(visa_resource("TCPIP::meter.example::gpib0,1::INSTR")[0],
                            visa_resource("TCPIP::meter.example::GPIB0,1::INSTR")[0])
        self.assertEqual(visa_resource("usb::1510::25856::TEST01::instr")[1], "USB0::0x05E6::0x6500::TEST01::0::INSTR")
        for value in ("ASRL1::INSTR", "GPIB0::31::INSTR", "GPIB0::5::31::INSTR", "GPIB0::INTFC",
                      "TCPIP0::1.2.3.4::5025::SOCKET", "TCPIP0::a..b::INSTR", "TCPIP0::user@host::INSTR",
                      "TCPIP0::a-b::hislip0,65536::INSTR", "TCPIP0::a-b::hislip0,0::INSTR",
                      "TCPIP0::a-b::hislipABC::INSTR", "USB0::0x05E6::0x6500::TEST01::RAW",
                      "GPIB4294967296::5::INSTR", "TCPIP4294967296::meter.example::INSTR"):
            with self.subTest(value=value):
                self.assertEqual(self.dispatch("probeInstrument", resource=value)["status"], "invalidTarget")
        self.assertEqual(self.dispatch("probeInstrument", backend={"name": "any"})["status"], "invalidTarget")
        self.loader.assert_not_called()

    def test_gpib_always_uses_system_visa(self):
        from contextlib import nullcontext
        for backend in ("system", "pyvisa-py"):
            exchange = Mock(return_value="MAKER,MODEL,SERIAL,1.0")
            with patch("instrument_sessions.system_visa_session", return_value=nullcontext(exchange)) as system:
                result = self.dispatch("connectInstrument", resource="gpib01::05::0::instr", backend=backend)
                self.assertEqual(result["identity"], "MAKER,MODEL,SERIAL,1.0")
                system.assert_called_once_with("GPIB1::5::0::INSTR")
                self.assertEqual(exchange.call_args.args[0], b"*IDN?\n")
                self.dispatch("disconnectInstrument", resource="gpib01::05::0::instr", backend=backend)
        self.loader.assert_not_called()

    def test_connect_query_write_and_disconnect_use_one_resource(self):
        self.assertEqual(self.dispatch("connectInstrument"), {"identity": "MAKER,MODEL,SERIAL,1.0"})
        self.device.visalib.read.return_value = b"1.25\n", 0
        self.assertEqual(self.dispatch("exchangeInstrument", command="READ?", query=True), {"response": "1.25"})
        self.assertEqual(self.dispatch("exchangeInstrument", command="VOLT 2", query=False), {"response": ""})
        self.manager.open_resource.assert_called_once_with("TCPIP0::meter.test::inst0::INSTR", open_timeout=TIMEOUT_MS)
        self.assertEqual([call.args[0] for call in self.device.write_raw.call_args_list],
                         [b"*IDN?\n", b"READ?\n", b"VOLT 2\n"])
        self.device.visalib.read.assert_called_with(self.device.session, MAX_REPLY)
        self.dispatch("disconnectInstrument")
        self.device.close.assert_called_once_with()
        self.manager.close.assert_called_once_with()

    def test_pyvisa_usb_missing_firmware_keeps_meter_readings_control_and_ownership(self):
        resource = "USB0::0x05E6::0x6500::TEST01::INSTR"
        identity = "KEITHLEY INSTRUMENTS,MODEL DMM6500,TEST01"
        self.device.visalib.read.side_effect = [(reply.encode() + b"\n", 0) for reply in (identity, "VOLT:DC", "1.25")]
        self.assertEqual(self.dispatch("connectInstrument", resource=resource), {"identity": identity})
        with self.assertRaisesRegex(ValueError, "another instrument profile"):
            self.dispatch("connectInstrument", resource=resource, owner="second")
        self.assertEqual(self.dispatch("readInstrument", resource=resource)["value"], 1.25)
        self.dispatch("exchangeInstrument", resource=resource, command=":SENS:VOLT:DC:NPLC 1", query=False)
        self.assertEqual([call.args[0] for call in self.device.write_raw.call_args_list],
                         [b"*IDN?\n", b":SENS:FUNC?\n", b":READ?\n", b":SENS:VOLT:DC:NPLC 1\n"])

    def test_visa_and_legacy_usb_share_ownership_and_backend_lock(self):
        self.dispatch("connectInstrument", resource="USB0::0x05E6::0x6500::TEST01::INSTR")
        target = {"mode": "usb", "resource": "usb::1510::25856::test01::0::instr"}
        for owner, detail in [("second", "another instrument profile"), ("first", "changing the VISA backend")]:
            with self.subTest(owner=owner), self.assertRaisesRegex(ValueError, detail):
                self.instruments.dispatch({"operation": "connectInstrument", "target": target, "deviceId": owner})
        self.assertEqual(self.instruments.dispatch({"operation": "probeInstrument", "target": target})["status"],
                         "usbConnectFailed")
        self.instruments.dispatch({"operation": "disconnectInstrument", "target": target, "deviceId": "first"})
        self.device.close.assert_called_once_with()

    def test_pyvisa_manager_survives_closing_one_of_two_resources(self):
        first, second = Mock(), Mock()
        self.manager.open_resource.side_effect = [first, second]
        with pyvisa_py_session("TCPIP0::meter8.test::inst0::INSTR"):
            with pyvisa_py_session("TCPIP0::meter9.test::inst0::INSTR"):
                self.manager.close.assert_not_called()
                first.close.assert_not_called()
            second.close.assert_called_once_with()
            self.manager.close.assert_not_called()
        first.close.assert_called_once_with()
        self.manager.close.assert_called_once_with()

    def test_read_errors_close_connected_session_and_keep_probe_details(self):
        self.dispatch("connectInstrument")
        self.device.visalib.read.side_effect = MockVisaError("requested read elapsed")
        with self.assertRaisesRegex(SessionLost, "requested read elapsed"):
            self.dispatch("exchangeInstrument", command="READ?", query=True)
        self.device.close.assert_called_once_with()
        report = self.dispatch("probeInstrument")
        self.assertEqual(report["status"], "timeout")
        self.assertTrue(report["sent"])
        self.assertIn("PyVISA-py read", report["detail"])

    def test_measurement_timeout_applies_to_read_only_and_is_restored_on_failure(self):
        self.dispatch("connectInstrument")
        timeouts = []

        def write(command):
            timeouts.append(("write", self.device.timeout))
            return len(command)

        def read(*_):
            timeouts.append(("read", self.device.timeout))
            raise MockVisaError("measurement timeout")

        self.device.write_raw.side_effect = write
        self.device.visalib.read.side_effect = read
        with self.assertRaisesRegex(SessionLost, "measurement timeout"):
            self.dispatch("exchangeInstrument", command="READ?", query=True, measurementQuery=True)
        self.assertEqual(timeouts, [("write", TIMEOUT_MS), ("read", 7000)])
        self.assertEqual(self.device.timeout, TIMEOUT_MS)

    def test_truncated_reply_and_short_write_are_reported(self):
        self.device.visalib.read.return_value = b"partial", VI_SUCCESS_MAX_CNT
        report = self.dispatch("probeInstrument")
        self.assertEqual((report["status"], report["sent"], report["response"]), ("incomplete", True, "partial"))
        self.device.write_raw.side_effect = None
        self.device.write_raw.return_value = 1
        report = self.dispatch("probeInstrument")
        self.assertEqual((report["status"], report["sent"]), ("sendFailed", False))

    def test_open_failure_and_dependency_failure_are_distinct(self):
        self.manager.open_resource.side_effect = OSError("no controller")
        report = self.dispatch("probeInstrument")
        self.assertEqual(report["status"], "visaConnectFailed")
        self.assertIn("no controller", report["detail"])
        self.manager.close.assert_called_once_with()
        self.loader.side_effect = ImportError("no PyVISA-py")
        report = self.dispatch("probeInstrument")
        self.assertEqual(report["status"], "visaUnavailable")
        self.assertIn("no PyVISA-py", report["detail"])

    def test_system_backend_uses_the_windows_visa_driver(self):
        with patch("visa_backends.visa_session") as transport, patch("visa_backends.query_scpi") as query:
            transport.return_value.__enter__.return_value = ("driver", "handle")
            query.return_value = {"status": "success", "response": "MAKER,MODEL,SERIAL,1.0"}
            report = self.dispatch("probeInstrument", backend="system", resource="TCPIP::127.0.0.1::INSTR")
        self.assertEqual(report["response"], "MAKER,MODEL,SERIAL,1.0")
        transport.assert_called_once_with(b"TCPIP0::127.0.0.1::inst0::INSTR", open_failed="visaConnectFailed")
        query.assert_called_once_with("driver", "handle", b"*IDN?\n")
        self.loader.assert_not_called()

    def test_pyvisa_py_verifies_real_interface_before_sending_anything(self):
        self.device.session = 17
        descriptor = SimpleNamespace(bInterfaceNumber=0)
        self.device.visalib.sessions = {17: SimpleNamespace(interface=SimpleNamespace(usb_intf=descriptor))}
        resource = "USB0::0x1234::0x5678::UNIT-2::3::INSTR"
        report = self.dispatch("probeInstrument", resource=resource)
        self.assertEqual(report["status"], "visaConnectFailed")
        self.assertIn("requested 3, opened 0", report["detail"])
        self.assertFalse(report["sent"])
        self.device.write_raw.assert_not_called()
        self.device.close.assert_called_once()
        self.manager.close.assert_called_once()
        descriptor.bInterfaceNumber = 3
        self.assertEqual(self.dispatch("probeInstrument", resource=resource)["status"], "success")
        self.device.write_raw.assert_called_once_with(b"*IDN?\n")

    def test_pyvisa_ivi_uses_system_library_for_usb_only(self):
        resource = "USB0::0x05E6::0x6500::04710001::INSTR"
        with patch("visa_backends._load_pyvisa_ivi", return_value=self.manager):
            report = self.dispatch("probeInstrument", resource=resource, backend="pyvisa-ivi")
            self.assertEqual(report["response"], "MAKER,MODEL,SERIAL,1.0")
            self.assertEqual(self.dispatch("probeInstrument", backend="pyvisa-ivi")["status"], "invalidTarget")
        self.manager.open_resource.assert_called_once_with(resource, open_timeout=TIMEOUT_MS)
        self.device.write_raw.assert_called_once_with(b"*IDN?\n")
        self.device.close.assert_called_once()
        self.manager.close.assert_called_once()
        self.loader.assert_not_called()

    def test_pyvisa_backends_close_independently_and_never_retry_a_query(self):
        with patch("visa_backends._load_pyvisa_ivi") as load_ivi:
            manager = load_ivi.return_value
            device = manager.open_resource.return_value
            device.write_raw.side_effect = len
            device.visalib.read.side_effect = MockVisaError("read timeout")
            with pyvisa_py_session("TCPIP0::meter2.test::inst0::INSTR"):
                report = self.dispatch("probeInstrument", resource="USB0::2391::4660::TEST::INSTR", backend="pyvisa-ivi")
                self.assertEqual((report["status"], report["sent"]), ("timeout", True))
                self.assertIn("PyVISA (system library)", report["detail"])
                device.write_raw.assert_called_once_with(b"*IDN?\n")
                self.manager.close.assert_not_called()
                manager.close.assert_called_once()
        self.manager.close.assert_called_once()

    def test_usb_serial_unreadable_is_distinct_from_missing_or_wrong_device(self):
        resource = "USB0::0x05E6::0x6500::04710001::INSTR"
        self.manager.open_resource.side_effect = ValueError("No device found.")
        device = Mock()
        type(device).serial_number = PropertyMock(side_effect=NotImplementedError("unsupported"))
        find = Mock(return_value=[device])
        dispose = Mock()
        with patch.dict("sys.modules", {
            "pyvisa_py.protocols.usbtmc": SimpleNamespace(find_tmc_devices=find),
            "usb.util": SimpleNamespace(dispose_resources=dispose),
        }):
            report = self.dispatch("probeInstrument", resource=resource)
            self.assertEqual((report["status"], report["sent"]), ("pyUsbSerialUnreadable", False))
            find.assert_called_once_with(0x05E6, 0x6500)
            dispose.assert_called_once_with(device)
            find.return_value = [device, SimpleNamespace(serial_number="DIFFERENT")]
            self.assertEqual(self.dispatch("probeInstrument", resource=resource)["status"], "pyUsbNotFound")
            find.return_value = []
            self.assertEqual(self.dispatch("probeInstrument", resource=resource)["status"], "pyUsbNotFound")
            find.side_effect = OSError("unavailable")
            self.assertEqual(self.dispatch("probeInstrument", resource=resource)["status"], "pyUsbNotFound")
        self.device.write_raw.assert_not_called()

    @patch("visa_backends._usb_serial_unreadable", return_value=False)
    def test_usb_not_found_keeps_serial_and_never_switches_drivers_or_sends(self, serial_check):
        self.manager.open_resource.side_effect = ValueError("No device found.")
        with patch("visa_backends.visa_session") as system:
            for resource, expected in [
                ("USB0::0x05E6::0x6500::04710001::INSTR", "USB0::0x05E6::0x6500::04710001::0::INSTR"),
                ("USB::2391::4660::SN-0001::1::INSTR", "USB0::0x0957::0x1234::SN-0001::1::INSTR"),
            ]:
                report = self.dispatch("probeInstrument", resource=resource)
                self.manager.open_resource.assert_called_with(expected, open_timeout=TIMEOUT_MS)
                self.assertEqual((report["status"], report["sent"]), ("pyUsbNotFound", False))
                self.assertIn("No device found.", report["detail"])
            self.assertEqual(self.dispatch("probeInstrument")["status"], "visaConnectFailed")
            self.manager.open_resource.side_effect = ValueError("Multiple devices found.")
            self.assertEqual(self.dispatch("probeInstrument", resource=resource)["status"], "visaConnectFailed")
            system.assert_not_called()
        self.device.write_raw.assert_not_called()
        self.assertEqual(self.manager.close.call_count, 4)
        self.assertEqual(serial_check.call_count, 2)
