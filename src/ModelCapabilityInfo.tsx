import { reviewedProfiles } from './reviewedCatalog';
import { useMemo } from 'react';
import { useCatalog } from './CatalogContext';
import { useLanguage } from './i18n';
import { bundledCommandReferences } from './localCatalog';
import { bundledReferences } from './modelReferences';
import { indexModelCapabilities, type ModelCapabilities } from './modelCapabilities';

// 管理、设备编辑和命令库经常同时挂载。共用同一快照以避免反复扫描全量命令。
let cached: { profiles: object; localReferences: object; index: ReturnType<typeof indexModelCapabilities> } | undefined;
export function useModelCapabilities() {
  const { profiles, localReferences } = useCatalog();
  return useMemo(() => {
    if (cached?.profiles === profiles && cached.localReferences === localReferences) return cached.index;
    const index = indexModelCapabilities([...profiles, ...bundledCommandReferences, ...bundledReferences,
      ...reviewedProfiles, ...localReferences]);
    cached = { profiles, localReferences, index };
    return index;
  }, [profiles, localReferences]);
}

type T = ReturnType<typeof useLanguage>['t'];
function interfaceList(t: T, info?: ModelCapabilities) {
  return info?.interfaces.map(name => (name === 'COM' ? t('串口') + ' COM' : name)
    + (info.optional.includes(name) ? '*' : '')).join(' / ');
}

export function modelSummary(t: T, info?: ModelCapabilities) {
  return [interfaceList(t, info), info?.protocols.join(' / '), t('{count} 条命令', { count: info?.count ?? 0 })]
    .filter(Boolean).join(' · ');
}

export function ModelCapabilityInfo({ info, compact = false }: {
  info?: ModelCapabilities; compact?: boolean;
}) {
  const { t } = useLanguage();
  return <div className="model-capabilities" data-compact={compact}>
    <dl>
      <div><dt>{t('协议')}</dt><dd>{info?.protocols.join(' / ') || t('未标注')}</dd></div>
      <div><dt>{t('接口')}</dt><dd>{interfaceList(t, info) || t('未标注')}</dd></div>
      <div><dt>{t('型号命令数')}</dt><dd>{info?.count ?? 0}</dd></div>
    </dl>
    {info && (info.optional.length > 0 || info.referenceOnly.length > 0 || !compact && info.ports.length > 0) &&
      <div className="model-links">
        {!compact && !!info.ports.length && <span>{t('参考 TCP 端口')}　{info.ports.join(' / ')}</span>}
        {!!info.optional.length && <span>{t('* 取决于型号版本或选件')}</span>}
        {!!info.referenceOnly.length && <span>{t('仅供查阅，未接入')}　{info.referenceOnly.join(' / ')}</span>}
      </div>}
    {!compact && !info && <p>{t('未找到该型号的连接资料，请按仪器手册选择接口和协议。')}</p>}
  </div>;
}
