import { useState } from 'react';
import { useLanguage } from './i18n';
import { fillTemplate, parameterNames } from './catalogTemplate';

export function CommandTemplate({ command, parameters, terminal, choose }: {
  command: string; parameters: string[]; terminal: boolean; choose: (text: string) => void;
}) {
  const { t } = useLanguage();
  const [values, setValues] = useState<Record<string, string>>({});
  const preview = fillTemplate(command, values);
  const names = parameterNames(command);
  if (!names.length) return null;
  return <details className="catalog-evidence">
    <summary>{t('填写参数并预览')}</summary>
    <div className="library-template">
      {parameters.map(text => <small key={text}>{text}</small>)}
      {names.map(name => <label key={name}>
        <span>{name}</span>
        <input type="text" maxLength={80} value={values[name] ?? ''} onChange={e => setValues({ ...values, [name]: e.target.value })} />
      </label>)}
      <small>{t('每项填一个简单值。请核对通道、单位和允许范围，预览不会发送。')}</small>
      {preview ? <code>{preview}</code> : names.every(name => values[name]?.trim()) && <strong>{t('请检查参数格式。复杂参数请在终端手动编辑。')}</strong>}
      <button type="button" className="button" disabled={!preview} onClick={() => preview && choose(preview)}>
        {t(terminal ? '填入终端' : '复制指令')}
      </button>
    </div>
  </details>;
}
