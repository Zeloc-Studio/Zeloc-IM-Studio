"""仅在用户发起动作时调用已打开的 IVI-C 仪器类会话。"""
import ctypes as ct
import json
import math
import re
from functools import lru_cache

from ivi_action_specs import SIGNATURES
from ivi_dmm import _error


# 一次请求最多两组 128 Ki 点 double，序列化为十进制数后仍小于 8 MiB。
MAX_POINTS = 131072
MAX_RECORDS = 1024
MAX_TEXT = 65536
MAX_SAFE_INTEGER = (1 << 53) - 1
TYPES = {
    "Boolean": ct.c_uint16, "Int8": ct.c_int8, "Int16": ct.c_int16, "Int32": ct.c_int32,
    "Int64": ct.c_int64, "Real64": ct.c_double, "String": ct.c_char_p, "ConstString": ct.c_char_p,
    "Char": ct.c_char,
}
TIMEOUTS = {"maxtime", "maximumtime", "maxtimemilliseconds"}
CAPACITIES = {"arraysize", "waveformsize", "measurementbuffersize", "arraylength",
              "waveformarraysize", "buffersize", "indexesarraysize"}
ACTUAL = {"actualpts", "actualpoints", "indexesactualsize", "measurementactualsize", "actualnumfrequencies"}
MULTI = "FetchMultiRecordWaveform"
# 状态、测量和波形查询之外的函数默认要求显式确认，包括触发、调零、校准、路由和保护复位。
QUERIES = {"ActualRecordLength", "SampleRate", "AcquisitionStatus", "SampleMode", "AutoProbeSenseValue",
           "Measure", "CanConnect"}


def _write(key):
    return key not in QUERIES and not key.startswith(("Query", "Get", "Is", "Read", "Fetch", "Wait"))


def _fail(message):
    raise _error("iviConnectFailed", message)


@lru_cache(maxsize=600)
def _signature(encoded):
    params = []
    for part in encoded.split():
        kind, key = part.split(":")
        direction = next((d for d in ("ptr", "out", "in") if kind.startswith(d)), "")
        params.append((key, kind[len(direction):], direction))
    return tuple(params)


def bind_actions(name, library, functions):
    """缺失的可选函数不影响连接。不允许客户端提供 DLL、函数地址、类型或参数位置。"""
    for key, encoded in SIGNATURES.get(name, {}).items():
        try:
            fn = getattr(library, name + "_" + key)
        except AttributeError:
            continue
        fn.argtypes = [ct.c_uint32] + [
            ct.c_char_p if k == "Char" and mode == "out" else ct.POINTER(TYPES[k]) if mode else TYPES[k]
            for _, k, mode in _signature(encoded)
        ]
        fn.restype = ct.c_int32
        functions[key] = fn


# 按函数词素生成中英文标题，保留规范中的英文参数名，便于对照原厂文档。
_TERMS = dict(item.split("=") for item in """
Configure=设置 Trigger=触发 Frequency=频率 Waveform=波形 Source=源 Query=查询 Output=输出 Enabled=启用
Get=获取 Arb=任意 Name=名称 Fetch=取回 Marker=标记 External=外部 Sweep=扫描 Arm=预触发 List=列表
Channel=通道 Stop=停止 Modulation=调制 Voltage=电压 Is=检查 Range=量程 RF=射频 Read=读取 Start=起始
Create=创建 Time=时间 All=全部 Set=设置 Multi=多 Step=步进 Gain=增益 Current=电流 Pulse=脉冲 IF=中频
Ramp=斜坡 Int=整数 Reset=复位 Power=功率 Select=选取 Digital=数字 Base=基带 Capabilities=能力
Input=输入 Measurement=测量 Protection=保护 Complete=完成 Active=当前 Standard=标准 Level=电平
Clear=清除 Type=类型 Trace=迹线 Internal=内部 Send=发送 Software=软件 Totalize=累计计数 Scan=扫描
Acquisition=采集 Wait=等待 Slope=斜率 Continuous=连续 Auto=自动 Sample=采样 Clock=时钟 Record=记录
Initiate=启动 Abort=中止 Sequence=序列 Ref=参考 Dwell=驻留 AM=调幅 Coupling=耦合 Mixer=混频器 Mode=模式
Data=数据 FM=调频 For= Sparse=稀疏 Zero=调零 Edge=边沿 Reference=参考 Oscillator=振荡器 Disable=禁用
Filter=滤波器 LF=低频 Generator=发生器 Max=最大 Point=点 Bit=位 DC=直流 PM=调相 Until=至 Bandwidth=带宽
Wfm=波形 Count=计数 Traces=迹线 Markers=标记 Limit=限制 Real=浮点 Aperture=孔径 Width=宽度
Calibrate=校准 Rate=率 Temperature=温度 Phase=相位 Busy=忙碌 Line=线 Min=最小 Hold=保持
Glitch=毛刺 Runt=欠幅 Test=测试 Model=型号 Levels=电平 Number=编号 Num=数 Tripped=已触发
Resume=恢复 Conversion=转换 Loss=损耗 Table=表 Write=写入 Path=路径 Search=搜索 Settled=稳定
Period=周期 Ready=就绪 Bias=偏置 Averaging=平均 Value=值 Impairment=损伤 Impedance=阻抗
Info=信息 Triggered=触发 Indexes=索引 With=含 Window=窗口 Frame=帧 Duty=占空 Cycle=比
Correction=修正 Generation=信号生成 Units=单位 Connect=接通 Center=中心 Span=跨度 Interleaved=交织
Disconnect=断开 Sync=同步 Holdoff=释抑 Advance=推进 Interval=间隔 Offset=偏移 Lists=列表
Video=视频 Attenuation=衰减 Waiting=等待 Preselector=预选器 Memory=存储器 Move=移动 State=状态
Of= Ports=端口 Envelopes=包络 Timed=定时 Over=超出 Status=状态 Downconversion=下变频
Averages=平均次数 Signal=信号 Track=跟踪 Analog=模拟 Bypass=旁路 Size=容量 Thermistor=热敏电阻
Exchange=交换 Burst=突发 Thermocouple=热电偶 Probe=探头 Sense=感应 Array=数组 AC=交流
Pretrigger=预触发 Samples=样本 Self=自 Calibrated=已校准 Polarity=极性 Debounced=已稳定
Setup=设置 Can=能否 Angle=角度 Subtract=相减 Invalid=无效 Element=元素 Meas=测量 Dest=目标
Measuring=测量中 Measure=测量 Counter=计数器 Result=结果 Ratio=比值 Waveforms=波形 Ac=交流
Seq=序列 Sequences=序列 Fixed=固定 Junction=结点 Scanning=扫描中 OVP=过压保护 Calibration=校准
Actual=实际 Length=长度 Make=使 Delta=差分 Detector=检测器 Channels=通道 Board=板卡
Attenuator=衰减器 Band=频段 Crossing=跨越 Transducer=传感器 Operation=操作 Locked=锁定
Catalog=目录 Instrument=仪器 From=来源 Idle=空闲 Gated=门控 Debounce=稳定 Manual=手动
Modifier=修饰 Peak=峰值 Copy=复制 Double=双 Interpolation=插值 Chan=通道 Characteristics=特性
Add=相加 Amplitude=幅度 Behavior=行为 Buffer=缓冲区 Condition=条件 Dc=直流 Delay=延迟
Depth=深度 Destination=目标 Deviation=偏差 Divider=分频器 Duration=持续时间 End=结束 Estimate=估计
Event=事件 Factor=系数 First=首个 Format=格式 Freq=频率 Frequencies=频率 Function=功能
Gate=门控 Gating=门控 Group=组 Handle=句柄 High=高 Hysteresis=回差 Index=索引 Loop=循环 Low=低
Lower=下限 Maximum=最大 Minimum=最小 More=更多 Operand=操作数 Operator=运算符
Pending=待传输 Per=每 Points=点数 Position=位置 Records=记录 Resistance=电阻 Resolution=分辨率
Scale=比例 Seconds=秒 Setting=设置 Single=单次 Threshold=阈值 Trig=触发 Upper=上限
Vertical=垂直 Within=内 Acq=采集 Alpha=系数 Amdepth=调幅深度 Average=平均
Denominator=分母 Fmdeviation=调频频偏 Harmonic=谐波 Inductive=电感 Mid=中间
Numerator=分子 Resistive=电阻 Scaling=缩放 Skew=时差 Swap=交换 Under=下限 Bandwidt=带宽
Excursion=偏移量 Advanced=进阶 Sweeps=扫描次数
""".split())
_LABELS = {
    "Read": "启动并读取", "Fetch": "取回测量结果", "ReadWaveform": "采集并读取波形",
    "ReadYTrace": "采集并读取迹线", "FetchYTrace": "取回迹线", "ConfigureOutputEnabled": "设置输出开关",
    "ConfigureCurrentLimit": "设置限流", "ConfigureVoltageLevel": "设置电压", "SelectList": "选择列表",
    "CanConnect": "检查两端能否接通", "Connect": "接通两端", "Disconnect": "断开两端", "DisconnectAll": "断开全部路径",
    "Initiate": "启动", "Abort": "中止", "SelfCalibrate": "执行自校准", "maxTime": "等待上限（毫秒）",
    "ReadMultiPoint": "启动多点测量并读取", "FetchMultiPoint": "取回多点测量结果",
    "IsOverRange": "检查是否超量程", "ConfigureFrequencyCenterSpan": "设置中心频率和跨度",
    "ConfigureOutputMode": "设置输出模式", "AutoSetup": "自动设置", "ConfigureChannel": "设置通道",
    "ConfigureRF": "设置射频频率和功率", "MoreDataPending": "是否还有后续数据",
    "waveformSize": "波形缓冲区点数", "WaveformArraySize": "波形缓冲区点数", "ArrayLength": "缓冲区点数",
    "arraySize": "缓冲区点数", "ChannelIndex": "通道序号", "PhaseName": "输出相名称",
    "FetchMeasurement": "取回测量值", "MeasurementType": "测量类型", "outputState": "输出状态",
    "BitCount": "有效位数", "pathList": "路径列表", "QueryMinWaveformMemory": "查询波形缓冲区最小容量",
}


def _label(key):
    terms = re.findall("[A-Z]{2,}(?![a-z])|[A-Z][a-z]*|[0-9]+", key[0].upper() + key[1:])
    if key.lower() in TIMEOUTS:
        return "等待上限（毫秒）", "Timeout (ms)"
    return _LABELS.get(key, "".join(_TERMS.get(t, t) for t in terms)), " ".join(terms)


# 仅为具有明确标准参数值的常用操作提供预设。
_OPTIONS = {
    ("IviDCPwr", "measurementType"): "电流/Current 电压/Voltage",
    ("IviDCPwr", "behavior"): "稳流/Regulate 跳闸/Trip",
    ("IviDCPwr", "rangeType"): "电流/Current 电压/Voltage",
    ("IviDCPwr", "outputState"): "恒压/CV 恒流/CC 过压/OVP 过流/OCP 未稳压/Unregulated",
    ("IviFgen", "outputMode"): "标准波形/Standard 任意波形/Arbitrary 序列/Sequence",
    ("IviScope", "measurementFunction"): (
        "上升时间/Rise 下降时间/Fall 频率/Frequency 周期/Period 有效值/RMS 峰峰值/Vpp 最大值/Max 最小值/Min "
        "高电平/High 低电平/Low 平均值/Mean 负脉宽/Width- 正脉宽/Width+ 负占空比/Duty- 正占空比/Duty+ "
        "幅度/Amplitude 周期有效值/Cycle-RMS 周期平均值/Cycle-Mean 过冲/Overshoot 预冲/Preshoot"),
}


def _options(cls, action, name):
    if cls == "IviACPwr" and name == "MeasurementType":
        labels = (
            "电流谐波相位/I-phase 电流谐波绝对值/I-abs 电流谐波百分比/I-pct "
            "电压谐波相位/V-phase 电压谐波绝对值/V-abs 电压谐波百分比/V-pct 电流周期/I-cycle 电压周期/V-cycle"
            if action == "FetchMeasurementArray" else
            "相电压有效值/Vrms-LN 电流有效值/Irms 频率/Frequency 直流电压/Vdc 直流电流/Idc 功率因数/PF "
            "峰值因数/CF 峰值电流/Ipk 视在功率/VA 有功功率/W 直流功率/DC-W 相位角/Phase "
            "线电压有效值/Vrms-LL 电流奇次谐波失真/I-OHD 电流偶次谐波失真/I-EHD 电流总谐波失真/I-THD "
            "电压奇次谐波失真/V-OHD 电压偶次谐波失真/V-EHD 电压总谐波失真/V-THD")
        return list(enumerate(labels.split()))
    if cls == "IviFgen" and action == "ConfigureStandardWaveform" and name == "waveform":
        return [(i + 1, x) for i, x in enumerate("正弦/Sine 方波/Square 三角/Triangle 上升/Ramp-up 下降/Ramp-down 直流/DC".split())]
    if cls == "IviDmm" and name == "function":
        return list(zip((1, 2, 3, 4, 5, 101, 104, 105, 106, 107, 108),
                        "直流电压/DCV 交流电压/ACV 直流电流/DCI 交流电流/ACI 两线电阻/2W 四线电阻/4W 频率/Frequency 周期/Period 交直流电压/AC+DCV 交直流电流/AC+DCI 温度/Temp".split()))
    if action == "ConfigureChannel" and cls in ("IviScope", "IviDigitizer") and name.lower() == "coupling":
        return list(enumerate("交流/AC 直流/DC 接地/GND".split()))
    return list(enumerate(_OPTIONS.get((cls, name), "").split()))


def _count_field(params):
    # 输入数组前的长度字段由真实输入决定。射频位序列允许最后一个字节仅部分有效。
    for i, (_, kind, direction) in enumerate(params):
        if (direction == "out" and kind == "Char") or (direction == "in" and kind != "Char"):
            return params[i - 1][0]
    return None


def _capacity(params):
    if any(d == "out" and k != "Char" for _, k, d in params):
        return next(n for n, k, d in params if not d and n.lower() in CAPACITIES)
    return None


def _bounds(name, kind, capacity):
    if name == capacity:
        return 1, MAX_POINTS
    if name.lower() in TIMEOUTS:
        return 1, 25000
    if name in ("FirstRecord", "OffsetWithinRecord"):
        return 0, MAX_SAFE_INTEGER
    if name in ("RecordSize", "NumPointsPerRecord"):
        return 1, MAX_SAFE_INTEGER
    if name == "NumRecords":
        return 1, MAX_RECORDS
    if name == "BitCount":
        return 1, MAX_POINTS * 8
    bits = int(kind[3:])
    maximum = min(MAX_SAFE_INTEGER, (1 << (bits - 1)) - 1)
    return max(-MAX_SAFE_INTEGER, -(1 << (bits - 1))), maximum


def _input(cls, key, name, kind, direction, capacity):
    label, en = _label(name)
    spec = {"key": name, "label": label, "en": en, "type": "text"}
    if direction == "in":
        suffix = "bytes" if kind == "Char" else kind
        spec.update(label=label + f"（JSON 数组 · {suffix}）", en=en + f" (JSON array · {suffix})")
    elif kind.startswith("Int"):
        lo, hi = _bounds(name, kind, capacity)
        spec.update(type="integer", min=lo, max=hi)
        options = _options(cls, key, name)
        if options:
            spec["options"] = [{"value": value, "label": item.split("/")[0], "en": item.split("/")[1]}
                               for value, item in options]
    elif kind == "Real64":
        spec["type"] = "number"
    elif kind == "Boolean":
        spec["type"] = "boolean"
    return spec


def action_specs(name, functions):
    specs = []
    for key, encoded in SIGNATURES.get(name, {}).items():
        if key not in functions:
            continue
        params = _signature(encoded)
        auto, capacity = _count_field(params), _capacity(params)
        label, en = _label(key)
        specs.append({"key": key, "label": label, "en": en, "write": _write(key),
                      "params": [_input(name, key, n, k, d, capacity) for n, k, d in params
                                 if d in ("", "in") and n != auto]})
    return specs


def _scalar(name, kind, value, capacity=None):
    if kind in ("String", "ConstString"):
        if isinstance(value, str) and not value.strip() and any(
                token in name.lower() for token in ("channel", "phasename", "tracename")):
            _fail(f"{name}: a physical target is required.")
        if not isinstance(value, str) or not value.isascii() or not value.isprintable() or len(value) > MAX_TEXT:
            _fail(f"{name}: expected printable ASCII text.")
        return value.encode("ascii")
    if kind == "Boolean":
        if not isinstance(value, bool):
            _fail(f"{name}: expected boolean.")
    elif kind == "Real64":
        if type(value) not in (int, float) or abs(value) > 1.7976931348623157e308 or not math.isfinite(value):
            _fail(f"{name}: invalid real number.")
    else:
        lo, hi = (0, 255) if kind == "Char" else _bounds(name, kind, capacity)
        if type(value) is not int or not lo <= value <= hi:
            _fail(f"{name}: expected integer in [{lo}, {hi}].")
    return value


def _inputs(params, args):
    auto, capacity = _count_field(params), _capacity(params)
    expected = {n for n, k, d in params if d in ("", "in") and n != auto}
    if not isinstance(args, dict) or set(args) != expected:
        _fail("Missing or unexpected IVI-C arguments.")
    inputs = {}
    for name, kind, direction in params:
        if name not in expected:
            continue
        value = args[name]
        if direction != "in":
            inputs[name] = _scalar(name, kind, value, capacity)
            continue
        if isinstance(value, str):
            try:
                if len(value) > 4 * 1024 * 1024:
                    _fail(f"{name}: input too large.")
                value = json.loads(value)
            except (ValueError, RecursionError):
                _fail(f"{name}: expected JSON array.")
        if not isinstance(value, list) or not 1 <= len(value) <= MAX_POINTS:
            _fail(f"{name}: expected 1 to {MAX_POINTS} samples.")
        data = [_scalar(name, kind, v) for v in value]
        if kind == "Char":
            # IVI-4.10 §27.3.6 规定 8 位打包为一个字节，末尾可有不满 8 位的字节。
            count = inputs["BitCount"]
            if len(data) != (count + 7) // 8:
                _fail("Sequence: provide ceil(BitCount / 8) bytes.")
            inputs[name] = ct.create_string_buffer(bytes(data), count + 1)
        else:
            if inputs.setdefault(auto, len(data)) != len(data):
                _fail("Array lengths must agree.")
            inputs[name] = (TYPES[kind] * len(data))(*data)
    if auto and auto not in inputs:
        inputs[auto] = MAX_TEXT
    return inputs, inputs.get(capacity)


def _clean(value):
    if isinstance(value, float) and not math.isfinite(value):
        return None
    if isinstance(value, int) and abs(value) > MAX_SAFE_INTEGER:
        return str(value)
    return value


def _slice(buffer, start, size):
    if start < 0 or size < 0 or start + size > len(buffer):
        _fail("IVI-C returned an invalid array range.")
    return [_clean(v) for v in buffer[start:start + size]]


def _decode(result, arrays, key):
    if not arrays:
        return
    if key.startswith(MULTI):
        count = result["actualRecords"]
        if type(count) is not int or not 0 <= count <= len(arrays["actualPoints"]):
            _fail("Invalid record count.")
        samples = arrays.pop("waveformArray")
        for name, data in arrays.items():
            result[name] = _slice(data, 0, count)
        spans = list(zip(arrays["firstValidPoint"][:count], arrays["actualPoints"][:count]))
        if any(n < 0 for _, n in spans) or sum(n for _, n in spans) > len(samples):
            _fail("Invalid multi-record length.")
        result["values"] = [_slice(samples, i, n) for i, n in spans]
        return
    size = next(v for k, v in result.items() if k.lower() in ACTUAL)
    start = result.get("firstValidPoint", 0)
    if type(size) is not int or type(start) is not int:
        _fail("Invalid waveform length or offset.")
    for name, data in arrays.items():
        result["values" if len(arrays) == 1 else name] = _slice(data, start, size)


def run_action(name, functions, handle, key, args):
    if not isinstance(key, str) or key not in SIGNATURES.get(name, {}) or key not in functions:
        raise _error("iviUnavailable", f"{name}: unavailable IVI-C action.")
    params = _signature(SIGNATURES[name][key])
    inputs, capacity = _inputs(params, args)
    call, outputs = [], []
    for field, kind, direction in params:
        if direction in ("", "in"):
            call.append(inputs[field])
            continue
        if direction == "ptr":
            value = TYPES[kind]()
            call.append(ct.byref(value))
        elif kind == "Char":
            value = ct.create_string_buffer(MAX_TEXT)
            call.append(value)
        else:
            size = inputs["NumRecords"] if key.startswith(MULTI) and field != "WaveformArray" else capacity
            value = (TYPES[kind] * size)()
            call.append(value)
        outputs.append((field[0].lower() + field[1:], kind, direction, value))
    status = functions[key](handle, *call)
    if status < 0:
        code = status & 0xffffffff
        prefix = "IVI_UNSUPPORTED: " if code in (0xBFFA0011, 0xBFFA0012, 0xBFFA0013, 0xBFFA0019) else ""
        _fail(f"{prefix}{name}_{key}: 0x{code:08X}")
    result = {"warning": f"0x{status:08X}"} if status else {}
    arrays = {}
    for field, kind, direction, value in outputs:
        if direction == "ptr":
            result[field] = bool(value.value) if kind == "Boolean" else _clean(value.value)
        elif kind == "Char":
            if status > 0 or b"\0" not in value.raw:
                _fail(f"{key}: incomplete string.")
            result[field] = value.value.decode("ascii", errors="replace")
        else:
            arrays[field] = value
    _decode(result, arrays, key)
    return result
