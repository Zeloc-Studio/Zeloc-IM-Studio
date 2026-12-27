import { brandLabel } from './brandNames';
import { useId, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { sameModel, sameVendor } from './catalog';
import type { CatalogProfile } from './catalog';
import { useCatalog } from './CatalogContext';
import { useLanguage } from './i18n';
import type { MessageKey } from './i18n';
import { kindLabel, makeId } from './model';
import type { Kind } from './model';
import { commandKey, replyKey } from './terminalSyntax';

const emptyCommand = () => ({ command: '', label: '', response: '' });

export function CatalogEditor({ profile, done, cancel }: {
  profile?: CatalogProfile; done: (id: string) => void; cancel: () => void;
}) {
  const { t } = useLanguage();
  const { profiles, models, save } = useCatalog();
  const vendorList = useId();
  const vendors = useMemo(() => [...new Set(models.map(m => m.vendor).filter(Boolean))].sort(), [models]);
  const [commands, setCommands] = useState(() => {
    if (!profile) return [emptyCommand()];
    const replies = new Map<string, string>();
    for (const { command, response } of profile.replies ?? []) {
      const key = replyKey(command);
      if (!replies.has(key)) replies.set(key, response);
    }
    return profile.commands.map(([command, label]) => ({ command, label, response: replies.get(replyKey(command)) ?? '' }));
  });
  const [error, setError] = useState<MessageKey>();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const vendor = String(fields.get('vendor')).trim();
    const model = String(fields.get('model')).trim();
    const kind = fields.get('kind') as Kind;
    if (!vendor || !model || !kind) return setError('请填写仪器类别、品牌和型号。');
    if (profiles.some((item) => item.source === 'user' && item.id !== profile?.id && item.kind === kind
      && sameVendor(item.vendor ?? '', vendor) && sameModel(item.model ?? '', model))) {
      return setError('已有同品牌、型号和类别的自建定义。');
    }
    const entries = commands.map(({ command, label, response }) => ({
      command: command.trim(), label: label.trim(), response: response.trim(),
    })).filter(({ command, label, response }) => command || label || response);
    if (entries.some(({ command }) => !command || /[\r\n]/.test(command))) return setError('每行请填写一条指令。');
    const keys = new Set(entries.map(({ command }) => commandKey(command)));
    const replyKeys = entries.filter(({ response }) => response).map(({ command }) => replyKey(command));
    if (keys.size !== entries.length || new Set(replyKeys).size !== replyKeys.length) return setError('指令名称重复。');
    const id = profile?.id ?? 'user:' + makeId();
    save({
      id, source: 'user', kind, vendor, model, name: vendor + ' ' + model, aliases: [], connection: {},
      commands: entries.map(({ command, label }) => [command, label]),
      replies: entries.filter(({ response }) => response).map(({ command, response }) => ({ command, response })),
    });
    done(id);
  }

  return <form className="catalog-content editor" data-exit-draft="dirty" onSubmit={submit}>
    <h3>{t(profile ? '编辑自建定义' : '新建仪器定义')}</h3>
    <p className="catalog-help">{t('仪器定义可以保存某个型号常用的指令。设备档案仍单独保存每台实机的连接方式和地址。')}</p>
    <div className="form-grid">
      <label className="span-two">{t('仪器类别')}<select name="kind" required defaultValue={profile?.kind ?? ''}>
        <option value="" disabled>{t('选择仪器类别')}</option>
        {Object.entries(kindLabel).map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}
      </select></label>
      <label>{t('品牌')}<input name="vendor" list={vendorList} defaultValue={profile?.vendor} required />
        <datalist id={vendorList}>
          {vendors.map(vendor => <option key={vendor} value={vendor} label={brandLabel(vendor)} />)}
        </datalist>
      </label>
      <label>{t('型号')}<input name="model" defaultValue={profile?.model} required /></label>
    </div>
    <fieldset className="device-editor-section">
      <legend>{t('命令集')}</legend>
      <p className="catalog-help">{t('命令说明写给查看资料的人。模拟应答只在模拟模式使用，填入你希望软件返回的示例内容。')}</p>
      <div className="catalog-editor-commands">
        {commands.map((item, index) => (
          <div className="catalog-editor-row" key={index}>
            {([
              ['command', '指令', '*IDN?'],
              ['label', '命令说明', t('可选')],
              ['response', '模拟应答', t('可选')],
            ] as const).map(([key, label, placeholder]) => <label key={key}>{t(label)}
              <input className={key === 'label' ? '' : 'mono'} aria-label={t(label) + ' ' + (index + 1)}
                value={item[key]} placeholder={placeholder} onChange={(event) => setCommands((current) =>
                  current.map((row, rowIndex) => rowIndex === index ? { ...row, [key]: event.target.value } : row))} />
            </label>)}
            <button type="button" className="icon-button" aria-label={t('删除指令') + ' ' + (index + 1)}
              onClick={() => setCommands((current) => current.filter((_, rowIndex) => rowIndex !== index))}><Trash2 size={15} /></button>
          </div>
        ))}
      </div>
      <button className="text-button" type="button" onClick={() => setCommands((current) => [...current, emptyCommand()])}>
        <Plus size={14} />{t('添加指令')}
      </button>
    </fieldset>
    {error && <p className="form-error" role="alert">{t(error)}</p>}
    <div className="modal-actions">
      <button className="button" type="button" onClick={cancel}>{t('取消')}</button>
      <button className="button primary" type="submit">{t('保存定义')}</button>
    </div>
  </form>;
}
