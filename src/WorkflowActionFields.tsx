import { deviceChannels } from './deviceChannels';
import { useLanguage, type MessageKey } from './i18n';
import type { Device } from './model';
import { actionFeature, actionFeatures, extraReadings, type WorkflowAction } from './workflowActions';

type NumericField = 'value' | 'min' | 'max' | 'interval' | 'timeout';

export function WorkflowActionFields({ data, devices, change, physical }: {
  data: WorkflowAction;
  devices: Device[];
  change: (data: WorkflowAction) => void;
  physical?: boolean;
}) {
  const { t } = useLanguage();
  const operation = data.operation;
  const selected = devices.find(d => d.id === data.device);
  const candidates = devices.filter(d => actionFeatures.some(f => f.kind === d.kind && f.operations.includes(operation)));
  const options = (d?: Device) => [...actionFeatures.filter(f => f.kind === d?.kind && f.operations.includes(operation)),
    ...(operation === 'read' ? extraReadings(d) : [])];
  const available = options(selected);
  const feature = actionFeature(data, selected);
  const channels = selected ? deviceChannels(selected) : [];
  const unit = feature?.unit ?? '';
  function choose(id: string, requested?: string) {
    const d = devices.find(item => item.id === id);
    const fields = options(d);
    const next = fields.find(f => f.key === (requested ?? data.feature)) ?? fields[0];
    change({ ...data, device: id, channel: id === data.device && next?.key !== 'timebase' ? data.channel : 'CH1',
      feature: next?.key ?? data.feature, value: next && next.key !== data.feature ? next.defaultValue ?? 1 : data.value });
  }
  function numeric(name: NumericField, label: MessageKey, suffix: string, min?: number, max?: number) {
    return <label>{t(label)}{suffix && ' (' + suffix + ')'}
      <input type="number" className="mono" value={Number.isFinite(data[name]) ? data[name] : ''}
        min={min} max={max} step={name === 'interval' || name === 'timeout' ? 1 : 'any'}
        onChange={event => change({ ...data, [name]: event.target.valueAsNumber })} />
    </label>;
  }
  return <>
    <label>{t('仪器设备')}<select value={data.device} onChange={e => choose(e.target.value)}>
      <option value="">{t('选择仪器')}</option>
      {data.device && !candidates.some(d => d.id === data.device) &&
        <option value={data.device} disabled>{t('来源已不可用')}</option>}
      {candidates.map(d => <option key={d.id} value={d.id}>{d.model} · {d.address}</option>)}
    </select></label>
    {selected && <label>{t(['read', 'set'].includes(operation) ? '指定参数' : '测量项目')}
      <select value={data.feature} onChange={e => choose(selected.id, e.target.value)}>
        {!available.some(f => f.key === data.feature) && <option disabled value={data.feature}>{t('来源已不可用')}</option>}
        {available.map(f => <option key={f.key} value={f.key}>{t(f.label)} {f.field}{f.unit && " (" + f.unit + ")"}</option>)}
      </select>
    </label>}
    {selected && selected.kind !== 'dmm' && data.feature !== 'timebase' &&
      <label>{t('通道')}<select value={data.channel} onChange={e => change({ ...data, channel: e.target.value })}>
        {!channels.some(ch => ch === data.channel) && <option value={data.channel} disabled>{t('来源已不可用')}</option>}
        {channels.map(ch => <option key={ch}>{ch}</option>)}
      </select></label>}
    {operation === 'set' && <>
      {numeric('value', '目标值', unit, 0, data.feature === 'timebase' ? 1000 : 100)}
      <p className="workflow-hint">{t('设置后立即回读，保留新值。电源和信号源请使用各自的配置节点。')}</p>
    </>}
    {operation === 'until' && <>
      {numeric('min', '判定下限', unit)}
      {numeric('max', '判定上限', unit)}
      {numeric('interval', '采样间隔', 'ms', 100, 10000)}
      {numeric('timeout', '超时时间', 'ms', 100, 120000)}
      <p className="workflow-hint">{t('按间隔重新测量，进入范围后输出该值。超时停止流程。')}
        {physical && t('超时后不再发起新测量，正在执行的仪器查询会等待应答或通讯超时。')}</p>
    </>}
    {operation === 'trigger' && <p className="workflow-hint">{t('触发一次测量并返回直流电压。请先确认万用表档位，流程不会切档。')}</p>}
    {operation === 'waveform' && <p className="workflow-hint">{t('以实际采样间隔返回电压序列。请先开启目标通道。')}</p>}
    {feature?.field && !physical && <p className="workflow-hint">{t('模拟运行使用驱动包中的应答样例。')}</p>}
    {physical && !feature?.field && operation !== 'trigger' && selected?.kind === 'dmm' &&
      <p className="workflow-hint">{t('先将万用表置于直流电压档。')}</p>}
    {physical && selected?.kind === 'scope' && ['sample', 'until'].includes(operation) &&
      <p className="workflow-hint">{t('通道需在仪器上开启。')}</p>}
  </>;
}
