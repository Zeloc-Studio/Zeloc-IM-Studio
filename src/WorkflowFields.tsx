import {CommunicationFields} from './CommunicationFields';
import {external} from './workflowCommunication';
import { deviceChannels } from './deviceChannels';
import { useLanguage } from './i18n';
import type { MessageKey } from './i18n';
import { outputLimits } from './model';
import type { Device, Kind } from './model';
import type { NodeData, WorkflowNode, WorkflowEdge } from './workflow';
import { summarySources, nodeLabels } from './workflow';
import type { SampleTable } from './analysis';
import { WorkflowActionFields } from './WorkflowActionFields';
import { dataPortLabels } from './workflow';
import { mathDefaults, mathModes } from './workflowMath';
import type { MathMode } from './workflowMath';
import { waves } from './InstrumentPanel';
import { measurements } from './instrumentSettings';

export function WorkflowFields({ data, devices, change, physical, records = [], nodes = [], edges = [] }: { edges?: WorkflowEdge[]; records?: SampleTable[]; nodes?: WorkflowNode[]; physical?: boolean; data: NodeData; devices: Device[]; change: (data: NodeData) => void }) {
  const { t } = useLanguage();
  function edit(field: string, value: string | number | null) {
    if (data.kind === 'measure' && data.mode === '直流电流' && field === 'source' && typeof value === 'string') {
      change({ ...data, source: value, loadOhms: value ? data.loadOhms ?? 100 : undefined });
    } else if (data.kind === 'measure' && field === 'mode' && value === '直流电流' && data.source) {
      change({ ...data, mode: value, loadOhms: data.loadOhms ?? 100 });
    } else change({ ...data, [field]: value });
  }
  function device(label: MessageKey, value: string, field: string, kind?: Kind, optional = false) {
    return <label>{t(label)}<select value={value} onChange={(event) => edit(field, event.target.value)}>
      <option value="">{t(optional ? physical ? '不关联其他仪器' : '独立模拟读数' : '选择仪器')}</option>
      {value && !devices.some((item) => item.id === value && (!kind || item.kind === kind)) &&
        <option value={value} disabled>{t('来源已不可用')} · {value}</option>}
      {devices.filter((item) => !kind || item.kind === kind).map((item) =>
        <option key={item.id} value={item.id}>{item.model} · {item.address}</option>)}
    </select></label>;
  }
  function channel(label: MessageKey, value: string, field: string, deviceId: string) {
    const selected = devices.find((item) => item.id === deviceId);
    const names = selected ? deviceChannels(selected) : [];
    return <label>{t(label)}<select value={value} disabled={!selected} onChange={(event) => edit(field, event.target.value)}>
      {!names.some((name) => name === value) && <option value={value} disabled>{t('来源已不可用')} · {value}</option>}
      {names.map((name) => <option key={name}>{name}</option>)}
    </select></label>;
  }
  function number(label: MessageKey, value: number, field: string, unit = '', min?: number, max?: number, step: number | 'any' = 'any') {
    return <label>{t(label)}{unit && ' (' + unit + ')'}
      <input type="number" className="mono" value={Number.isFinite(value) ? value : ''} min={min} max={max} step={step}
        onChange={(event) => edit(field, event.target.value === '' ? null : event.target.valueAsNumber)} />
    </label>;
  }
  function parameterSource(label: MessageKey, node: Extract<NodeData, { kind: 'output' }>) {
    return <label>{t(label)}<select value={node.useInput ? 'linked' : 'manual'} onChange={(event) => change({ ...node, useInput: event.target.value === 'linked' })}>
      <option value="manual">{t('手动输入')}</option><option value="linked">{t('引用数据连线')}</option>
    </select></label>;
  }
  function outputStatus(node: Extract<NodeData, { kind: 'output' | 'generator' | 'switchOutput' }>) {
    return <label>{t('输出状态')}<select value={String(node.enabled)} onChange={(event) => change({ ...node, enabled: event.target.value === 'true' })}>
      <option value="true">{t('已开启')}</option><option value="false">{t('已关闭')}</option>
    </select></label>;
  }
  function choice(label: MessageKey, field: string, value: string, options: Record<string, MessageKey>) {
    return <label>{t(label)}<select value={value} onChange={e => edit(field, e.target.value)}>
      {Object.entries(options).map(([key, text]) => <option key={key} value={key}>{t(text)}</option>)}
    </select></label>;
  }
  switch (data.kind) {
    case 'action': return <WorkflowActionFields data={data} devices={devices} change={change} physical={!!physical} />;
    case 'parameter': return <>
      <label>{t('参数名称')}<input maxLength={80} value={data.name} onChange={e => edit('name', e.target.value)} /></label>
      {number('参数值', data.value, 'value', data.unit, data.min, data.max)}
      <label>{t('单位')}<input value={data.unit} maxLength={20} onChange={e => edit('unit', e.target.value)} /></label>
      {number('下限', data.min, 'min')}{number('上限', data.max, 'max')}
    </>;
    case 'replay': {
      const table = records.find(r => r.id === data.recordId);
      return <>
        <label>{t('数据记录')}<select value={data.recordId} onChange={e => change({ ...data, recordId: e.target.value, column: 0 })}>
          <option value="">{t('请选择记录')}</option>
          {!table && data.recordId && <option disabled value={data.recordId}>{t('来源已不可用')}</option>}
          {records.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select></label>
        {table && <label>{t('数据列')}<select value={data.column} onChange={e => edit('column', Number(e.target.value))}>
          {table.columns.map((label,i) => <option value={i} key={i}>{label} {table.units?.[i]}</option>)}
        </select></label>}
        <p className="muted">{t('记录按本机编号引用，迁移后请重新选择。')}</p>
      </>;
    }
    case 'combine': return <>
      {choice('运算', 'operation', data.operation, { add: '相加', subtract: '相减', multiply: '相乘', divide: '相除', and: '全部满足', or: '任一满足' })}
      <p className="muted">{t(data.operation === 'and' || data.operation === 'or'
        ? '组合判定时，上游勾选“只输出条件”，下游分支勾选“将分支条件计入测试结论”。'
        : '上方数据端口接 A，下方接 B。加减要求单位一致。')}</p>
    </>;
    case 'filter': return <>
      {choice('运算', 'operation', data.operation, { mean: '移动平均', median: '中值滤波' })}
      {number('窗口点数', data.size, 'size', '', 1, 101, 1)}
    </>;
    case 'summary': return <>
      {choice('运算', 'operation', data.operation, { mean: '平均值', min: '最小值', max: '最大值', span: '峰峰值', bandwidth: '低通带宽' })}
      <label>{t('数据来源')}<select value={data.sourceId} onChange={e => edit('sourceId', e.target.value)}>
        <option value="">{t('最近一次匹配的循环数据')}</option>
        {summarySources(nodes, edges, data).map(n =>
          <option key={n.id} value={n.id}>{nodes.indexOf(n) + 1} · {n.title || t(nodeLabels[n.data.kind])}</option>)}
      </select></label>
      <p className="muted">{t('连接到遍历完成路径。带宽按首点增益下降约 3 dB 计算。')}</p>
    </>;
    case 'publish': return <>
      <label>{t('显示名称')}<input maxLength={80} value={data.name} onChange={e => edit('name', e.target.value)} /></label>
      {choice('数据输入', 'mode', data.mode, { number: '标量数值', samples: '采样序列', waveform: '双通道波形', boolean: '布尔值' })}
      <p className="muted">{t('在工作台预览本次运行的数据。双通道波形显示响应通道。')}</p>
    </>;
    case 'output': return <>
      {device('电源', data.device, 'device', 'supply')}
      {channel('通道', data.channel, 'channel', data.device)}
      {!data.configureOnly && outputStatus(data)}
      {(data.enabled || data.configureOnly) && <>
        {parameterSource('电压来源', data)}
        {!data.useInput && number('设定电压', data.voltage, 'voltage', 'V', 0, outputLimits.supply.voltage)}
        {number('电流限制', data.limit, 'limit', 'A', 0, outputLimits.supply.current)}
      </>}
    </>;
    case 'switchOutput': {
      const sources = devices.filter(({ kind }) => kind === 'supply' || kind === 'generator');
      const selected = sources.find(({ id }) => id === data.device);
      return <>
        <label>{t('仪器设备')}<select value={data.device} onChange={(event) => change({ ...data, device: event.target.value, channel: 'CH1' })}>
          <option value="">{t('选择仪器')}</option>
          {data.device && !selected && <option value={data.device} disabled>{t('来源已不可用')}</option>}
          {sources.map(({ id, model, address }) => <option key={id} value={id}>{model} · {address}</option>)}
        </select></label>
        {channel('通道', data.channel, 'channel', data.device)}
        {outputStatus(data)}
      </>;
    }
    case 'wait': return number('等待时间', data.ms, 'ms', 'ms', 0, 60000);
    case 'measure': return <>
      {device('万用表', data.device, 'device', 'dmm')}
      <label>{t('测量功能')}<select value={data.mode ?? '直流电压'} onChange={(event) => edit('mode', event.target.value)}>
        {Object.keys(measurements).map((mode) => <option key={mode} value={mode}>{t(mode as keyof typeof measurements)}</option>)}
      </select></label>
      {((data.mode ?? '直流电压') === '直流电压' || data.mode === '直流电流') && <>
        {(!physical || data.mode === '直流电流') && device(physical ? '关联电源' : '模拟供电来源',
          !physical && data.mode === '直流电流' && data.loadOhms === undefined ? '' : data.source, 'source', 'supply', true)}
        {data.source && (physical ? data.mode === '直流电流' : data.mode !== '直流电流' || data.loadOhms !== undefined) && channel('电源通道', data.channel, 'channel', data.source)}
        {!physical && data.mode === '直流电流' && data.loadOhms !== undefined && number('模拟负载电阻', data.loadOhms, 'loadOhms', 'Ω', 0)}
      </>}
      <label>{t('采集方式')}<select value={data.single ? 'single' : 'timed'} onChange={(event) => change({ ...data, single: event.target.value === 'single' })}>
        <option value="single">{t('单次读数')}</option><option value="timed">{t('定时采样')}</option>
      </select></label>
      {!data.single && <>
        {number('采集时长', data.seconds, 'seconds', 's', 0.1, 120)}
        {number('采样间隔', data.interval, 'interval', 'ms', 100, 10000)}
      </>}
    </>;
    case 'check': return <>
      {choice('判定方式', 'test', data.test ?? 'range', { range: '范围判定', tolerance: '容差判定', greater: '大于', less: '小于' })}
      {data.test !== 'less' && number(data.test === 'tolerance' ? '目标值' : '判定下限', data.min, 'min')}
      {data.test !== 'greater' && number(data.test === 'tolerance' ? '允许偏差' : '判定上限', data.max, 'max', '', data.test === 'tolerance' ? 0 : undefined)}
      <label className="workflow-breakpoint-field"><input type="checkbox" checked={!!data.conditionOnly} onChange={e => change({ ...data, conditionOnly: e.target.checked })} />
        {t('只输出条件，不计入测试结论')}</label>
      <p className="muted">{t(data.explicit ? '上下限采用输入数据的单位。采样序列中的每一点都参与判定。'
        : '检查上一次采集的全部样本。失败端未连线时沿通过端继续，并记录失败。')}</p>
    </>;
    case 'iterate': return <>
      <label>{t('序列类型')}<select value={data.sequence} onChange={(event) => edit('sequence', event.target.value)}>
        <option value="count">{t('固定次数')}</option><option value="list">{t('数值列表')}</option>
        <option value="linear">{t('线性')}</option><option value="log">{t('对数')}</option>
      </select></label>
      {data.sequence === 'list' ? <label>{t('数值列表')}<input value={data.list} maxLength={4000} placeholder="1, 2, 3"
        onChange={(event) => edit('list', event.target.value)} /></label>
        : number(data.sequence === 'count' ? '重复次数' : '点数', data.points, 'points', '', data.sequence === 'count' ? 1 : 2, 200, 1)}
      {(data.sequence === 'linear' || data.sequence === 'log') && <>
        {number('起始值', data.start, 'start', data.unit)}
        {number('结束值', data.stop, 'stop', data.unit)}
      </>}
      {data.sequence !== 'count' && <label>{t('单位')}<input value={data.unit} maxLength={20} placeholder="Hz"
        onChange={(event) => edit('unit', event.target.value)} /></label>}
    </>;
    case 'statistics': return <label>{t('运算')}<select value={data.operation} onChange={(event) => edit('operation', event.target.value)}>
      <option value="mean">{t('平均值')}</option><option value="min">{t('最小值')}</option>
      <option value="max">{t('最大值')}</option><option value="rms">RMS</option>
      <option value="deviation">{t('相对均值最大偏差')}</option>
      <option value="span">{t('峰峰值')}</option><option value="peak">{t('绝对峰值')}</option>
    </select></label>;
    case 'branch': return <>
      <label className="workflow-breakpoint-field"><input type="checkbox" checked={!!data.verdict} onChange={e => change({ ...data, verdict: e.target.checked })} />
        {t('将分支条件计入测试结论')}</label>
      <p className="muted">{t('连接布尔值，用于选择通过或失败路径。')}</p>
    </>;
    case 'log': return <label>{t('日志内容')}<input value={data.text} maxLength={256} onChange={(event) => edit('text', event.target.value)} /></label>;
    case 'frequency': return <>
      {number('起始频率', data.start, 'start', 'Hz', 1)}
      {number('终止频率', data.stop, 'stop', 'Hz', 1)}
      {number('点数', data.points, 'points', '', 2, 200, 1)}
      <label>{t('频点间隔')}<select value={data.spacing} onChange={(event) => edit('spacing', event.target.value)}>
        <option value="log">{t('对数')}</option><option value="linear">{t('线性')}</option>
      </select></label>
      <p className="muted">{t('每个频点的路径接到「下一频点」。扫描结束后走另一条连线。')}</p>
    </>;
    case 'generator': return <>
      {device('信号源', data.device, 'device', 'generator')}
      {channel('信号源通道', data.channel, 'channel', data.device)}
      {!data.configureOnly && outputStatus(data)}
      {(data.enabled || data.configureOnly) && <>
        <label>{t('频率来源')}<select value={data.useInput ? 'linked' : data.frequencyMode} onChange={(event) => {
          const selected = event.target.value;
          change({ ...data, useInput: selected === 'linked', frequencyMode: selected === 'scan' ? 'scan' : 'fixed' });
        }}>
          <option value="fixed">{t('固定频率')}</option>
          {data.frequencyMode === 'scan' && <option value="scan">{t('当前扫描频点')}</option>}
          <option value="linked">{t('引用数据连线')}</option>
        </select></label>
        {!data.useInput && data.frequencyMode === 'fixed' && number('频率', data.frequency, 'frequency', 'Hz', 1, outputLimits.generator.frequency * 1000)}
        <label>{t('波形')}<select value={data.wave} onChange={(event) => edit('wave', event.target.value)}>
          {waves.map((wave) => <option key={wave} value={wave}>{t(wave)}</option>)}
        </select></label>
        {number('设定幅值', data.amplitude, 'amplitude', 'Vpp', 0.01, outputLimits.generator.amplitude)}
      </>}
    </>;
    case 'capture': return <>
      {device('示波器', data.device, 'device', 'scope')}
      {device(physical ? '关联信号源' : '模拟信号来源', data.generator, 'generator', 'generator', true)}
      {data.generator && channel('信号源通道', data.channel, 'channel', data.generator)}
      <div className="workflow-field-pair">
        {channel('输入参考通道', data.input, 'input', data.device)}
        {channel('响应通道', data.output, 'output', data.device)}
      </div>
    </>;
    case 'math': return <>
      <label>{t('运算类型')}<select value={data.mode} onChange={(event) => change({
        ...mathDefaults(event.target.value as MathMode), parameters: data.parameters, unit: data.unit,
      })}>
        {mathModes.map((mode) => <option key={mode} value={mode}>{t(dataPortLabels[mode])}</option>)}
      </select></label>
      <label>{t(data.mode === 'transfer' ? '幅值倍率表达式' : '计算公式')}
        <textarea className="mono" rows={2} maxLength={1024} spellCheck={false}
          value={data.expression} onChange={(event) => edit('expression', event.target.value)} />
      </label>
      {data.mode === 'transfer' && <label>{t('相位表达式（弧度）')}
        <textarea className="mono" rows={2} maxLength={1024} spellCheck={false}
          value={data.phase} onChange={(event) => edit('phase', event.target.value)} />
      </label>}
      {data.mode === 'transfer' && data.legacyScope && <p className="workflow-hint">{t('由旧流程迁移。未连接模型的波形采集仍可沿用此公式。')}</p>}
      <label>{t('自定义参数')}<textarea className="mono" rows={2} maxLength={512} spellCheck={false}
        value={data.parameters} placeholder="k = 2" onChange={(event) => edit('parameters', event.target.value)} /></label>
      {(data.mode === 'number' || data.mode === 'samples') && <label>{t('输出单位')}<input
        maxLength={20} placeholder={t('沿用输入单位')} value={data.unit} onChange={(event) => edit('unit', event.target.value)} /></label>}
      <details className="workflow-formula-help">
        <summary>{t('变量与函数')}</summary>
        <p>{t(data.mode === 'transfer' ? 'f 为频率（Hz）。将传递函数连接到带信号源的波形采集节点。'
          : data.mode === 'waveform' ? 'x 为响应通道，ref 为参考通道，t 和 dt 的单位为秒，f 为频率（Hz）。参考通道原样输出。'
            : 'x 为输入值。')}</p>
        {(data.mode === 'samples' || data.mode === 'waveform') && <p>{t('i 从 0 开始，n 为样本总数，prev 为上一个计算结果（每帧初始为 0）。')}</p>}
        <p>{t('参数每行一个，如 k = 2。支持 + − * / % ^ 和常见数学函数。')}</p>
        <code>{'sin, cos, atan2, sqrt, log10, hypot, min, max, exp, abs, pi, e'}</code>
      </details>
    </>;
    case 'response': return <>
      {choice('数据输出', 'output', data.output ?? 'gain', { gain: '增益', phase: '相位', frequency: '频率' })}
      <p className="muted">{t(data.explicit ? '对输入波形计算基波增益和相位差。'
      : '用最近一次双通道采集计算基波增益和相位差。')}</p></>;
    case 'fft': return <>
      {choice('数据输入', 'mode', data.mode ?? 'waveform', { waveform: '双通道波形', samples: '采样序列' })}
      {choice('数据输出', 'output', data.output ?? 'frequency', { frequency: '峰值频率', amplitude: '峰值幅度' })}
      {data.mode !== 'samples' && <label>{t('通道')}<select value={data.channel} onChange={(event) =>
      change({ ...data, channel: event.target.value === 'reference' ? 'reference' : 'response' })}>
      <option value="reference">{t('输入参考通道')}</option><option value="response">{t('响应通道')}</option>
    </select></label>}</>;
    case 'nextPoint': return <p className="muted">{t('结束本轮，遍历节点会进入下一轮或转到完成路径。')}</p>;
    case 'scpi': return data.link ? <>
      {!external(data.link)&&device('仪器设备',data.device,'device')}
      <CommunicationFields data={data} change={change} physical={physical} device={devices.find(d => d.id === data.device)}/>
    </> : <>
      {device('仪器设备', data.device, 'device')}
      <label>{t('SCPI 指令')}<input className="mono" value={data.command} onChange={(event) => change({ ...data, command: event.target.value })} /></label>
    </>;
    case 'save': return <p className="muted">{t('保存本工作流最近一次执行结果。')}</p>;
    default: return null;
  }
}
