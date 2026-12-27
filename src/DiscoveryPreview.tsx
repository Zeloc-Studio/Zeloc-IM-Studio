import { useMemo } from 'react';
import { adapters } from './adapterRegistry';
import { brandLabel } from './brandNames';
import { useCatalog } from './CatalogContext';
import { pluginCategoryKey } from './catalog';
import { statuses, resultHints, type ProbeResult } from './ConnectionDiagnostics';
import { matchesIviBinding, supportsIviProfile } from './connection';
import { compatibleIvi, discoveryDraft, discoveryMatch, identifyModel } from './discover507';
import { featureLabels } from './featureLabels';
import { useLanguage } from './i18n';
import { describeInstrument } from './instrumentCapabilities';
import type { InstrumentResources } from './instrumentResources';
import { kindLabel, type Device, type ConnectionConfig } from './model';
import { capabilitiesFor } from './modelCapabilities';
import { modelSummary, useModelCapabilities } from './ModelCapabilityInfo';
import { referenceModelSuggestions } from './modelReferences';
import type { KnownUnit } from './resourceHub';
import { reviewedModels } from './reviewedCatalog';

export function DiscoveryPreview({ result, addressKey, config, devices, recent, resources, selected, busy, preset, manual }: {
  manual?: () => void;
  result: ProbeResult; addressKey: string; config: ConnectionConfig; devices: Device[];
  recent: Record<string, KnownUnit>; resources: InstrumentResources; selected?: Device;
  busy: (d: Device) => boolean; preset: (config: ConnectionConfig, device: Device) => void;
}) {
  const { t } = useLanguage();
  const { models } = useCatalog();
  const capabilities = useModelCapabilities();
  const unit = useMemo(() => result.status === 'success' && identifyModel(result.response, [
    ...models.filter(entry => !pluginCategoryKey(entry.profile)), ...referenceModelSuggestions, ...reviewedModels,
    ...adapters.flatMap(a => a.models.map(model => ({ kind: a.kind, vendor: a.vendor, model }))),
  ]), [models, result]);

  if (!unit) {
    const hint = resultHints[result.status];
    return <div className="hub-preview" role="alert">
      <b>{t(result.status === 'success' ? statuses.invalidReply : statuses[result.status] ?? statuses.unavailable)} · {result.elapsedMs} ms</b>
      {hint && result.status !== 'success' && <p>{t(hint)}</p>}
      {result.sent && <p>{t('仅发送身份查询。需要进入远程模式或使用其他命令的仪器，请手动建档后运行连接诊断。')}</p>}
      <code>{result.detail || result.response}</code>
      {result.status === 'success' && manual && <button className="button" onClick={manual}>{t('手动填写')}</button>}
    </div>;
  }
  const match = discoveryMatch(unit, addressKey, devices, recent, selected);
  const move = match.status === 'move' || match.status === 'manual' ? match.device : undefined;
  const report = describeInstrument(move ?? unit);
  const features = new Set(report.features.filter(f => ['read', 'write', 'readWrite'].includes(f.access))
    .map(f => Object.hasOwn(featureLabels, f.key) ? t(featureLabels[f.key]) : f.key));
  const names = compatibleIvi(config, resources, unit.kind);
  const issue = move && busy(move) ? '此仪器正在使用，请先断开连接。'
    : move?.iviLogicalName && (!supportsIviProfile(move, config) ||
      !matchesIviBinding(config, resources.ivi.logicalResources?.[move.iviLogicalName]))
      ? '所选地址不适用于此 IVI 档案，请先核对驱动与逻辑名称。'
    : match.status === 'conflict' ? '地址上的仪器与档案不一致或存在重复档案。请先核对原档案。'
    : match.status === 'ambiguous' ? '多份档案匹配同一台仪器，请先处理重复档案。'
    : match.status === 'mismatch' ? '与所选档案不符。请重新选择档案或新建档案。' : undefined;
  return <div className="hub-preview" role="status">
    <div><strong>{brandLabel(unit.vendor)} · {unit.model}</strong>　{t(kindLabel[unit.kind])} · {result.elapsedMs} ms</div>
    <code className="muted">{result.response}</code>
    <div>{t('序列号')} {unit.serial ?? '—'}　{t('固件版本')} {unit.firmware ?? '—'}　{t('面板通道')} {report.channels ?? '—'}</div>
    <div>{modelSummary(t, capabilitiesFor(capabilities, unit))}</div>
    {names.length > 0 && <div>{t('匹配的 IVI 逻辑名称')} · {names.join(' / ')}</div>}
    {!unit.matched && <p>{t('未匹配到唯一型号。已预填通用仪器，请核对品牌和型号。')}</p>}
    {features.size > 0 ? <div>{t('可用面板功能')} · {[...features].join(' / ')}</div>
      : report.driver === 'terminal' && <div>{t('此型号可先使用命令终端。')}</div>}
    {issue ? <b role="alert">{t(issue)}</b> : move ? <>
      <p>{t(match.status === 'move' ? '序列号与已有档案一致，建议更新原地址。' : '缺少可对照的序列号，请确认这是同一台仪器。')} {move.model} · {move.address}</p>
      <button className="button primary" onClick={() => preset(config, move)}>{t('核对并更新地址')}</button>
    </> : match.status === 'new' &&
      <button className="button primary" onClick={() => preset(config, discoveryDraft(unit, config))}>{t('核对并添加')}</button>}
  </div>;
}
