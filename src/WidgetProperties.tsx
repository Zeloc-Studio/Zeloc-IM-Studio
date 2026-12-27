import { useLanguage } from './i18n';
import { sourceFields, supportsLiveSource, workspaceCapability } from './widgetData';
import type { PhysicalDeviceStatus } from './widgetData';
import type { Device } from './model';
import type { WorkbenchWidget, WidgetSource } from './workbench';
import { isAnalysisWidget, widgetTypes } from './workbench';

export function WidgetProperties({ widget, devices, change, status }: {
  status?: PhysicalDeviceStatus;
  widget: WorkbenchWidget;
  devices: Device[];
  change: (source?: WidgetSource) => void;
}) {
  const { t } = useLanguage();
  const physical = !!status;
  const curve = isAnalysisWidget(widget.type);
  const title = widget.title ?? t(curve ? '曲线图' : widget.type === 'statistics' ? '数据表' : widgetTypes[widget.type].label);
  if (curve || widget.type === 'math' || widget.type === 'command') {
    return <div className="widget-binding"><strong>{title}</strong></div>;
  }
  const fieldType = widget.type;
  const source = widget.source;
  const fieldsFor = (device: Device) => supportsLiveSource(fieldType, device, physical) ? sourceFields(fieldType, device) : [];
  const supported = devices.filter((device) => fieldsFor(device).length);
  if (status) supported.sort((a, b) => Number(status(b.id).connected) - Number(status(a.id).connected));
  const device = devices.find(({ id }) => id === source?.deviceId);
  const fields = device ? fieldsFor(device) : [];
  const field = fields.find(({ id }) => id === source?.field);
  const reason = physical && device && !field ? workspaceCapability(device)?.reason ?? '当前连接没有发布此数据项，请更换来源。' : undefined;
  const validChannel = source?.channel && field?.channels?.includes(source.channel);

  return <section className="widget-binding" aria-label={t('数据源')}>
    <strong>{title}</strong>
    <label><span>{t('来源设备')}</span><select value={source?.deviceId ?? ''} onChange={(event) => {
      const selected = supported.find(({ id }) => id === event.target.value);
      const options = selected ? fieldsFor(selected) : [];
      const next = options.find(item => item.id === source?.field) ?? options[0];
      change(selected && next ? { deviceId: selected.id, field: next.id,
        channel: source?.channel && next.channels?.includes(source.channel) ? source.channel : next.channels?.[0] } : undefined);
    }}>
      <option value="">{t('选择来源设备')}</option>
      {source && !supported.some(({ id }) => id === source.deviceId) && <option value={source.deviceId} disabled>{[device?.model, t('来源已不可用')].filter(Boolean).join(' · ')}</option>}
      {supported.map((item) => <option key={item.id} value={item.id}>{status && t(status(item.id).label) + ' · '}{item.model} · {item.address}</option>)}
    </select></label>
    {device && fields.length > 0 && <label><span>{t('数据项')}</span><select value={field?.id ?? ''} onChange={(event) => {
      const next = fields.find(({ id }) => id === event.target.value);
      if (next) change({
        deviceId: device.id, field: next.id,
        channel: source?.channel && next.channels?.includes(source.channel) ? source.channel : next.channels?.[0],
      });
    }}>
      {!field && <option value="" disabled>{t('来源已不可用')}</option>}
      {fields.map((item) => <option key={item.id} value={item.id}>{t(item.label)}</option>)}
    </select></label>}
    {source && field?.channels && <label><span>{t('通道')}</span><select value={validChannel ? source.channel : ''} onChange={(event) => change({ ...source, channel: event.target.value })}>
      {!validChannel && <option value="" disabled>{source.channel} · {t('来源已不可用')}</option>}
      {field.channels.map((channel) => <option value={channel} key={channel}>{channel === 'all' ? t('已开启通道') : channel}</option>)}
    </select></label>}
    {physical && device?.kind === 'scope' && field && <p className="muted">{t('实机示波器需要先启动波形采集。')}</p>}
    {reason && <p className="muted">{t(reason)}</p>}
    {!reason && supported.length === 0 && <p className="muted">{t('当前没有提供此类数据的设备。')}</p>}
  </section>;
}
