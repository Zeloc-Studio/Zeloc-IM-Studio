from contextlib import contextmanager
import socketserver
import threading
import unittest
from unittest.mock import Mock, patch

from instrument_sessions import InstrumentSessions, SessionLost, _command, _wire_command, _block_hex
from worker import query
from supply2231a import is_supply2231a, read_supply2231a
from tcp_session import TcpError, exchange as tcp_exchange


class InstrumentFixture(socketserver.StreamRequestHandler):
    def handle(self):
        for wire_command in self.rfile:
            command = wire_command.decode("ascii").rstrip("\n")
            self.server.commands.append(command)
            reply = self.server.replies.get(command)
            if reply is None:
                continue
            if reply == b"__truncated__":
                self.wfile.write(b"partial")
                return
            self.wfile.write(reply[:3])
            self.wfile.write(reply[3:] + b"\r\n")


class InstrumentSessionTests(unittest.TestCase):
    def setUp(self):
        self.sessions = InstrumentSessions()

    def tearDown(self):
        self.sessions.close()

    @contextmanager
    def fixture(self, replies):
        with socketserver.ThreadingTCPServer(("127.0.0.1", 0), InstrumentFixture) as server:
            server.daemon_threads = True
            server.replies = replies
            server.commands = []
            thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01})
            thread.start()
            try:
                target = {"mode": "tcp", "host": "127.0.0.1", "port": server.server_address[1]}
                yield target, server.commands
            finally:
                server.shutdown()
                thread.join()

    def send(self, operation, target, owner="profile", **fields):
        return self.sessions.dispatch({"operation": operation, "target": target, "deviceId": owner, **fields})

    def test_workflow_text_and_block_with_local_fixture(self):
        with self.fixture({"*IDN?": b"Fixture,ADC,1,1", "@01/R": b"3.25", "DATA?": b"#14\x00\r\n\xff"}) as (target, commands):
            self.send("connectInstrument", target)
            def request(command, **params):
                return self.send("exchangeInstrument", target, command=command, **params)["response"]

            for params in [{"query": True}, {"wireFormat": "text", "query": 1},
                           {"wireFormat": "text", "query": True, "timeoutMs": 49},
                           {"wireFormat": "text", "query": True, "timeoutMs": 10001}]:
                with self.assertRaises(ValueError):
                    request("@01/R", **params)
            self.assertEqual(commands, ["*IDN?"])
            self.assertEqual(request("@01/R", wireFormat="text", query=True, timeoutMs=10000), "3.25")
            self.assertEqual(request("DATA?", wireFormat="block", query=True, timeoutMs=1500), "000d0aff")
            self.assertEqual(request("@01/R", wireFormat="text", query=True), "3.25")
            self.assertEqual(commands, ["*IDN?", "@01/R", "DATA?", "@01/R"])

    def test_workflow_wire_validation(self):
        for mode in ("tcp", "serial"):
            self.assertEqual(_wire_command(mode, "text", " @1/; ", False), b" @1/; \n")
            self.assertEqual(_wire_command(mode, "text", "a"*1024, True), b"a"*1024+b"\n")
            for line in ("", "x\r", "y\n", "x\x00", "汉", "x"*1025):
                with self.assertRaises(ValueError):
                    _wire_command(mode, "text", line, True)
        for mode, wire, command, query in [
                ("visa", "text", "READ?", True), ("usb", "text", "A", False),
                ("serial", "block", "READ?", True), ("tcp", "block", "OUTP ON", False),
                ("usb", "block", "READ?;*RST", True), ("usb", "raw", "READ?", True)]:
            with self.assertRaises(ValueError):
                _wire_command(mode, wire, command, query)

    def test_workflow_block_bounds_and_terminator(self):
        for trailer in (b"", b"\r", b"\n", b"\r\n"):
            self.assertEqual(_block_hex(b"#204\x00\xff\r\n" + trailer), "00ff0d0a")
        self.assertEqual(_block_hex(b"#565536" + b"x"*65536), "78"*65536)
        for raw in (None, "", b"#", b"#0", b"#10", b"#21", b"#2a1x", b"#13xy",
                    b"#11a\n\n", b"#11aZ", b"#565537"+b"x"*65537):
            with self.assertRaises(ValueError):
                _block_hex(raw)

    def test_supply_poll_reads_three_channels_and_restores_the_selected_channel(self):
        self.assertTrue(is_supply2231a("Keithley Instruments, Inc.,MODEL 2231A-30-3,123,1.0"))
        self.assertFalse(is_supply2231a("Other,2231A-30-3,123,1.0"))
        selected = 2
        writes = []

        def exchange(command, query):
            nonlocal selected
            if not query:
                self.assertRegex(command, rb"^INST:NSEL [1-3]\n$")
                selected = int(command.split()[1])
                writes.append(selected)
                return ""
            return {
                b"INST:NSEL?\n": str(selected), b"OUTP:STAT?\n": "ON",
                b"MEAS:VOLT?\n": str(selected + 0.012), b"MEAS:CURR?\n": "0.125",
                b"VOLT?\n": str(selected + 0.05), b"CURR?\n": "0.5", b"CHAN:OUTP?\n": "0",
            }[command]

        report = read_supply2231a(exchange)
        self.assertTrue(report["output"])
        self.assertEqual(report["channels"]["CH3"], {
            "voltage": 3.012, "current": 0.125, "setVoltage": 3.05, "currentLimit": 0.5, "output": False,
        })
        self.assertEqual(writes, [1, 3, 2])
        self.assertEqual(selected, 2)

    def test_supply_accepts_long_channel_name_without_interrupting_partial_reply(self):
        writes = []

        def exchange(command, query):
            if not query:
                writes.append(command)
                return ""
            if command == b"INST:NSEL?\n":
                return '"Channel 2"'
            if writes and command == b"MEAS:VOLT?\n":
                raise TimeoutError("partial reply")
            return "0"

        with self.assertRaisesRegex(TimeoutError, "partial reply"):
            read_supply2231a(exchange)
        self.assertEqual(writes, [b"INST:NSEL 1\n"])

    def test_supply_poll_tries_to_restore_channel_without_hiding_first_transport_error(self):
        original = 2
        switches = []

        def exchange(command, query):
            if query:
                return {b"INST:NSEL?\n": str(original), b"OUTP:STAT?\n": "OFF"}.get(command, "1")
            switches.append(int(command.split()[1]))
            raise OSError("select failed" if len(switches) == 1 else "restore failed")

        with self.assertRaisesRegex(OSError, "select failed"):
            read_supply2231a(exchange)
        self.assertEqual(switches, [1, original])

    def test_different_tcp_identities_reuse_connect_exchange_and_disconnect(self):
        with (self.fixture({"*IDN?": b"Example,DMM100,0001,1.0", "MEAS:VOLT?": b"12.75"}) as (first, first_log),
              self.fixture({"MODEL?": b"Fixture,SG200,0002,2.0", "C1:BSWV?": b"C1:BSWV FRQ,1E3"}) as (second, second_log)):
            self.assertEqual(self.send("connectInstrument", first), {"identity": "Example,DMM100,0001,1.0"})
            self.assertEqual(self.send("connectInstrument", second, "other", identityQuery="MODEL?"),
                             {"identity": "Fixture,SG200,0002,2.0"})
            self.assertFalse(self.send("probeInstrument", first)["sent"])
            with self.assertRaisesRegex(ValueError, "another instrument profile"):
                self.send("disconnectInstrument", first, "other")
            with self.assertRaisesRegex(ValueError, "No automatic reading"):
                self.send("readInstrument", first)
            self.assertEqual(self.send("exchangeInstrument", first, command="MEAS:VOLT?", query=True),
                             {"response": "12.75"})
            self.assertEqual(self.send("exchangeInstrument", second, "other", command="C1:BSWV FRQ,1000", query=False),
                             {"response": ""})
            self.assertEqual(self.send("exchangeInstrument", second, "other", command="C1:BSWV?", query=True),
                             {"response": "C1:BSWV FRQ,1E3"})
            self.send("disconnectInstrument", first)
            self.assertEqual(first_log, ["*IDN?", "MEAS:VOLT?"])
            self.assertEqual(second_log, ["MODEL?", "C1:BSWV FRQ,1000", "C1:BSWV?"])

    def test_invalid_auto_and_manual_commands_make_no_io(self):
        with self.fixture({":DATA? 1": b"12.75"}) as (target, commands):
            for command in ("", "*RST", "*IDN?;*RST", "*IDN?\n*RST", ":DATA? 1"):
                with self.subTest(command=command), self.assertRaises(ValueError):
                    self.send("connectInstrument", target, identityQuery=command)
            self.assertEqual(self.send("connectInstrument", target, identityQuery=None), {"identity": ""})
            with self.assertRaises(ValueError):
                self.send("exchangeInstrument", target, command=":VOLT?", query=False)
            with self.assertRaises(ValueError):
                self.send("exchangeInstrument", target, command="VOLT 2\r\n", query=False)
            with self.assertRaises(ValueError):
                self.send("exchangeInstrument", target, command="CAL:INT:", query=False)
            for command in ("VOLT <value>", "VOLT {value}", "VOLT #V", "FREQ (formatSI(value))", "OUTP ON|OFF",
                            'DISP:TEXT "#"', 'DISP:TEXT "<text>"', "VOLT (value)", "INST OUT(selectedChannel)",
                            "OUTP [ON]", "VOLT %0.4f", "VOLT? <channel>", "CURR #,(@1)", r'DISP:TEXT ("\""+value+"\"")'):
                with self.subTest(command=command), self.assertRaisesRegex(ValueError, "template"):
                    self.send("exchangeInstrument", target, command=command, query=command.startswith("VOLT?"))
            self.assertEqual(self.send("exchangeInstrument", target, command=":DATA? 1", query=True), {"response": "12.75"})
            self.assertEqual(commands, [":DATA? 1"])

    def test_template_guard_keeps_concrete_writes(self):
        for command in ("VOLT 0.01,(@1:4)", "OUTP ON", 'DISP:TEXT "A#1 | [ok]"', "DATA #HFF,#B01,#Q12",
                        "SOUR:DATA #14ABCD", ":CHANnel1:PROBe VALue,1.00E+00", "C1:BSWV WVTP,SINE,FRQ,1E3HZ"):
            with self.subTest(command=command):
                self.assertEqual(_command(command, False), (command + "\n").encode("ascii"))

    def test_query_demo_respects_quoted_case_and_escaped_quotes(self):
        commands = [{"command": ':FILE? "Test"', "response": "one"},
                    {"command": 'FILE? "test"', "response": "two"},
                    {"command": "LOAD 'My''File',AUTO", "response": "three"}]
        for command, expected in [('file? "Test"', "one"), (' :file? "test" ', "two"), ("load 'My''File',auto", "three")]:
            self.assertEqual(query({"command": command, "commands": commands, "identity": ""})["response"], expected)
        self.assertFalse(query({"command": 'file? "TEST"', "commands": commands, "identity": ""})["supported"])
        conflict = [{"command": ":SYST:ERR?", "response": "error"}, {"command": "syst:err?", "response": "ok"}]
        self.assertFalse(query({"command": "SYST:ERR?", "commands": conflict, "identity": ""})["supported"])

    def test_truncated_tcp_response_requires_reconnect(self):
        with self.fixture({"*IDN?": b"Example,Meter,0001,1.0", "READ?": b"__truncated__"}) as (target, _):
            self.send("connectInstrument", target)
            with self.assertRaisesRegex(SessionLost, "disconnected"):
                self.send("exchangeInstrument", target, command="READ?", query=True)
            with self.assertRaises(SessionLost):
                self.send("exchangeInstrument", target, command="READ?", query=True)
            self.assertEqual(self.send("probeInstrument", target)["status"], "success")

    def test_tcp_timeout_distinguishes_partial_response_from_no_response(self):
        for received, expected_status in (([], "timeout"), ([b"partial"], "incomplete")):
            with self.subTest(received=received):
                stream = Mock()
                stream.recv.side_effect = [*received, TimeoutError("socket timed out")]
                with self.assertRaises(TcpError) as raised:
                    tcp_exchange(stream, b"*IDN?\n", True)
                self.assertEqual(raised.exception.report["status"], expected_status)
                self.assertTrue(raised.exception.report["sent"])
                self.assertEqual(raised.exception.report["response"], b"".join(received).decode())

    def test_diagnostic_uses_the_configured_identity_command(self):
        with self.fixture({"MODEL?": b"Fixture,SG200,2,2.0"}) as (target, commands):
            diagnostic = self.send("probeInstrument", target, identityQuery=" MODEL? ")
            self.assertEqual((diagnostic["status"], diagnostic["sent"], diagnostic["response"]),
                             ("success", True, "Fixture,SG200,2,2.0"))
            self.assertEqual(self.send("probeInstrument", target, identityQuery="*RST")["status"], "sendFailed")
            diagnostic = self.send("probeInstrument", target, identityQuery=None)
            self.assertEqual((diagnostic["status"], diagnostic["sent"], diagnostic["response"]),
                             ("success", False, ""))
            self.assertEqual(commands, ["MODEL?"])

    def test_failed_cleanup_releases_the_session(self):
        @contextmanager
        def faulty_session(address):
            yield lambda command, query: "Fixture,SG200,2,2.0"
            raise OSError("failed to release driver resources")

        target = {"mode": "tcp", "host": "127.0.0.1", "port": 5025}
        with patch("instrument_sessions.tcp_session", faulty_session):
            self.send("connectInstrument", target)
            with self.assertRaisesRegex(SessionLost, "failed to release driver resources"):
                self.send("disconnectInstrument", target)
            self.assertIsNone(self.send("disconnectInstrument", target))
            self.assertEqual(self.send("connectInstrument", target, owner="other")["identity"], "Fixture,SG200,2,2.0")

    def test_usb_fixture_can_connect_generic_instrument_and_send_explicit_write(self):
        @contextmanager
        def connection(address):
            self.assertEqual(address, b"USB0::0x1234::0x5678::TEST::INSTR")
            yield "visa", "session"

        target = {"mode": "usb", "resource": "USB0::0x1234::0x5678::TEST::INSTR"}
        with (patch("instrument_sessions.visa_session", connection),
              patch("instrument_sessions.query_scpi") as query, patch("instrument_sessions.write_scpi") as write):
            query.side_effect = [{"status": "success", "response": "Example,GEN200,TEST,1.0"},
                                 {"status": "success", "response": "1000"}]
            write.return_value = {"status": "success", "response": ""}
            self.send("connectInstrument", target)
            self.assertEqual(self.send("exchangeInstrument", target, command="FREQ 1000", query=False), {"response": ""})
            self.assertEqual(self.send("exchangeInstrument", target, command="FREQ?", query=True), {"response": "1000"})
            write.assert_called_once_with("visa", "session", b"FREQ 1000\n")
            self.send("disconnectInstrument", target)
