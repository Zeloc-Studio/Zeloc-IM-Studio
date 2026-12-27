"""根据项目锁定的 IVI-4.x PDF 和 IVI-C SDK 重建类属性目录。

只在维护目录时需要 PyMuPDF 和本机 IVI 头文件。运行时不解析文档或执行宏。
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import unicodedata

ROOT = Path(__file__).resolve().parents[1]
HEADER = re.compile(
    r"^#define\s+(\w+)_ATTR_(\w+)\s+\(IVI_CLASS_PUBLIC_ATTR_BASE\s*\+\s*(\d+)L?\)"
    r"\s*/\*\s*\(?Vi(\w+)(.*)", re.M)
# PDF 的表格列经常跨行或把单词拆成多个块，先去空白，再按已知列边界匹配。
TABLE = re.compile(
    r"Functions?\(?(?:s\))?Vi((?:Int|Real)\d+|String|Boolean)(?:\(C(?:/COM)?\))?"
    r"(?:[\w.]*\(\.NET\))?(R/W|RO|R/O)(N/A|NA|Channels?|OutputChannel|OutputPhase|Trace|Marker|"
    r"TriggerSource|ArmSource|IFOutput|RFInput|IFInput|RFOutput|DataMarker|SparseMarker)", re.I)
# C 常量名称在个别规范段落有印刷差异，实际 key 对齐 Windows 头文件。
ALIASES = {
    "OUTPUT_TERMINAL_CONFIGURATION": "TERMINAL_CONFIGURATION",
    "DIGITAL_MODULATION_BASE__BIT_SEQUENCE": "DIGITAL_MODULATION_BASE_SELECTED_BIT_SEQUENCE",
}
SELECTORS = {
    "IFOutput": "ACTIVE_IF_OUTPUT", "RFInput": "ACTIVE_RF_INPUT",
    "IFInput": "ACTIVE_IF_INPUT", "RFOutput": "ACTIVE_RF_OUTPUT",
    "Marker": "ACTIVE_MARKER",
}
# 这两处 _ni.h 行末的注释与 IVI-C 属性定义不同，以规范类型为准。
TYPE_CORRECTIONS = {
    ("IviCounter", "IMPEDANCE"): "Real64",
    ("IviDigitizer", "ARM_OUTPUT_ENABLED"): "Boolean",
}


LABELS = {
    # IviScope
    "VERTICAL_RANGE": "垂直量程",
    "VERTICAL_OFFSET": "垂直偏置",
    "VERTICAL_COUPLING": "垂直耦合",
    "PROBE_ATTENUATION": "探头衰减倍数",
    "CHANNEL_ENABLED": "通道启用",
    "MAX_INPUT_FREQUENCY": "最高输入频率",
    "INPUT_IMPEDANCE": "输入阻抗",
    "ACQUISITION_TYPE": "采集类型",
    "ACQUISITION_START_TIME": "采集起始时间",
    "HORZ_TIME_PER_RECORD": "单条记录时长",
    "HORZ_RECORD_LENGTH": "水平记录长度",
    "HORZ_MIN_NUM_PTS": "水平最少采样点数",
    "HORZ_SAMPLE_RATE": "水平采样率",
    "TRIGGER_TYPE": "触发类型",
    "TRIGGER_SOURCE": "触发源",
    "TRIGGER_COUPLING": "触发耦合",
    "TRIGGER_HOLDOFF": "触发释抑时间",
    "TRIGGER_LEVEL": "触发电平",
    "TRIGGER_SLOPE": "触发边沿",
    "TV_TRIGGER_SIGNAL_FORMAT": "视频触发信号制式",
    "TV_TRIGGER_EVENT": "视频触发事件",
    "TV_TRIGGER_LINE_NUMBER": "视频触发行号",
    "TV_TRIGGER_POLARITY": "视频触发极性",
    "RUNT_HIGH_THRESHOLD": "欠幅脉冲高阈值",
    "RUNT_LOW_THRESHOLD": "欠幅脉冲低阈值",
    "RUNT_POLARITY": "欠幅脉冲极性",
    "GLITCH_WIDTH": "毛刺宽度",
    "GLITCH_POLARITY": "毛刺极性",
    "GLITCH_CONDITION": "毛刺触发条件",
    "WIDTH_LOW_THRESHOLD": "脉宽下限",
    "WIDTH_HIGH_THRESHOLD": "脉宽上限",
    "WIDTH_POLARITY": "脉宽触发极性",
    "WIDTH_CONDITION": "脉宽触发条件",
    "AC_LINE_TRIGGER_SLOPE": "交流电源触发边沿",
    "NUM_ENVELOPES": "包络次数",
    "MEAS_HIGH_REF": "测量高参考值",
    "MEAS_LOW_REF": "测量低参考值",
    "MEAS_MID_REF": "测量中参考值",
    "TRIGGER_MODIFIER": "触发修饰方式",
    "NUM_AVERAGES": "平均次数",
    "SAMPLE_MODE": "采样模式",
    "INITIATE_CONTINUOUS": "连续采集",
    "PROBE_SENSE_VALUE": "探头识别衰减值",
    "INTERPOLATION": "插值方式",
    # IviDmm
    "FUNCTION": "测量功能",
    "RANGE": "量程",
    "RESOLUTION_ABSOLUTE": "绝对分辨率",
    "TRIGGER_DELAY": "触发延时",
    "AC_MIN_FREQ": "交流测量最低频率",
    "AC_MAX_FREQ": "交流测量最高频率",
    "FREQ_VOLTAGE_RANGE": "测频电压量程",
    "TEMP_TRANSDUCER_TYPE": "温度传感器类型",
    "TEMP_TC_TYPE": "热电偶类型",
    "TEMP_TC_REF_JUNC_TYPE": "热电偶参考端类型",
    "TEMP_TC_FIXED_REF_JUNC": "热电偶固定参考端温度",
    "TEMP_RTD_ALPHA": "热电阻温度系数",
    "TEMP_RTD_RES": "热电阻参考电阻",
    "TEMP_THERMISTOR_RES": "热敏电阻阻值",
    "SAMPLE_COUNT": "每次触发采样数",
    "SAMPLE_TRIGGER": "采样触发源",
    "SAMPLE_INTERVAL": "采样间隔",
    "TRIGGER_COUNT": "触发次数",
    "MEAS_COMPLETE_DEST": "测量完成信号目标",
    "APERTURE_TIME": "采样孔径时间",
    "APERTURE_TIME_UNITS": "孔径时间单位",
    "AUTO_RANGE_VALUE": "自动量程实际值",
    "AUTO_ZERO": "自动调零",
    "POWERLINE_FREQ": "电网频率",
    # IviFgen
    "OUTPUT_MODE": "输出模式",
    "REF_CLOCK_SOURCE": "参考时钟源",
    "OUTPUT_ENABLED": "输出启用",
    "OUTPUT_IMPEDANCE": "输出阻抗",
    "OPERATION_MODE": "运行模式",
    "SAMPLE_CLOCK_SOURCE": "采样时钟源",
    "SAMPLE_CLOCK_OUTPUT_ENABLED": "采样时钟输出启用",
    "TERMINAL_CONFIGURATION": "输出端子配置",
    "FUNC_WAVEFORM": "标准波形",
    "FUNC_AMPLITUDE": "标准波幅度",
    "FUNC_DC_OFFSET": "标准波直流偏置",
    "FUNC_FREQUENCY": "标准波频率",
    "FUNC_START_PHASE": "标准波起始相位",
    "FUNC_DUTY_CYCLE_HIGH": "方波高电平占空比",
    "ARB_WAVEFORM_HANDLE": "任意波形句柄",
    "ARB_GAIN": "任意波增益",
    "ARB_OFFSET": "任意波偏置",
    "ARB_SAMPLE_RATE": "任意波采样率",
    "MAX_NUM_WAVEFORMS": "最大波形数",
    "WAVEFORM_QUANTUM": "波形点数步长",
    "MIN_WAVEFORM_SIZE": "波形最少点数",
    "MAX_WAVEFORM_SIZE": "波形最多点数",
    "ARB_FREQUENCY": "任意波频率",
    "ARB_SEQUENCE_HANDLE": "任意波序列句柄",
    "MAX_NUM_SEQUENCES": "最大序列数",
    "MIN_SEQUENCE_LENGTH": "最小序列长度",
    "MAX_SEQUENCE_LENGTH": "最大序列长度",
    "MAX_LOOP_COUNT": "最大循环次数",
    "MIN_WAVEFORM_SIZE64": "波形最少点数（64位）",
    "MAX_WAVEFORM_SIZE64": "波形最多点数（64位）",
    "BINARY_ALIGNMENT": "二进制对齐方式",
    "SAMPLE_BIT_RESOLUTION": "采样位分辨率",
    "OUTPUT_DATA_MASK": "输出数据掩码",
    "SEQUENCE_DEPTH_MAX": "最大序列嵌套深度",
    "INTERNAL_TRIGGER_RATE": "内部触发速率",
    "START_TRIGGER_DELAY": "启动触发延时",
    "START_TRIGGER_SLOPE": "启动触发边沿",
    "START_TRIGGER_SOURCE": "启动触发源",
    "START_TRIGGER_THRESHOLD": "启动触发阈值",
    "STOP_TRIGGER_DELAY": "停止触发延时",
    "STOP_TRIGGER_SLOPE": "停止触发边沿",
    "STOP_TRIGGER_SOURCE": "停止触发源",
    "STOP_TRIGGER_THRESHOLD": "停止触发阈值",
    "HOLD_TRIGGER_DELAY": "暂停触发延时",
    "HOLD_TRIGGER_SLOPE": "暂停触发边沿",
    "HOLD_TRIGGER_SOURCE": "暂停触发源",
    "HOLD_TRIGGER_THRESHOLD": "暂停触发阈值",
    "BURST_COUNT": "突发周期数",
    "RESUME_TRIGGER_DELAY": "恢复触发延时",
    "RESUME_TRIGGER_SLOPE": "恢复触发边沿",
    "RESUME_TRIGGER_SOURCE": "恢复触发源",
    "RESUME_TRIGGER_THRESHOLD": "恢复触发阈值",
    "ADVANCE_TRIGGER_DELAY": "步进触发延时",
    "ADVANCE_TRIGGER_SLOPE": "步进触发边沿",
    "ADVANCE_TRIGGER_SOURCE": "步进触发源",
    "ADVANCE_TRIGGER_THRESHOLD": "步进触发阈值",
    "AM_ENABLED": "调幅启用",
    "AM_SOURCE": "调幅源",
    "AM_INTERNAL_DEPTH": "内部调幅深度",
    "AM_INTERNAL_WAVEFORM": "内部调幅波形",
    "AM_INTERNAL_FREQUENCY": "内部调幅频率",
    "FM_ENABLED": "调频启用",
    "FM_SOURCE": "调频源",
    "FM_INTERNAL_DEVIATION": "内部调频频偏",
    "FM_INTERNAL_WAVEFORM": "内部调频波形",
    "FM_INTERNAL_FREQUENCY": "内部调频频率",
    "DATAMARKER_AMPLITUDE": "数据标记幅度",
    "DATAMARKER_BIT_POSITION": "数据标记位位置",
    "DATAMARKER_COUNT": "数据标记数量",
    "DATAMARKER_DELAY": "数据标记延时",
    "DATAMARKER_DESTINATION": "数据标记输出目标",
    "DATAMARKER_POLARITY": "数据标记极性",
    "DATAMARKER_SOURCE_CHANNEL": "数据标记源通道",
    "SPARSEMARKER_AMPLITUDE": "稀疏标记幅度",
    "SPARSEMARKER_COUNT": "稀疏标记数量",
    "SPARSEMARKER_DELAY": "稀疏标记延时",
    "SPARSEMARKER_DESTINATION": "稀疏标记输出目标",
    "SPARSEMARKER_POLARITY": "稀疏标记极性",
    "SPARSEMARKER_WFMHANDLE": "稀疏标记波形句柄",
    # IviDCPwr
    "VOLTAGE_LEVEL": "设定电压",
    "OVP_ENABLED": "过压保护启用",
    "OVP_LIMIT": "过压保护阈值",
    "CURRENT_LIMIT_BEHAVIOR": "限流方式",
    "CURRENT_LIMIT": "电流限值",
    "TRIGGERED_CURRENT_LIMIT": "触发后电流限值",
    "TRIGGERED_VOLTAGE_LEVEL": "触发后电压",
    # IviACPwr
    "FREQUENCY": "频率",
    "NUM_PHASES": "物理相数",
    "WAVEFORM": "输出波形",
    "OUTPUT_PHASE_COUNT": "输出相数量",
    "NUM_VOLTAGE_RANGES": "电压量程数",
    "VOLTAGE_RANGE": "电压量程",
    "NUM_FREQUENCY_RANGES": "频率量程数",
    "FREQUENCY_RANGE": "频率量程",
    "PHASE_ANGLE": "相角",
    "EXTERNAL_SYNC_ENABLED": "外部同步启用",
    "EXTERNAL_SYNC_PHASE_OFFSET": "外部同步相位偏移",
    "EXTERNAL_SYNC_LOCKED": "外部同步锁定",
    "CURRENT_PROTECTION_THRESHOLD": "过流保护阈值",
    "CURRENT_PROTECTION_DELAY": "过流保护延时",
    "CURRENT_PROTECTION_ENABLED": "过流保护启用",
    "CURRENT_PROTECTION_TRIPPED": "过流保护已触发",
    "UNDER_VOLTAGE_PROTECTION_LIMIT": "欠压保护阈值",
    "OVER_VOLTAGE_PROTECTION_LIMIT": "过压保护阈值",
    "OVER_VOLTAGE_PROTECTION_ENABLED": "过压保护启用",
    "UNDER_VOLTAGE_PROTECTION_ENABLED": "欠压保护启用",
    "VOLTAGE_PROTECTION_TRIPPED": "电压保护已触发",
    "NUM_WAVEFORMS_MAX": "最大波形数",
    "NUM_OPTIMAL_DATA_POINTS": "最佳数据点数",
    "FIXED_WAVEFORM_COUNT": "固定波形数",
    "USER_WAVEFORM_COUNT": "用户波形数",
    "AVAILABLE_WAVEFORM_COUNT": "可用波形数",
    "OUTPUT_IMPEDANCE_ENABLED": "输出阻抗模拟启用",
    "OUTPUT_IMPEDANCE_RESISTIVE": "输出阻抗电阻分量",
    "OUTPUT_IMPEDANCE_INDUCTIVE": "输出阻抗电感分量",
    "DC_MODE": "直流模式",
    "DC_VOLTAGE_LEVEL": "直流电压",
    "DC_RANGE_MIN": "直流量程下限",
    "DC_RANGE_MAX": "直流量程上限",
    "DC_NUM_RANGES": "直流量程数",
    "VOLTAGE_RAMP_BUSY": "电压斜坡运行中",
    "CURRENT_RAMP_BUSY": "电流斜坡运行中",
    "FREQUENCY_RAMP_BUSY": "频率斜坡运行中",
    # IviSwtch
    "IS_SOURCE_CHANNEL": "信号源通道",
    "IS_DEBOUNCED": "已消抖",
    "IS_CONFIGURATION_CHANNEL": "配置通道",
    "SETTLING_TIME": "稳定时间",
    "BANDWIDTH": "带宽",
    "MAX_DC_VOLTAGE": "最大直流电压",
    "MAX_AC_VOLTAGE": "最大交流电压",
    "MAX_SWITCHING_DC_CURRENT": "最大切换直流电流",
    "MAX_SWITCHING_AC_CURRENT": "最大切换交流电流",
    "MAX_CARRY_DC_CURRENT": "最大承载直流电流",
    "MAX_CARRY_AC_CURRENT": "最大承载交流电流",
    "MAX_SWITCHING_DC_POWER": "最大切换直流功率",
    "MAX_SWITCHING_AC_POWER": "最大切换交流视在功率",
    "MAX_CARRY_DC_POWER": "最大承载直流功率",
    "MAX_CARRY_AC_POWER": "最大承载交流视在功率",
    "CHARACTERISTIC_IMPEDANCE": "特性阻抗",
    "WIRE_MODE": "接线模式",
    "NUM_OF_ROWS": "行数",
    "NUM_OF_COLUMNS": "列数",
    "SCAN_LIST": "扫描列表",
    "SCAN_MODE": "扫描模式",
    "TRIGGER_INPUT": "触发输入",
    "SCAN_ADVANCED_OUTPUT": "扫描步进完成输出",
    "IS_SCANNING": "扫描中",
    "SCAN_DELAY": "扫描延时",
    "CONTINUOUS_SCAN": "连续扫描",
    # IviPwrMeter
    "AVERAGING_AUTO_ENABLED": "自动平均",
    "CORRECTION_FREQUENCY": "校正频率",
    "OFFSET": "功率偏置",
    "RANGE_AUTO_ENABLED": "自动量程",
    "UNITS": "功率单位",
    "RANGE_LOWER": "量程下限",
    "RANGE_UPPER": "量程上限",
    "INTERNAL_TRIGGER_EVENT_SOURCE": "内部触发事件源",
    "INTERNAL_TRIGGER_LEVEL": "内部触发电平",
    "INTERNAL_TRIGGER_SLOPE": "内部触发边沿",
    "AVERAGING_COUNT": "平均次数",
    "DUTY_CYCLE_CORRECTION": "占空比校正值",
    "DUTY_CYCLE_CORRECTION_ENABLED": "占空比校正启用",
    "REF_OSCILLATOR_ENABLED": "参考振荡器启用",
    "REF_OSCILLATOR_FREQUENCY": "参考振荡器频率",
    "REF_OSCILLATOR_LEVEL": "参考振荡器电平",
    # IviSpecAn
    "AMPLITUDE_UNITS": "幅度单位",
    "ATTENUATION": "输入衰减",
    "ATTENUATION_AUTO": "自动衰减",
    "DETECTOR_TYPE": "检波器类型",
    "DETECTOR_TYPE_AUTO": "自动检波器类型",
    "FREQUENCY_START": "起始频率",
    "FREQUENCY_STOP": "终止频率",
    "FREQUENCY_OFFSET": "频率偏置",
    "NUMBER_OF_SWEEPS": "扫描次数",
    "REFERENCE_LEVEL": "参考电平",
    "REFERENCE_LEVEL_OFFSET": "参考电平偏置",
    "RESOLUTION_BANDWIDTH": "分辨率带宽",
    "RESOLUTION_BANDWIDTH_AUTO": "自动分辨率带宽",
    "SWEEP_MODE_CONTINUOUS": "连续扫描",
    "SWEEP_TIME": "扫描时间",
    "SWEEP_TIME_AUTO": "自动扫描时间",
    "TRACE_COUNT": "迹线数",
    "TRACE_SIZE": "迹线点数",
    "TRACE_TYPE": "迹线类型",
    "VERTICAL_SCALE": "垂直刻度",
    "VIDEO_BANDWIDTH": "视频带宽",
    "VIDEO_BANDWIDTH_AUTO": "自动视频带宽",
    "ACTIVE_MARKER": "当前标记",
    "MARKER_AMPLITUDE": "标记幅度",
    "MARKER_COUNT": "标记数量",
    "MARKER_ENABLED": "标记启用",
    "MARKER_FREQUENCY_COUNTER_ENABLED": "标记频率计启用",
    "MARKER_FREQUENCY_COUNTER_RESOLUTION": "标记频率计分辨率",
    "MARKER_POSITION": "标记位置",
    "MARKER_THRESHOLD": "标记阈值",
    "MARKER_TRACE": "标记关联迹线",
    "PEAK_EXCURSION": "峰值搜索偏移量",
    "SIGNAL_TRACK_ENABLED": "信号跟踪启用",
    "EXTERNAL_TRIGGER_LEVEL": "外部触发电平",
    "EXTERNAL_TRIGGER_SLOPE": "外部触发边沿",
    "VIDEO_TRIGGER_LEVEL": "视频触发电平",
    "VIDEO_TRIGGER_SLOPE": "视频触发边沿",
    "NUMBER_OF_DIVISIONS": "刻度格数",
    "UNITS_PER_DIVISION": "每格刻度",
    "MARKER_TYPE": "标记类型",
    "REFERENCE_MARKER_AMPLITUDE": "参考标记幅度",
    "REFERENCE_MARKER_POSITION": "参考标记位置",
    "EXTERNAL_MIXER_AVERAGE_CONVERSION_LOSS": "外部混频器平均变频损耗",
    "EXTERNAL_MIXER_BIAS": "外部混频器偏置电流",
    "EXTERNAL_MIXER_BIAS_ENABLED": "外部混频器偏置启用",
    "EXTERNAL_MIXER_BIAS_LIMIT": "外部混频器偏置电流限值",
    "EXTERNAL_MIXER_CONVERSION_LOSS_TABLE_ENABLED": "外部混频器变频损耗表启用",
    "EXTERNAL_MIXER_ENABLED": "外部混频器启用",
    "EXTERNAL_MIXER_HARMONIC": "外部混频器谐波次数",
    "EXTERNAL_MIXER_NUMBER_OF_PORTS": "外部混频器端口数",
    # IviRFSigGen
    "POWER_LEVEL": "输出功率",
    "ALC_ENABLED": "自动电平控制启用",
    "AM_SCALING": "调幅标度",
    "AM_EXTERNAL_COUPLING": "调幅外部耦合",
    "AM_NOMINAL_VOLTAGE": "调幅标称电压",
    "AM_DEPTH": "调幅深度",
    "FM_EXTERNAL_COUPLING": "调频外部耦合",
    "FM_NOMINAL_VOLTAGE": "调频标称电压",
    "FM_DEVIATION": "调频频偏",
    "PM_ENABLED": "调相启用",
    "PM_SOURCE": "调相源",
    "PM_EXTERNAL_COUPLING": "调相外部耦合",
    "PM_NOMINAL_VOLTAGE": "调相标称电压",
    "PM_DEVIATION": "调相相偏",
    "ANALOG_MODULATION_SOURCE_COUNT": "模拟调制源数量",
    "PULSE_MODULATION_ENABLED": "脉冲调制启用",
    "PULSE_MODULATION_SOURCE": "脉冲调制源",
    "PULSE_MODULATION_EXTERNAL_POLARITY": "脉冲调制外部极性",
    "ACTIVE_LF_GENERATOR": "当前低频发生器",
    "LF_GENERATOR_COUNT": "低频发生器数量",
    "LF_GENERATOR_FREQUENCY": "低频发生器频率",
    "LF_GENERATOR_WAVEFORM": "低频发生器波形",
    "LF_GENERATOR_OUTPUT_AMPLITUDE": "低频发生器输出幅度",
    "LF_GENERATOR_OUTPUT_ENABLED": "低频发生器输出启用",
    "PULSE_INTERNAL_TRIGGER_PERIOD": "脉冲内部触发周期",
    "PULSE_WIDTH": "脉冲宽度",
    "PULSE_GATING_ENABLED": "脉冲门控启用",
    "PULSE_TRIGGER_SOURCE": "脉冲触发源",
    "PULSE_EXTERNAL_TRIGGER_SLOPE": "脉冲外部触发边沿",
    "PULSE_EXTERNAL_TRIGGER_DELAY": "脉冲外部触发延时",
    "PULSE_DOUBLE_ENABLED": "双脉冲启用",
    "PULSE_DOUBLE_DELAY": "双脉冲延时",
    "PULSE_OUTPUT_POLARITY": "脉冲输出极性",
    "PULSE_OUTPUT_ENABLED": "脉冲输出启用",
    "SWEEP_MODE": "扫描模式",
    "SWEEP_TRIGGER_SOURCE": "扫描触发源",
    "FREQUENCY_SWEEP_START": "扫频起始频率",
    "FREQUENCY_SWEEP_STOP": "扫频终止频率",
    "FREQUENCY_SWEEP_TIME": "扫频时间",
    "POWER_SWEEP_START": "功率扫描起点",
    "POWER_SWEEP_STOP": "功率扫描终点",
    "POWER_SWEEP_TIME": "功率扫描时间",
    "FREQUENCY_STEP_START": "步进起始频率",
    "FREQUENCY_STEP_STOP": "步进终止频率",
    "FREQUENCY_STEP_SCALING": "频率步进标度",
    "FREQUENCY_STEP_SIZE": "频率步长",
    "FREQUENCY_STEP_SINGLE_STEP_ENABLED": "频率单步启用",
    "FREQUENCY_STEP_DWELL": "频率步进驻留时间",
    "POWER_STEP_START": "步进起始功率",
    "POWER_STEP_STOP": "步进终止功率",
    "POWER_STEP_SIZE": "功率步长",
    "POWER_STEP_SINGLE_STEP_ENABLED": "功率单步启用",
    "POWER_STEP_DWELL": "功率步进驻留时间",
    "LIST_SELECTED_NAME": "所选列表名称",
    "LIST_SINGLE_STEP_ENABLED": "列表单步启用",
    "LIST_DWELL": "列表驻留时间",
    "ALC_SOURCE": "自动电平控制源",
    "ALC_BANDWIDTH": "自动电平控制带宽",
    "REFERENCE_OSCILLATOR_SOURCE": "参考振荡器源",
    "REFERENCE_OSCILLATOR_EXTERNAL_FREQUENCY": "外部参考振荡器频率",
    "IQ_ENABLED": "IQ调制启用",
    "IQ_NOMINAL_VOLTAGE": "IQ标称电压",
    "IQ_SOURCE": "IQ信号源",
    "IQ_SWAP_ENABLED": "IQ互换启用",
    "IQ_IMPAIRMENT_ENABLED": "IQ失真模拟启用",
    "IQ_I_OFFSET": "I路偏置",
    "IQ_Q_OFFSET": "Q路偏置",
    "IQ_RATIO": "IQ增益不平衡",
    "IQ_SKEW": "IQ相位偏差",
    "ARB_SELECTED_WAVEFORM": "所选任意波形",
    "ARB_CLOCK_FREQUENCY": "任意波时钟频率",
    "ARB_FILTER_FREQUENCY": "任意波滤波器频率",
    "ARB_MAX_NUMBER_WAVEFORMS": "最大任意波形数",
    "ARB_WAVEFORM_QUANTUM": "任意波点数步长",
    "ARB_WAVEFORM_SIZE_MIN": "任意波形最少点数",
    "ARB_WAVEFORM_SIZE_MAX": "任意波形最多点数",
    "ARB_TRIGGER_SOURCE": "任意波触发源",
    "ARB_EXTERNAL_TRIGGER_SLOPE": "任意波外部触发边沿",
    "DIGITAL_MODULATION_BASE_STANDARD_COUNT": "数字调制标准数",
    "DIGITAL_MODULATION_BASE_SELECTED_STANDARD": "所选数字调制标准",
    "DIGITAL_MODULATION_BASE_DATA_SOURCE": "数字调制数据源",
    "DIGITAL_MODULATION_BASE_PRBS_TYPE": "伪随机比特序列类型",
    "DIGITAL_MODULATION_BASE_SELECTED_BIT_SEQUENCE": "所选比特序列",
    "DIGITAL_MODULATION_BASE_CLOCK_SOURCE": "数字调制时钟源",
    "DIGITAL_MODULATION_BASE_EXTERNAL_CLOCK_TYPE": "数字调制外部时钟类型",
    "CDMA_STANDARD_COUNT": "CDMA标准数",
    "CDMA_SELECTED_STANDARD": "所选CDMA标准",
    "CDMA_TRIGGER_SOURCE": "CDMA触发源",
    "CDMA_EXTERNAL_TRIGGER_SLOPE": "CDMA外部触发边沿",
    "CDMA_TEST_MODEL_COUNT": "CDMA测试模型数",
    "CDMA_SELECTED_TEST_MODEL": "所选CDMA测试模型",
    "CDMA_CLOCK_SOURCE": "CDMA时钟源",
    "TDMA_STANDARD_COUNT": "TDMA标准数",
    "TDMA_SELECTED_STANDARD": "所选TDMA标准",
    "TDMA_TRIGGER_SOURCE": "TDMA触发源",
    "TDMA_EXTERNAL_TRIGGER_SLOPE": "TDMA外部触发边沿",
    "TDMA_FRAME_COUNT": "TDMA帧数",
    "TDMA_SELECTED_FRAME": "所选TDMA帧",
    "TDMA_CLOCK_SOURCE": "TDMA时钟源",
    "TDMA_EXTERNAL_CLOCK_TYPE": "TDMA外部时钟类型",
    # IviCounter
    "MEASUREMENT_FUNCTION": "测量功能",
    "IMPEDANCE": "输入阻抗",
    "COUPLING": "输入耦合",
    "CHANNEL_LEVEL": "通道电平",
    "CHANNEL_HYSTERESIS": "通道迟滞",
    "CHANNEL_SLOPE": "通道边沿",
    "FILTER_ENABLED": "滤波器启用",
    "FREQUENCY_CHANNEL": "测频通道",
    "FREQUENCY_ESTIMATE": "预估频率",
    "FREQUENCY_RESOLUTION": "频率分辨率",
    "FREQUENCY_APERTURE_TIME": "频率测量孔径时间",
    "FREQUENCY_ESTIMATE_AUTO": "自动预估频率",
    "FREQUENCY_RESOLUTION_AUTO": "自动频率分辨率",
    "PERIOD_CHANNEL": "周期测量通道",
    "PERIOD_ESTIMATE": "预估周期",
    "PERIOD_RESOLUTION": "周期分辨率",
    "PERIOD_APERTURE_TIME": "周期测量孔径时间",
    "PULSE_WIDTH_CHANNEL": "脉宽测量通道",
    "PULSE_WIDTH_ESTIMATE": "预估脉宽",
    "PULSE_WIDTH_RESOLUTION": "脉宽分辨率",
    "DUTY_CYCLE_CHANNEL": "占空比测量通道",
    "DUTY_CYCLE_FREQUENCY_ESTIMATE": "占空比测量预估频率",
    "DUTY_CYCLE_RESOLUTION": "占空比分辨率",
    "EDGE_TIME_CHANNEL": "边沿时间测量通道",
    "EDGE_TIME_REFERENCE_TYPE": "边沿时间参考类型",
    "EDGE_TIME_ESTIMATE": "预估边沿时间",
    "EDGE_TIME_RESOLUTION": "边沿时间分辨率",
    "EDGE_TIME_HIGH_REFERENCE": "边沿时间高参考值",
    "EDGE_TIME_LOW_REFERENCE": "边沿时间低参考值",
    "FREQUENCY_RATIO_NUMERATOR_CHANNEL": "频率比分子通道",
    "FREQUENCY_RATIO_DENOMINATOR_CHANNEL": "频率比分母通道",
    "FREQUENCY_RATIO_NUMERATOR_FREQUENCY_ESTIMATE": "频率比分子预估频率",
    "FREQUENCY_RATIO_ESTIMATE": "预估频率比",
    "FREQUENCY_RATIO_RESOLUTION": "频率比分辨率",
    "TIME_INTERVAL_START_CHANNEL": "时间间隔起始通道",
    "TIME_INTERVAL_STOP_CHANNEL": "时间间隔停止通道",
    "TIME_INTERVAL_ESTIMATE": "预估时间间隔",
    "TIME_INTERVAL_RESOLUTION": "时间间隔分辨率",
    "PHASE_INPUT_CHANNEL": "相位输入通道",
    "PHASE_REFERENCE_CHANNEL": "相位参考通道",
    "PHASE_FREQUENCY_ESTIMATE": "相位测量预估频率",
    "PHASE_RESOLUTION": "相位分辨率",
    "CONTINUOUS_TOTALIZE_CHANNEL": "连续累计计数通道",
    "GATED_TOTALIZE_CHANNEL": "门控累计计数通道",
    "GATED_TOTALIZE_GATE_SOURCE": "门控累计计数门源",
    "GATED_TOTALIZE_GATE_SLOPE": "门控累计计数门边沿",
    "TIMED_TOTALIZE_CHANNEL": "定时累计计数通道",
    "TIMED_TOTALIZE_GATE_TIME": "定时累计计数门时间",
    "START_ARM_TYPE": "开始预备类型",
    "EXTERNAL_START_ARM_SOURCE": "外部开始预备源",
    "EXTERNAL_START_ARM_LEVEL": "外部开始预备电平",
    "EXTERNAL_START_ARM_SLOPE": "外部开始预备边沿",
    "EXTERNAL_START_ARM_DELAY": "外部开始预备延时",
    "STOP_ARM_TYPE": "停止预备类型",
    "EXTERNAL_STOP_ARM_SOURCE": "外部停止预备源",
    "EXTERNAL_STOP_ARM_LEVEL": "外部停止预备电平",
    "EXTERNAL_STOP_ARM_SLOPE": "外部停止预备边沿",
    "EXTERNAL_STOP_ARM_DELAY": "外部停止预备延时",
    "FILTER_MINIMUM_FREQUENCY": "滤波器最低频率",
    "FILTER_MAXIMUM_FREQUENCY": "滤波器最高频率",
    "TIME_INTERVAL_STOP_HOLDOFF": "停止事件释抑时间",
    "VOLTAGE_CHANNEL": "电压测量通道",
    "VOLTAGE_ESTIMATE": "预估电压",
    "VOLTAGE_RESOLUTION": "电压分辨率",
    # IviDownconverter
    "IF_OUTPUT_COUNT": "中频输出数量",
    "RF_INPUT_FREQUENCY": "射频输入频率",
    "RF_INPUT_COUPLING": "射频输入耦合",
    "RF_INPUT_COUNT": "射频输入数量",
    "ACTIVE_RF_INPUT": "当前射频输入",
    "ACTIVE_IF_OUTPUT": "当前中频输出",
    "IF_OUTPUT_FREQUENCY": "中频输出频率",
    "IF_OUTPUT_ENABLED": "中频输出启用",
    "IF_OUTPUT_GAIN": "中频输出增益",
    "RF_INPUT_ATTENUATION": "射频输入衰减",
    "RF_INPUT_CORRECTIONS_ENABLED": "射频输入校正启用",
    "IS_SETTLED": "已稳定",
    "EXTERNAL_LO_ENABLED": "外部本振启用",
    "EXTERNAL_LO_FREQUENCY": "外部本振频率",
    "BYPASS": "旁路",
    "EXTERNAL_MIXER_BIAS_LEVEL": "外部混频器偏置电流",
    "FREQUENCY_SWEEP_TRIGGER_SOURCE": "扫频触发源",
    "FREQUENCY_SWEEP_MODE": "扫频模式",
    "IS_SWEEPING": "扫描中",
    "FREQUENCY_SWEEP_LIST_SELECTED_NAME": "所选扫频列表名称",
    "FREQUENCY_SWEEP_LIST_DWELL": "扫频列表驻留时间",
    "FREQUENCY_SWEEP_LIST_SINGLE_STEP_ENABLED": "扫频列表单步启用",
    "NUM_BANDS": "频段数",
    "IF_OUTPUT_FILTER_BANDWIDTH": "中频输出滤波器带宽",
    "PRESELECTOR_ENABLED": "预选器启用",
    "IF_OUTPUT_VIDEO_DETECTOR_BANDWIDTH": "中频输出视频检波器带宽",
    "REFERENCE_OSCILLATOR_OUTPUT_ENABLED": "参考振荡器输出启用",
    # IviUpconverter
    "ACTIVE_IF_INPUT": "当前中频输入",
    "ACTIVE_RF_OUTPUT": "当前射频输出",
    "AUTO_CORRECTIONS_ENABLED": "自动校正启用",
    "IF_INPUT_ATTENUATION": "中频输入衰减",
    "IF_INPUT_COUNT": "中频输入数量",
    "IF_INPUT_COUPLING": "中频输入耦合",
    "IF_INPUT_FREQUENCY": "中频输入频率",
    "IS_READY": "已就绪",
    "RF_OUTPUT_BANDWIDTH": "射频输出带宽",
    "RF_OUTPUT_COUNT": "射频输出数量",
    "RF_OUTPUT_ENABLED": "射频输出启用",
    "RF_OUTPUT_FREQUENCY": "射频输出频率",
    "RF_OUTPUT_GAIN": "射频输出增益",
    "RF_OUTPUT_LEVEL": "射频输出电平",
    "RF_OUTPUT_READY_TRIGGER": "射频输出就绪触发",
    "GAIN_SWEEP_START": "增益扫描起点",
    "GAIN_SWEEP_STOP": "增益扫描终点",
    "GAIN_SWEEP_TIME": "增益扫描时间",
    "GAIN_STEP_DWELL": "增益步进驻留时间",
    "GAIN_STEP_SINGLE_STEP_ENABLED": "增益单步启用",
    "GAIN_STEP_SIZE": "增益步长",
    "GAIN_STEP_START": "步进起始增益",
    "GAIN_STEP_STOP": "步进终止增益",
    "ATTENUATOR_HOLD_ENABLED": "衰减器保持启用",
    "IQ_IMPAIRMENT_I_OFFSET": "I路偏置",
    "IQ_IMPAIRMENT_Q_OFFSET": "Q路偏置",
    "IQ_IMPAIRMENT_RATIO": "IQ增益不平衡",
    "IQ_IMPAIRMENT_SKEW": "IQ相位偏差",
    # IviDigitizer
    "ACTIVE_TRIGGER_SOURCE": "当前触发源",
    "INPUT_CONNECTOR_SELECTION": "输入连接器选择",
    "IS_IDLE": "空闲状态",
    "IS_MEASURING": "测量状态",
    "IS_WAITING_FOR_ARM": "等待预备状态",
    "IS_WAITING_FOR_TRIGGER": "等待触发状态",
    "MAX_FIRST_VALID_POINT_VAL": "首个有效点索引上限",
    "MAX_SAMPLES_PER_CHANNEL": "每通道最大采样点数",
    "MIN_RECORD_SIZE": "最小记录长度",
    "NUM_ACQUIRED_RECORDS": "已采集记录数",
    "NUM_RECORDS_TO_ACQUIRE": "待采集记录数",
    "RECORD_SIZE": "记录长度",
    "SAMPLE_RATE": "采样率",
    "TRIGGER_HYSTERESIS": "触发迟滞",
    "TRIGGER_OUTPUT_ENABLED": "触发输出启用",
    "TRIGGER_SOURCE_COUNT": "触发源数量",
    "BOARD_TEMPERATURE": "板卡温度",
    "TEMPERATURE_UNITS": "温度单位",
    "INPUT_FILTER_BYPASS": "输入滤波器旁路",
    "INPUT_FILTER_MAX_FREQUENCY": "输入滤波器最高频率",
    "INPUT_FILTER_MIN_FREQUENCY": "输入滤波器最低频率",
    "CHANNEL_TEMPERATURE": "通道温度",
    "TIME_INTERLEAVED_CHANNEL_LIST": "时间交织通道列表",
    "TIME_INTERLEAVED_CHANNEL_LIST_AUTO": "自动时间交织通道列表",
    "DATA_INTERLEAVED_CHANNEL_LIST": "数据交织通道列表",
    "SAMPLE_CLOCK_EXTERNAL_DIVIDER": "外部采样时钟分频系数",
    "SAMPLE_CLOCK_EXTERNAL_FREQUENCY": "外部采样时钟频率",
    "DOWNCONVERSION_ENABLED": "下变频启用",
    "DOWNCONVERSION_CENTER_FREQUENCY": "下变频中心频率",
    "DOWNCONVERSION_IQ_INTERLEAVED": "下变频IQ交织",
    "ACTIVE_ARM_SOURCE": "当前预备源",
    "ARM_COUNT": "预备次数",
    "ARM_COUPLING": "预备耦合",
    "ARM_DELAY": "预备延时",
    "ARM_HYSTERESIS": "预备迟滞",
    "ARM_LEVEL": "预备电平",
    "ARM_OUTPUT_ENABLED": "预备输出启用",
    "ARM_SLOPE": "预备边沿",
    "ARM_SOURCE_COUNT": "预备源数量",
    "ARM_TYPE": "预备类型",
    "ARM_SOURCE_LIST": "预备源列表",
    "ARM_SOURCE_OPERATOR": "预备源逻辑运算",
    "GLITCH_ARM_CONDITION": "毛刺预备条件",
    "GLITCH_ARM_POLARITY": "毛刺预备极性",
    "GLITCH_ARM_WIDTH": "毛刺预备宽度",
    "RUNT_ARM_HIGH_THRESHOLD": "欠幅脉冲预备高阈值",
    "RUNT_ARM_LOW_THRESHOLD": "欠幅脉冲预备低阈值",
    "RUNT_ARM_POLARITY": "欠幅脉冲预备极性",
    "TV_ARM_EVENT": "视频预备事件",
    "TV_ARM_LINE_NUMBER": "视频预备行号",
    "TV_ARM_POLARITY": "视频预备极性",
    "TV_ARM_SIGNAL_FORMAT": "视频预备信号制式",
    "WIDTH_ARM_CONDITION": "脉宽预备条件",
    "WIDTH_ARM_HIGH_THRESHOLD": "脉宽预备上限",
    "WIDTH_ARM_LOW_THRESHOLD": "脉宽预备下限",
    "WIDTH_ARM_POLARITY": "脉宽预备极性",
    "WINDOW_ARM_CONDITION": "窗口预备条件",
    "WINDOW_ARM_HIGH_THRESHOLD": "窗口预备高阈值",
    "WINDOW_ARM_LOW_THRESHOLD": "窗口预备低阈值",
    "TRIGGER_SOURCE_LIST": "触发源列表",
    "TRIGGER_SOURCE_OPERATOR": "触发源逻辑运算",
    "PRETRIGGER_SAMPLES": "预触发采样点数",
    "GLITCH_TRIGGER_CONDITION": "毛刺触发条件",
    "GLITCH_TRIGGER_POLARITY": "毛刺触发极性",
    "GLITCH_TRIGGER_WIDTH": "毛刺触发宽度",
    "RUNT_TRIGGER_HIGH_THRESHOLD": "欠幅脉冲触发高阈值",
    "RUNT_TRIGGER_LOW_THRESHOLD": "欠幅脉冲触发低阈值",
    "RUNT_TRIGGER_POLARITY": "欠幅脉冲触发极性",
    "WIDTH_TRIGGER_CONDITION": "脉宽触发条件",
    "WIDTH_TRIGGER_HIGH_THRESHOLD": "脉宽触发上限",
    "WIDTH_TRIGGER_LOW_THRESHOLD": "脉宽触发下限",
    "WIDTH_TRIGGER_POLARITY": "脉宽触发极性",
    "WINDOW_TRIGGER_CONDITION": "窗口触发条件",
    "WINDOW_TRIGGER_HIGH_THRESHOLD": "窗口触发高阈值",
    "WINDOW_TRIGGER_LOW_THRESHOLD": "窗口触发低阈值",
}


def pdf_attributes(pages):
    for page_index, text in enumerate(pages):
        if "Acces" not in text or "_ATTR_" not in text:
            continue
        table = TABLE.findall(re.sub(r"\s+", "", text))
        fields = re.findall(r"IVI[A-Z]+_ATTR_(\w+)", text)
        # 一页多条时，表格和 C 常量的出现顺序一致。后面描述可能再次引用其它属性。
        for key, (kind, access, scope) in zip(fields, table):
            key = ALIASES.get(key, key)
            scope = {"N/A": "", "NA": "", "Channels": "Channel"}.get(scope, scope)
            yield key, (page_index + 1, kind, access == "R/W", scope)


def metadata(name, header, pages):
    by_key = dict(pdf_attributes(pages))
    defs = HEADER.findall(header)
    if not defs or len(defs) != header.count("IVI_CLASS_PUBLIC_ATTR_BASE"):
        raise ValueError(f"{name}: 头文件有未能识别的属性")
    values = constants(name, header)
    rows = []
    for prefix, key, offset, kind, note in defs:
        if prefix != name.upper() or key not in by_key:
            raise ValueError(f"{name}: 无法匹配规范 {prefix}_ATTR_{key}")
        page, pdf_type, writable, scope = by_key[key]
        kind = TYPE_CORRECTIONS.get((name, key), kind)
        if pdf_type.lower() != kind.lower() or (writable and re.search("read-only|R/O", note, re.I)):
            raise ValueError(f"{name}.{key}: 需复核类型或权限")
        row = dict(key=key, id=1250000 + int(offset), type=kind, write=writable, scope=scope,
                   page=page, label=LABELS[key])
        # 选择式重复能力由 ACTIVE_* 属性决定，传入空 repeatedCapName。
        if scope in SELECTORS:
            row.update(scope="", selector=SELECTORS[scope])
        if name == "IviRFSigGen" and key.startswith("LF_GENERATOR_") and not key.endswith("_COUNT"):
            row["selector"] = "ACTIVE_LF_GENERATOR"
        if kind == "Real64":
            unit = units(name, key, pages[page-1])
            if unit:
                row["unit"] = unit
        if kind in ("Int32", "Real64"):
            opts = options(name, key, pages[page-1:page+3], values)
            if opts:
                row["options"] = opts
        rows.append(row)
    return rows


def constants(name, header):
    # 只取简单的数字常量，跳过别名、宏表达式和厂商扩展基数。
    return {key: float(value) if "." in value else int(value)
            for key, value in re.findall(r"^#define\s+" + name.upper() +
                r"_VAL_(\w+)\s+\(\s*(-?\d+(?:\.\d+)?)L?\s*\)", header, re.M)
            if not key.endswith("_BASE")}


def options(name, key, pages, values):
    # 仅作输入建议，具体设备的扩展枚举和值域最终由驱动核验。
    text = pages[0]
    for extra in pages[1:]:
        if re.search(r"\b\d+\.\d+\.\d+\.?\s*[A-Z]", extra) or "_ATTR_" in extra:
            break
        text += "\n" + extra
    if name == "IviPwrMeter":
        if key == "INTERNAL_TRIGGER_SLOPE":
            return [dict(label=k, value=values[k]) for k in ("POSITIVE", "NEGATIVE")]
        if key == "TRIGGER_SOURCE":
            return [dict(label=k, value=v) for k, v in values.items()
                    if re.fullmatch(r"IMMEDIATE|EXTERNAL|INTERNAL|SOFTWARE_TRIG|TTL\d|ECL\d|PXI_STAR|RTSI_\d", k)]
        if key == "UNITS":
            return [dict(label=k, value=values[k]) for k in ("DBM", "DBMV", "DBUV", "WATTS")]
    if key in {"FREQUENCY_STEP_SCALING", "VERTICAL_SCALE", "TERMINAL_CONFIGURATION",
               "PULSE_MODULATION_EXTERNAL_POLARITY", "REFERENCE_OSCILLATOR_SOURCE",
               "DIGITAL_MODULATION_BASE_DATA_SOURCE", "DIGITAL_MODULATION_BASE_PRBS_TYPE",
               "DIGITAL_MODULATION_BASE_CLOCK_SOURCE", "DIGITAL_MODULATION_BASE_EXTERNAL_CLOCK_TYPE",
               "PULSE_EXTERNAL_TRIGGER_SLOPE", "ARB_EXTERNAL_TRIGGER_SLOPE", "CDMA_EXTERNAL_TRIGGER_SLOPE",
               "TDMA_EXTERNAL_TRIGGER_SLOPE", "DATAMARKER_POLARITY", "SPARSEMARKER_POLARITY"}:
        prefix = "MARKER_POLARITY" if key.endswith("MARKER_POLARITY") else key
        return [dict(label=k, value=v) for k, v in values.items() if k.startswith(prefix + "_")]
    if text.count("_ATTR_") > 1:
        return []
    found = re.findall(name.upper() + r"_VAL_([A-Z0-9_]+)", text)
    return [dict(label=label, value=values[label]) for label in dict.fromkeys(found) if label in values]


def units(name, key, text):
    # 量程、分辨率等会随功能切换单位。保留空白或按条件标注，不自动换算。
    fixed = {
        "MAX_INPUT_FREQUENCY": "Hz", "MEAS_HIGH_REF": "%", "MEAS_LOW_REF": "%", "MEAS_MID_REF": "%",
        "TRIGGER_DELAY": "s", "AC_MIN_FREQ": "Hz", "AC_MAX_FREQ": "Hz", "FREQ_VOLTAGE_RANGE": "V",
        "TEMP_RTD_RES": "Ω", "FUNC_DUTY_CYCLE_HIGH": "%", "INTERNAL_TRIGGER_RATE": "Hz",
        "AM_INTERNAL_DEPTH": "%", "VOLTAGE_RANGE": "V", "FREQUENCY_RANGE": "Hz",
        "EXTERNAL_SYNC_PHASE_OFFSET": "°", "DC_VOLTAGE_LEVEL": "V", "DC_RANGE_MIN": "V", "DC_RANGE_MAX": "V",
        "SCAN_DELAY": "s", "DUTY_CYCLE_CORRECTION": "%", "CHANNEL_LEVEL": "V",
        "IQ_I_OFFSET": "%", "IQ_Q_OFFSET": "%", "IQ_RATIO": "%", "IQ_IMPAIRMENT_I_OFFSET": "%",
        "IQ_IMPAIRMENT_Q_OFFSET": "%", "IQ_IMPAIRMENT_RATIO": "%", "AM_NOMINAL_VOLTAGE": "V",
        "INPUT_FILTER_MAX_FREQUENCY": "Hz", "INPUT_FILTER_MIN_FREQUENCY": "Hz",
        "MAX_SWITCHING_AC_POWER": "VA", "MAX_CARRY_AC_POWER": "VA", "SAMPLE_CLOCK_EXTERNAL_DIVIDER": "",
        "FREQUENCY_STEP_SIZE": "", "MARKER_POSITION": "", "REFERENCE_MARKER_POSITION": "",
    }
    if key in fixed:
        return fixed[key]
    if name == "IviSpecAn" and key == "ATTENUATION":
        return "dB"
    text = " ".join(text.split()).split("Description")[-1].split(".NET")[0]
    aliases = {
        "hertz": "Hz", "hz": "Hz", "volts": "V", "volt": "V", "amperes": "A", "amps": "A",
        "seconds": "s", "dbm": "dBm", "db": "dB", "percent": "%", "ohms": "Ω", "watts": "W",
        "degrees celsius": "°C", "degrees": "°", "radians": "rad", "henries": "H", "samples per second": "Sa/s",
    }
    match = re.search(r"(?:units? (?:are|of|is)|in) (" + "|".join(aliases) + r")\b", text.lower())
    return aliases[match[1]] if match else ""


def build(include, folder):
    import pymupdf
    base = (include / "ivi.h").read_text(encoding="latin1")
    for pattern in (r"#define\s+IVI_ATTR_BASE\s+1000000\b",
                    r"#define\s+IVI_CLASS_PUBLIC_ATTR_BASE\s+\(IVI_ATTR_BASE\s*\+\s*250000\)"):
        if not re.search(pattern, base):
            raise ValueError("IVI 类属性基址有变动，请检查头文件")
    result = {}
    standards = json.loads((ROOT / "src/iviStandards.json").read_text(encoding="utf8"))
    for item in standards:
        if not item["id"].startswith("IVI-4."):
            continue
        name = item["title"].split()[0]
        path = include / (name + ".h")
        if not path.exists():
            path = include / (name + "_ni.h")
        pdf = (folder / item["file"]).read_bytes()
        if hashlib.sha256(pdf).hexdigest() != item["sha256"]:
            raise ValueError(f"{name} 官方规范校验失败")
        with pymupdf.open(stream=pdf, filetype="pdf") as doc:
            pages = [unicodedata.normalize("NFKC", page.get_text()) for page in doc]
        rows = metadata(name, path.read_text(encoding="latin1"), pages)
        result[name] = rows
        print(name, len(rows), sum(r["write"] for r in rows), sum("options" in r for r in rows))
    if len(result) != 13:
        raise ValueError("仪器类数量不符")
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--include", type=Path, default=Path("C:/Program Files/IVI Foundation/IVI/Include"))
    parser.add_argument("--specs", type=Path, default=ROOT / ".packaging-cache/ivi-specs")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    data = build(args.include, args.specs)
    destination = ROOT / "engine/ivi_attributes.json"
    if args.check:
        if json.loads(destination.read_text(encoding="utf8")) != data:
            raise SystemExit("属性目录与规范或头文件不符")
    else:
        content = ",\n".join(f'  "{name}": [\n' + ",\n".join(
            "    " + json.dumps(row, ensure_ascii=False) for row in rows) + "\n  ]"
            for name, rows in data.items())
        destination.write_text("{\n" + content + "\n}\n", encoding="utf8", newline="\n")
