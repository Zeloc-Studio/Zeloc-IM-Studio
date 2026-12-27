import type { MessageKey } from './i18n';

export const featureLabels: Record<string, MessageKey> = {
  mode: '模式', output: '输出状态', waveform: '波形', frequency: '频率', amplitude: '幅值', amplitudeUnit: '幅值单位',
  offset: '偏置', phase: '相位', duty: '占空比', symmetry: '对称度', load: '输出负载', reading: '当前测量值',
  voltage: '输出电压', current: '输出电流', setVoltage: '设定电压', currentLimit: '电流限制', regulation: '稳压 / 稳流',
  power: '输出功率', dcVoltageRange: '直流电压量程', acVoltageRange: '交流电压量程', resistanceRange: '电阻量程', dcVoltageNplc: '积分时间',
  resistanceNplc: '积分时间', dcVoltageAutoRange: '自动量程', acVoltageAutoRange: '自动量程', resistanceAutoRange: '自动量程',
  channelDisplay: '通道显示', verticalScale: '垂直档位', channelUnit: '通道单位', coupling: '耦合',
  bandwidthLimit: '带宽限制', inputImpedance: '输入阻抗', probeRatio: '探头倍率', invert: '反相',
  timebaseMode: '时基模式', timebase: '水平时基', timeOffset: '水平偏移', triggerSweep: '触发扫描',
  triggerStatus: '触发状态', acquisitionMode: '采集模式', sampleRate: '采样率',
  range: '量程', nplc: '积分时间', autoZero: '自动调零', buffer: '缓冲采集', trigger: '触发采集',
  triggerSource: '触发源', triggerSlope: '触发斜率', memoryDepth: '存储深度', masterOutput: '总输出',
  ovp: '过压保护', ocp: '过流保护', otp: '过温保护', tracking: '跟踪模式', list: '列表模式', remoteSense: '远端补偿',
  polarity: '输出极性', width: '脉冲宽度', rise: '上升时间', fall: '下降时间', stdev: '噪声标准差',
  bandEnabled: '噪声限带', bandwidth: '噪声带宽', arb: '选择任意波形', arbUpload: '上传任意波形',
  modulation: '调制', sweep: '扫频', burst: '突发',
};
