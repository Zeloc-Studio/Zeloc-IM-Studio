import { useState } from 'react';
import type { FormEvent } from 'react';
import { RotateCcw, Save } from 'lucide-react';
import { useLanguage } from './i18n';
import type { MessageKey } from './i18n';
import './dataStorageSettings.css';

export type DataStoragePreferences = {
  logLimit: number;
  recordLimit: number;
  logDirectory: string;
  recordDirectory: string;
};

export type DataStorageLocation = {
  path: string;
  fallback?: boolean;
};

export type DataStorageSettingsProps = {
  desktop: boolean;
  preferences: DataStoragePreferences;
  logLocation?: DataStorageLocation;
  recordLocation?: DataStorageLocation;
  error?: string;
  logError?: string;
  recordError?: string;
  ready?: boolean;
  save: (preferences: DataStoragePreferences) => void | Promise<void>;
};

export const dataStorageLimits = {
  log: { min: 100, max: 20000, default: 2000 },
  record: { min: 1, max: 5000, default: 500 },
} as const;

type Draft = Omit<DataStoragePreferences, 'logLimit' | 'recordLimit'> & { logLimit: string; recordLimit: string };
type LimitKind = keyof typeof dataStorageLimits;
type StorageField = keyof Draft;

function draftFrom(preferences: DataStoragePreferences): Draft {
  return { ...preferences, logLimit: String(preferences.logLimit), recordLimit: String(preferences.recordLimit) };
}

function validLimit(value: string, kind: LimitKind) {
  const limit = dataStorageLimits[kind];
  const number = Number(value);
  return /^\d+$/.test(value) && Number.isInteger(number) && number >= limit.min && number <= limit.max;
}

function absoluteDirectory(value: string) {
  return !value || /^(?:[a-z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+|\/(?!\/))/i.test(value);
}

export function DataStorageSettings({ desktop, preferences, logLocation, recordLocation, error, logError, recordError, ready = true, save }: DataStorageSettingsProps) {
  const { t } = useLanguage();
  const [draft, setDraft] = useState(() => draftFrom(preferences));
  const [confirm, setConfirm] = useState<DataStoragePreferences>();
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [validate, setValidate] = useState(false);

  const next: DataStoragePreferences = {
    logLimit: Number(draft.logLimit),
    recordLimit: Number(draft.recordLimit),
    logDirectory: desktop ? draft.logDirectory.trim() : preferences.logDirectory,
    recordDirectory: desktop ? draft.recordDirectory.trim() : preferences.recordDirectory,
  };
  const invalid = {
    logLimit: !validLimit(draft.logLimit, 'log'),
    recordLimit: !validLimit(draft.recordLimit, 'record'),
    logDirectory: desktop && !absoluteDirectory(next.logDirectory),
    recordDirectory: desktop && !absoluteDirectory(next.recordDirectory),
  };
  const saveError = failure ? t('无法保存数据与日志设置。') + ' ' + failure : !logError && !recordError ? error : undefined;
  const changed = next.logLimit !== preferences.logLimit || next.recordLimit !== preferences.recordLimit
    || next.logDirectory !== preferences.logDirectory || next.recordDirectory !== preferences.recordDirectory;

  function update(field: StorageField, value: string) {
    setDraft((current) => ({ ...current, [field]: value }));
    setConfirm(undefined);
    setSaved(false);
    setFailure(undefined);
  }

  async function apply(value: DataStoragePreferences) {
    setBusy(true);
    setFailure(undefined);
    setConfirm(undefined);
    try {
      await save(value);
      setDraft(draftFrom(value));
      setSaved(true);
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || busy || confirm) return;
    setValidate(true);
    if (Object.values(invalid).some(Boolean) || !changed) return;
    if (next.logLimit < preferences.logLimit || next.recordLimit < preferences.recordLimit) {
      setConfirm(next);
    } else void apply(next);
  }

  function section(kind: LimitKind, title: MessageKey, limitLabel: MessageKey, directoryLabel: MessageKey, description: MessageKey, location?: DataStorageLocation, directoryError?: string) {
    const limitField = kind === 'log' ? 'logLimit' : 'recordLimit';
    const directoryField = kind === 'log' ? 'logDirectory' : 'recordDirectory';
    const { min, max, default: defaultLimit } = dataStorageLimits[kind];
    return <fieldset className="palette-group storage-settings-section">
      <legend>{t(title)}</legend>
      <div className="storage-settings-quantity">
        <label>
          <span>{t(limitLabel)}</span>
          <input type="number" min={min} max={max} step={1} value={draft[limitField]} disabled={busy}
            aria-invalid={validate && invalid[limitField] || undefined} onChange={(event) => update(limitField, event.currentTarget.value)} />
        </label>
        <p className={validate && invalid[limitField] ? 'form-error' : 'muted'}>
          {t('允许 {min}–{max}，默认 {value}。', { min, max, value: defaultLimit })} {t(description)}
        </p>
      </div>
      <div className="storage-settings-directory">
        <label>
          <span>{t(directoryLabel)}</span>
          <input type="text" className="mono" value={draft[directoryField]} maxLength={1024} disabled={!desktop || busy}
            placeholder={desktop ? location?.path ?? t('安装目录下的默认文件夹') : t('由浏览器管理')}
            aria-invalid={validate && invalid[directoryField] || undefined}
            onChange={(event) => update(directoryField, event.currentTarget.value)} />
        </label>
        <button type="button" className="button" disabled={!desktop || !draft[directoryField] || busy} onClick={() => update(directoryField, '')}>
          <RotateCcw size={13} />{t('使用默认目录')}
        </button>
      </div>
      {validate && invalid[directoryField] && <p className="form-error" role="alert">{t('请输入绝对目录路径，或留空使用默认目录。')}</p>}
      {desktop && location?.path && <div className="storage-settings-location muted">
        <span>{t('实际存储目录')}</span>
        <code>{location.path}</code>
      </div>}
      {desktop && location?.fallback && <p className="muted">{t('安装目录不可写，数据保存在本机应用数据目录。')}</p>}
      {directoryError && <p className="form-error" role="alert">{directoryError}</p>}
    </fieldset>;
  }

  return <form className="appearance-body storage-settings" onSubmit={submit} noValidate>
    <p className="muted">{t(desktop ? '目录留空时使用安装位置下的对应文件夹。' : '浏览器版使用浏览器本地存储，桌面版支持指定目录。')}</p>
    {section('log', '日志存储', '日志最大条数', '日志目录', '一条日志对应一个事件。', logLocation, logError)}
    {section('record', '记录存储', '记录最大份数', '记录目录', '按记录列表中的档案数计算，与每份记录的采样点数无关。', recordLocation, recordError)}
    {saveError && <p className="form-error" role="alert">{saveError}</p>}
    {confirm ? <div className="storage-settings-confirm" role="group" aria-label={t('确认降低上限')}>
      <p>{t('降低上限会淘汰超过新上限的旧条目。是否继续？')}</p>
      <div className="heading-actions">
        <button type="button" className="button" onClick={() => setConfirm(undefined)}>{t('取消')}</button>
        <button type="button" className="button primary" onClick={() => void apply(confirm)}>{t('确认降低上限')}</button>
      </div>
    </div> : <div className="storage-settings-save heading-actions">
      {saved && <span role="status" className="muted">{t('数据与日志设置已保存。')}</span>}
      <button type="submit" className="button primary" disabled={!ready || busy || !changed}><Save size={14} />{t(busy ? '正在保存设置…' : '保存设置')}</button>
    </div>}
  </form>;
}
