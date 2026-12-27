import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { Download, Save, Trash2, Upload } from 'lucide-react';
import type { Appearance } from './appearance';
import { finishBeforeExit } from './DesktopLifecycle';
import { useLanguage } from './i18n';
import { makeId } from './model';
import { needsFileInput, openThemeFile, saveThemeFile, themeDirectory } from './themeFiles';
import { decodeTheme, encodeTheme, themeNameLimit, themePalette, uniqueThemeName, type AppearanceSettings, type ThemePalette } from './themes';

export function ThemeLibrary({ settings, update, appearance, currentName }: {
  settings: AppearanceSettings;
  update: Dispatch<SetStateAction<AppearanceSettings>>;
  appearance: Appearance;
  currentName: string;
}) {
  const { t } = useLanguage();
  const fileInput = useRef<HTMLInputElement>(null);
  const [directory, setDirectory] = useState('');
  const [name, setName] = useState('');
  const [mode, setMode] = useState<'copy' | 'export' | 'delete'>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const saved = settings.savedThemes ?? [];
  const active = saved.find(({ id }) => id === settings.activeThemeId);

  useEffect(() => { void themeDirectory().then(setDirectory).catch(() => setDirectory('')); }, []);
  useEffect(() => { setMode(undefined); setError(''); }, [active?.id, settings.theme]);
  useEffect(() => {
    if (!status) return;
    const timer = window.setTimeout(() => setStatus(''), 6000);
    return () => window.clearTimeout(timer);
  }, [status]);

  function addTheme(title: string, palette: ThemePalette) {
    const id = makeId();
    update((current) => {
      const themes = current.savedThemes ?? [];
      const entry = { id, name: uniqueThemeName(title, themes), palette };
      return { ...current, activeThemeId: id, savedThemes: [...themes, entry] };
    });
  }

  async function transfer(action: 'import' | 'export' | 'copy', file?: File) {
    if (busy) return;
    setError('');
    setStatus('');
    setBusy(true);
    try {
      if (action === 'import') {
        const source = await openThemeFile(file);
        if (!source) return;
        try {
          const theme = decodeTheme(source.contents, appearance);
          addTheme(theme.name, theme.palette);
          setStatus(t('已导入主题「{name}」', { name: uniqueThemeName(theme.name, saved) }));
        } catch {
          setError(t('无法导入主题。请选择有效的 Zeloc I&M Studio 主题 JSON 文件。'));
        }
        return;
      }
      const title = action === 'copy' ? uniqueThemeName(name.trim(), saved) : name.trim();
      const palette = themePalette(appearance);
      const path = await saveThemeFile(title, encodeTheme({ name: title, palette }));
      // 取消或写入失败时保留草稿，避免出现没有对应文件的新主题。
      if (!path) return;
      if (action === 'copy') addTheme(title, palette);
      setStatus(t('主题文件已保存到 {path}', { path }));
      setMode(undefined);
    } catch (reason) {
      if (reason instanceof DOMException && reason.name === 'AbortError') return;
      setError(t(action === 'import' ? '请选择有效的主题 JSON 文件，大小不超过 1 MiB，并检查读取权限。' : '主题文件保存失败，请检查文件名和目录写入权限。'));
    } finally {
      setBusy(false);
    }
  }

  function edit(next?: typeof mode) {
    setError('');
    setStatus('');
    setMode(next);
    if (next === 'export') setName(currentName);
    if (next === 'copy') setName(uniqueThemeName(currentName, [...saved, { name: currentName }]));
  }

  return <div className="theme-library" aria-busy={busy}>
    <div className="theme-picker-library">
      <label className="theme-library-select">
        <span>{t('已保存主题')}</span>
        <select value={active?.id ?? ''} aria-label={t('已保存主题')} disabled={busy || !saved.length}
          onChange={(event) => {
            const activeThemeId = event.currentTarget.value;
            edit();
            update((current) => ({ ...current, activeThemeId }));
          }}>
          <option value="" disabled>{t(saved.length ? '选择已保存主题' : '暂无已保存主题')}</option>
          {saved.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
        </select>
      </label>
      {active && <button type="button" className="button" title={t('删除主题')} aria-label={t('删除主题')}
        disabled={busy} aria-expanded={mode === 'delete'} onClick={() => edit(mode === 'delete' ? undefined : 'delete')}>
        <Trash2 size={14} />
      </button>}
      <div className="theme-file-actions">
        <input hidden ref={fileInput} type="file" accept=".json,application/json" onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) void finishBeforeExit(transfer('import', file));
        }} />
        <button type="button" className="button" disabled={busy} onClick={() => {
          edit();
          if (needsFileInput()) fileInput.current?.click();
          else void finishBeforeExit(transfer('import'));
        }}><Upload size={14} />{t('导入主题')}</button>
        <button type="button" className="button" disabled={busy} title={t('仅导出文件，保留当前主题。')}
          aria-expanded={mode === 'export'} onClick={() => edit(mode === 'export' ? undefined : 'export')}>
          <Download size={14} />{t('导出当前主题')}
        </button>
        <button type="button" className="button" disabled={busy} title={t('保存副本并切换到新主题。')}
          aria-expanded={mode === 'copy'} onClick={() => edit(mode === 'copy' ? undefined : 'copy')}>
          <Save size={14} />{t('另存为主题')}
        </button>
      </div>
    </div>
    {(mode === 'copy' || mode === 'export') && <form key={mode} className="theme-manager-row" data-exit-draft={name.trim() ? 'dirty' : undefined}
      onSubmit={(event) => { event.preventDefault(); if (!busy && name.trim()) void finishBeforeExit(transfer(mode)); }}>
      <label htmlFor="theme-copy-name">{t('主题名称')}</label>
      <input id="theme-copy-name" autoFocus onFocus={(event) => event.currentTarget.select()} type="text" value={name} maxLength={themeNameLimit} disabled={busy}
        onChange={(event) => setName(event.target.value)} />
      <button type="button" className="text-button" disabled={busy} onClick={() => edit()}>{t('取消')}</button>
      <button type="submit" className="button primary" disabled={busy || !name.trim()}>{t('选择位置并保存')}</button>
    </form>}
    {mode === 'delete' && active && <div className="theme-delete">
      <span>{t('从列表移除「{name}」？磁盘文件会保留。', { name: active.name })}</span>
      <button type="button" className="text-button" onClick={() => edit()}>{t('取消')}</button>
      <button type="button" className="text-button theme-delete-confirm" onClick={() => {
        update((current) => ({ ...current, activeThemeId: undefined, savedThemes: current.savedThemes?.filter(({ id }) => id !== active.id) }));
        edit();
      }}>{t('确认删除')}</button>
    </div>}
    {error ? <p className="form-error" role="alert">{error}</p>
      : (status || directory) && <p className="theme-file-info" role="status">{status || t('默认主题文件夹 · {path}', { path: directory })}</p>}
  </div>;
}
