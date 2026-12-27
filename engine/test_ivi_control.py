"""全类属性闭环测试。模拟内存驱动，不访问任何硬件或本机 DLL。"""
import ctypes as ct
import json
import unittest
from unittest.mock import Mock, patch

from instrument_sessions import InstrumentSessions, SessionLost
import ivi_control as api
from ivi_classes import ChannelDriver
from test_ivi_classes import REQUEST
from visa_probe import VisaError


class Stub:
    def __init__(self):
        self.handle = 7
        self.functions = {}
        self.values = {}
        self.writes = []
        self.status = 0
        for kind in api.TYPES:
            self.functions["GetAttributeVi" + kind] = self.get
            self.functions["SetAttributeVi" + kind] = self.set
            self.functions["CheckAttributeVi" + kind] = self.check

    def get(self, handle, channel, code, *output):
        value = self.values[channel, code]
        if len(output) == 2:
            output[-1].value = value
        else:
            output[0]._obj.value = value
        return 0

    def set(self, handle, channel, code, value):
        self.writes.append((channel, code, value))
        self.values[channel, code] = value
        return 0

    def check(self, *args):
        return self.status


class ControlTests(unittest.TestCase):
    def test_whole_attribute_catalog_roundtrip(self):
        totals = [0, 0]
        for name, rows in api.catalog().items():
            driver = Stub()
            fields = api.control(name, driver, {"op": "catalog"})["attributes"]
            self.assertEqual(len(fields), len(rows))
            for field in fields:
                key, kind = field["key"], field["type"]
                with self.subTest(name=name, key=key):
                    totals[0] += 1
                    old, new = {"Boolean": (False, True), "Int32": (2, -7), "Real64": (2.1, -12.25),
                                "Int64": (0, "9223372036854775807"), "String": (b"Old", "New")}[kind]
                    channel = "A1" if field["scope"] else ""
                    request = {"key": key, "channel": channel}
                    port = channel.encode("ascii") or None
                    driver.values[port, field["id"]] = old
                    if field.get("selector"):
                        driver.values[None, rows[field["selector"]]["id"]] = b"Source1"
                    result = api.control(name, driver, dict(request, op="read"))
                    json.dumps(result, allow_nan=False)
                    change = dict(request, op="write", value=new, expected=result, confirmed=True)
                    if not field["write"]:
                        with self.assertRaises(ValueError):
                            api.control(name, driver, change)
                        continue
                    totals[1] += 1
                    after = api.control(name, driver, change)
                    self.assertEqual(after["value"], new)
                    self.assertEqual(driver.writes[-1][:2], (port, field["id"]))
                    with self.assertRaisesRegex(ValueError, "IVI_CHANGED"):
                        api.control(name, driver, change)
        self.assertEqual(totals, [689, 580])

    def test_mismatch_and_preflight_refusal_never_write(self):
        driver = Stub()
        driver.values[None, 1250201] = b"M2"
        driver.values[None, 1250204] = False
        def execute(**change):
            return api.control("IviSpecAn", driver, {**dict(op="write", key="MARKER_ENABLED", value=True,
                confirmed=True, expected={"selected": "M2", "value": False}), **change})
        for change in ({"confirmed": 1}, {"value": 1}, {"key": "SIMULATE"}, {"channel": "A"},
                       {"expected": {"selected": "M1", "value": False}}):
            with self.assertRaises(ValueError):
                execute(**change)
        driver.status = ct.c_int32(0xBFFA0012).value
        with self.assertRaisesRegex(VisaError, "IVI_UNSUPPORTED"):
            execute()
        del driver.functions["CheckAttributeViBoolean"]
        with self.assertRaises(ValueError):
            execute()
        self.assertFalse(driver.writes)

    def test_validators_and_names(self):
        for kind, value in (("Int32", True), ("Int32", 2**31), ("Int64", str(2**63)),
                            ("Real64", float("nan")), ("String", "X\0Y"), ("Boolean", "false")):
            with self.assertRaises(ValueError):
                api._typed(kind, value)
        driver = Stub()
        def names(handle, index, size, buffer):
            buffer.value = f"CH{index}".encode("ascii")
            return 0
        driver.values[None, 1050203] = 2
        driver.functions["GetChannelName"] = names
        self.assertEqual(api.control("IviDCPwr", driver, dict(op="names", key="VOLTAGE_LEVEL")),
                         {"names": ["CH1", "CH2"], "total": 2})
        for channel in ("", "*", "CH1,CH2", "CH1:CH2", "CH1\0"):
            with self.assertRaises(ValueError):
                api.control("IviDCPwr", driver, dict(op="read", channel=channel, key="VOLTAGE_LEVEL"))

    def test_unverified_write_is_not_repeated(self):
        driver = Stub()
        driver.values[b"CH1", 1250001] = 1.0
        read = Mock(side_effect=[0, ct.c_int32(0xBFFA0012).value])
        def query(*args):
            status = read()
            return status or driver.get(*args)
        driver.functions["GetAttributeViReal64"] = query
        with self.assertRaisesRegex(VisaError, "IVI_UNVERIFIED"):
            api.control("IviDCPwr", driver, dict(op="write", key="VOLTAGE_LEVEL", channel="CH1",
                        expected={"value": 1.0}, value=2.0, confirmed=True))
        self.assertEqual(driver.writes, [(b"CH1", 1250001, 2.0)])

    def test_action_policy(self):
        driver = Stub()
        fn = Mock(return_value=0)
        for key in ("ConfigureOutputEnabled", "reset", "Disable", "self_test"):
            driver.functions[key] = fn
            with self.assertRaisesRegex(ValueError, "confirmation"):
                api.control("IviDCPwr", driver, dict(op="action", key=key, write=False))
        fn.assert_not_called()
        api.control("IviDCPwr", driver, dict(op="action", key="Disable", confirmed=True))
        fn.assert_called_once_with(7)
        with self.assertRaises(ValueError):
            api.control("IviDCPwr", driver, dict(op="action", key="close", confirmed=True))

    def test_missing_export_does_not_remove_read(self):
        driver = Stub()
        del driver.functions["SetAttributeViReal64"]
        reply = api.control("IviFgen", driver, dict(op="catalog"))
        self.assertTrue(any(v["type"] == "Real64" for v in reply["attributes"]))
        self.assertFalse(any(v["write"] for v in reply["attributes"] if v["type"] == "Real64"))

    def test_all_classes_roundtrip_through_session(self):
        # 通过正式 dispatch 入口验证每类都能连接、读取目录、写入及断开。
        sessions = InstrumentSessions()
        self.addCleanup(sessions.close)
        for name in api.CLASSES:
            driver = Stub()
            def dispatch(operation, **extra):
                return sessions.dispatch({**REQUEST, "iviClass": name, "operation": operation, **extra})
            with patch("instrument_sessions.ivi_session") as context:
                context.return_value.__enter__.return_value = driver, "Mock,Device,,1"
                dispatch("connectInstrument")
            menu = dispatch("iviControl", control={"op": "catalog"})
            self.assertEqual(menu["iviClass"], name)
            item = next(row for row in menu["attributes"] if row["write"] and row["type"] == "Real64")
            channel = "Port1" if item["scope"] else ""
            driver.values[channel.encode() or None, item["id"]] = 1.25
            if item.get("selector"):
                driver.values[None, api.catalog()[name][item["selector"]]["id"]] = b"A1"
            request = {"key": item["key"], "channel": channel}
            before = dispatch("iviControl", control=dict(request, op="read"))
            updated = dispatch("iviControl", control=dict(request, op="write", value=2.75, expected=before, confirmed=True))
            self.assertEqual(updated["value"], 2.75)
            self.assertEqual(len(driver.writes), 1)
            dispatch("disconnectInstrument")
            self.assertFalse(sessions.sessions)

    def test_session_isolation_and_recovery(self):
        driver = Stub()
        driver.values[b"CH1", 1250001] = 2.5
        sessions = InstrumentSessions()
        self.addCleanup(sessions.close)
        def dispatch(**kw):
            return sessions.dispatch({**REQUEST, "operation": "iviControl", **kw})
        with patch("instrument_sessions.ivi_session") as context:
            context.return_value.__enter__.return_value = driver, "Mock,SCOPE,,1"
            dispatch(operation="connectInstrument")
        cmd = dict(op="read", key="VERTICAL_RANGE", channel="CH1")
        for change in ({"iviClass": "IviDmm"}, {"iviLogicalName": "Other"}, {"deviceId": "other"}):
            with self.assertRaises(ValueError):
                dispatch(control=cmd, **change)
        with self.assertRaises(ValueError):
            dispatch(control=dict(cmd, key="UNKNOWN"))
        self.assertEqual(dispatch(control=cmd), {"value": 2.5})
        driver.functions["GetAttributeViReal64"] = lambda *args: ct.c_int32(0xBFFF000E).value
        with self.assertRaises(SessionLost):
            dispatch(control=cmd)
        self.assertFalse(sessions.sessions)

    def test_13_classes_have_control_and_no_side_effect_on_catalog(self):
        for cls in api.CLASSES:
            functions = {name: Mock() for name in api.COMMON}
            driver = ChannelDriver(cls, functions, 1)
            result = api.control(cls, driver, dict(op="catalog"))
            self.assertEqual(len(result["actions"]), len(api.COMMON))
            for mock in functions.values():
                mock.assert_not_called()
