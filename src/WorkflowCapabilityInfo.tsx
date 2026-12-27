import { useMemo } from 'react';
import { featureLabels } from './featureLabels';
import { type MessageKey, useLanguage } from './i18n';
import type { Device } from './model';
import type { WorkflowNode } from './workflow';
import { workflowCapabilities } from './workflowCapabilities';
import './workflowCapabilities.css';

type Check = ReturnType<typeof workflowCapabilities>[number];
const reasons: Record<NonNullable<Check['problem']>, MessageKey> = {
  missingDevice: '请核对设备绑定', invalidChannel: '请核对通道', invalidProfile: '映射无效',
  ivi: '需连接后核对', manual: '请按手册核对原始命令。',
};
const statuses: Record<Check['fields'][number]['status'], MessageKey> = {
  declared: '档案已声明', readOnly: '仅可读取', unknown: '资料不足', unsupported: '仪器不支持', unmapped: '驱动未适配',
};

export function WorkflowCapabilityInfo({ node, devices }: { node: WorkflowNode; devices: Device[] }) {
  const { t } = useLanguage();
  const checks = useMemo(() => workflowCapabilities([node], devices), [node, devices]);
  if (!checks.length) return null;
  const first = checks[0];
  const warning = checks.find(c => c.problem)?.problem;
  const missing = first.fields.find(f => f.status !== 'declared');
  return <details className="workflow-capabilities">
    <summary>{t('实机档案核对')}{warning ? ' · ' + t(reasons[warning]) : missing ? ' · ' + t(statuses[missing.status]) : ''}</summary>
    <p>{t('运行前会核对当前连接、档位及通道。')}</p>
    {checks.map(({ deviceId, channels, role, problem, fields }) => <div key={role}>
      <strong>{role === 'simulationSource' && t(node.data.kind === 'measure' ? '模拟供电来源' : '模拟信号来源') + ' · '}
        {devices.find(d => d.id === deviceId)?.model || t('未选择仪器')}
        {!!channels.length && ' · ' + channels.join(' / ')}</strong>
      {problem && <p>{t(reasons[problem])}</p>}
      {fields.map(({ key, status }) => <p key={key}>
        {key === 'waveform' && (node.data.kind === 'capture' || node.data.kind === 'action') ? t('采集波形')
          : Object.hasOwn(featureLabels, key) ? t(featureLabels[key]) : key} · {t(statuses[status])}
      </p>)}
    </div>)}
    {!!first.fields.length && !missing && <p>{t(node.data.kind === 'capture'
      ? '需另行确认双通道同帧采集。' : '需另行确认档位、参数和接口限制。')}</p>}
  </details>;
}
