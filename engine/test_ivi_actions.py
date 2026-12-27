"""模拟类驱动和原生回调验证，不加载厂商 DLL、不访问设备。"""
import ctypes as ct
import json
from types import SimpleNamespace
import unittest
from unittest.mock import Mock

import ivi_actions as a
from visa_probe import VisaError


class ActionTests(unittest.TestCase):
    def test_all_abi_calls(self):
        count = 0
        for cls, rows in a.SIGNATURES.items():
            # 对每个签名构造独立的 C ABI 回调。不会将模拟值传给任何真实函数。
            library = SimpleNamespace(**{cls + "_" + key: (lambda: None) for key in rows})
            bound = {}
            a.bind_actions(cls, library, bound)
            specs = a.action_specs(cls, bound)
            self.assertEqual(len(specs), len(rows))
            self.assertTrue(any(s["write"] for s in specs))
            self.assertTrue(any(not s["write"] for s in specs))
            for spec in specs:
                key = spec["key"]
                with self.subTest(cls=cls, key=key):
                    count += 1
                    fn = bound[key]
                    calls = []
                    callback = ct.CFUNCTYPE(fn.restype, *fn.argtypes)(lambda vi, *args: calls.append(vi) or 0)
                    test_args = {}
                    for field in spec["params"]:
                        test_args[field["key"]] = "[1]" if "JSON" in field["en"] else {
                            "boolean": False, "integer": 1, "number": 2.0, "text": "A",
                        }[field["type"]]
                    result = a.run_action(cls, {key: callback}, 27, key, test_args)
                    json.dumps(result, allow_nan=False)
                    self.assertEqual(calls, [27])
        self.assertEqual(count, 528)

    def test_optional_binding_and_explicit_write(self):
        writes = ("ConfigureChannel", "Connect", "DisconnectAll", "Abort", "ResetCurrentProtection",
                  "Zero", "Calibrate", "SelfCalibrate", "Initiate", "CreateArbWaveform", "SendSoftwareTrigger")
        for key in writes:
            self.assertTrue(a._write(key))
        driver = SimpleNamespace(IviDCPwr_ConfigureOutputEnabled=Mock(return_value=0))
        functions = {}
        a.bind_actions("IviDCPwr", driver, functions)
        specs = a.action_specs("IviDCPwr", functions)
        self.assertEqual([s["key"] for s in specs], ["ConfigureOutputEnabled"])
        driver.IviDCPwr_ConfigureOutputEnabled.assert_not_called()
        args = {p["key"]: ("1" if p["type"] == "text" else False) for p in specs[0]["params"]}
        a.run_action("IviDCPwr", functions, 1, specs[0]["key"], args)
        driver.IviDCPwr_ConfigureOutputEnabled.assert_called_once_with(1, b"1", False)

    def test_bad_arguments_do_not_reach_driver(self):
        fn = Mock()
        for cls, key, args in [
            ("IviDmm", "Read", {"maxTime": -1}),
            ("IviDmm", "Read", {"maxTime": True}),
            ("IviDmm", "Read", {"maxTime": 25001}),
            ("IviScope", "FetchWaveform", {"channel": "1", "waveformSize": a.MAX_POINTS + 1}),
            ("IviSwtch", "Connect", {"channel1": "1\0bad", "channel2": "2"}),
            ("IviFgen", "CreateArbWaveform", {"wfmData": "[NaN]"}),
            ("IviFgen", "CreateArbWaveform", {"wfmData": "[]"}),
            ("IviFgen", "CreateArbWaveform", {"wfmData": "[1]", "wfmSize": 1000}),
            ("IviFgen", "CreateArbSequence", {"wfmHandle": "[1]", "wfmLoopCount": "[1,2]"}),
            ("IviFgen", "CreateChannelArbWaveform16", {"channelName": "a", "wfmData": "[32768]"}),
            ("IviRFSigGen", "WriteDigitalModulationBaseBitSequence",
             {"Name": "test", "BitCount": 9, "Sequence": "[4]", "MoreDataPending": False}),
            ("IviDmm", "reset", {}), ("IviSwtch", "ConfigureVoltageLevel", {}),
        ]:
            with self.subTest(key=key), self.assertRaises(VisaError):
                a.run_action(cls, {key: fn}, 1, key, args)
        fn.assert_not_called()

    def test_optional_operation_is_distinguishable(self):
        with self.assertRaisesRegex(VisaError, "IVI_UNSUPPORTED: IviSwtch_DisconnectAll"):
            a.run_action("IviSwtch", {"DisconnectAll": lambda vi: ct.c_int32(0xBFFA0011).value},
                         1, "DisconnectAll", {})

    def test_bit_sequence_and_channel_name(self):
        def send(vi, name, bits, sequence, pending):
            self.assertEqual((name, bits, sequence.raw[:2], pending), (b"demo", 9, b"\xff\x00", False))
            return 0

        def get(vi, index, capacity, output):
            self.assertEqual(capacity, len(output))
            output.value = b"B2"
            return 0

        key = "WriteDigitalModulationBaseBitSequence"
        a.run_action("IviRFSigGen", {key: send}, 1, key,
                     {"Name": "demo", "BitCount": 9, "Sequence": "[255,0]", "MoreDataPending": False})
        key = "GetChannelName"
        result = a.run_action("IviCounter", {key: get}, 1, key, {"ChannelIndex": 2})
        self.assertEqual(result, {"channelName": "B2"})

    def test_scope_waveform(self):
        def fetch(vi, channel, capacity, values, actual, x0, dx):
            self.assertEqual((vi, channel, capacity), (1, b"CH1", 4))
            values[:3] = [0.5, -1.25, float("nan")]
            actual._obj.value = 3
            x0._obj.value = -4.5
            dx._obj.value = 0.125
            return 0

        result = a.run_action("IviScope", {"FetchWaveform": fetch}, 1, "FetchWaveform",
                              {"channel": "CH1", "waveformSize": 4})
        self.assertEqual(result, {"actualPoints": 3, "initialX": -4.5, "xIncrement": 0.125,
                                  "values": [0.5, -1.25, None]})

    def test_arbitrary_waveform(self):
        def send(vi, length, data, result):
            self.assertEqual(length, 3)
            self.assertEqual(list(data), [0.5, -0.25, 0.1])
            result._obj.value = 591
            return 0
        key = "CreateArbWaveform"
        result = a.run_action("IviFgen", {key: send}, 1, key, {"wfmData": "[0.5,-0.25,0.1]"})
        self.assertEqual(result, {"wfmHandle": 591})

    def test_multirecord_offsets(self):
        def fetch(vi, channel, first, count, skip, n, size, samples, records, points, offsets, *rest):
            samples[:] = [0, 0, 3, 4, 5, 0]
            points[:] = [2, 1]
            offsets[:] = [2, 4]
            records._obj.value = count
            return 0

        key = "FetchMultiRecordWaveformInt8"
        result = a.run_action("IviDigitizer", {key: fetch}, 1, key, {
            "ChannelName": "CH1", "FirstRecord": 0, "NumRecords": 2, "OffsetWithinRecord": 0,
            "NumPointsPerRecord": 2, "WaveformArraySize": 6})
        self.assertEqual(result["values"], [[3, 4], [5]])

    def test_driver_status_and_invalid_length(self):
        def fetch(vi, time, size, data, count):
            count._obj.value = size + 1
            return 0
        key = "ReadMultiPoint"
        with self.assertRaises(VisaError):
            a.run_action("IviDmm", {key: fetch}, 1, key, {"maxTime": 10, "arraySize": 2})
        key = "Initiate"
        with self.assertRaises(VisaError):
            a.run_action("IviDmm", {key: lambda _: -1}, 1, key, {})
        self.assertEqual(a.run_action("IviDmm", {key: lambda _: 1}, 1, key, {}), {"warning": "0x00000001"})


if __name__ == "__main__":
    unittest.main()
