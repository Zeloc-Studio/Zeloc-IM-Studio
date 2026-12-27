import { brandLabel, brandSearch } from './brandNames';
import { useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { Search } from 'lucide-react';
import sdk from './vendorSdk.generated.json';
import { finishBeforeExit } from './DesktopLifecycle';
import { useLanguage } from './i18n';

type Result = { ok: true; values: { raw: string; value: number | boolean; unit: string }[] }
  | { ok: false; code: string; index?: number };
const packages = [...sdk.packages].sort((a, b) => Number(b.bundled) - Number(a.bundled));
const sample = '12 mV, 1.5 MHz, ON, 2pF, -4.0e-3 A';

export function VendorSdkView() {
  const { t } = useLanguage();
  const [text, setText] = useState('');
  const [result, setResult] = useState<Result>();
  const [pending, setPending] = useState(false);
  const [query, setQuery] = useState('');
  const found = packages.filter(p => [p.name, p.models, brandSearch(p.vendor), p.category, p.license].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  function update(value: string) {
    setResult(undefined);
    setText(value);
  }
  async function parse() {
    if (pending || !text.trim()) return;
    setPending(true);
    try {
      setResult(await finishBeforeExit(invoke<Result>('parse_vendor_response', { text })));
    } catch {
      setResult({ ok: false, code: 'engine' });
    } finally {
      setPending(false);
    }
  }
  return <div className="library-browser" data-list="true">
    <section className="library-parser catalog-section">
      <h3>{t('离线应答解析')}</h3>
      <p className="catalog-help">RsInstrument · {t('将逗号分隔的数值、单位和开关转换为基础单位或布尔值，不连接仪器。')}</p>
      <textarea rows={4} aria-label={t('仪器应答文本')} placeholder={sample} value={text} disabled={pending}
        onChange={event => update(event.target.value)} maxLength={4096} />
      <div className="catalog-toolbar">
        <button type="button" className="button" disabled={pending} onClick={() => update(sample)}>{t('填入示例')}</button>
        <button type="button" className="button primary" disabled={pending || !text.trim() || !isTauri()} onClick={() => void parse()}>{t('解析应答')}</button>
      </div>
      {!isTauri() && <p className="catalog-help">{t('解析工具需在桌面客户端运行。')}</p>}
      {result && <div className="library-result" role="status">
        {result.ok ? result.values.map((v, i) => <div key={i}><code>{v.raw}</code> → <strong>{String(v.value)} {v.unit}</strong></div>)
          : result.index != null ? t('第 {n} 项格式或单位暂不支持。', { n: result.index + 1 })
          : t(result.code === 'too_long' ? '最多支持 128 项、4096 个字符。' : '解析失败，请检查输入和本地引擎。')}
      </div>}
    </section>
    <section className="catalog-section">
      <div className="tool-fields">
        <label className="search"><Search size={15}/><input type="search" aria-label={t('搜索厂商、库名或型号')} placeholder={t('搜索厂商、库名或型号')}
          value={query} onChange={e => setQuery(e.target.value)} /></label>
        <span className="catalog-help">{found.length} / {packages.length}</span>
      </div>
      <p className="catalog-help">{t('仅内置标注的解析组件。其他库供选型参考，不自动安装或加载厂商驱动。')}</p>
      <div className="library-packages">
        {found.map(p => <details key={p.name} className="catalog-details">
          <summary><b>{p.name}</b>　{p.version} · {brandLabel(p.vendor)}　<span>{t(p.bundled ? '内置解析组件' : '仅索引')}</span></summary>
          <p>{p.models} · {p.category}</p>
          <p>{p.license} · {p.platform} {p.python && ' · Python ' + p.python}</p>
          <p>{p.requires}</p>
          {!!p.dependencies.length && <p>{t('依赖库')}　{p.dependencies.join(' / ')}</p>}
          {/^https:\/\//i.test(p.docs) && <a href={p.docs} target="_blank" rel="noreferrer">{t('厂商文档')}</a>}
        </details>)}
      </div>
    </section>
  </div>;
}
