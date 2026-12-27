import { useEffect, useRef, useState } from 'react';
import { AboutProject } from './AboutProject';
import { version } from '../package.json';
import type { Dispatch, SetStateAction } from 'react';
import { Activity, HardDrive, Info, Crosshair, FolderOpen, GitBranch, LayoutDashboard, LoaderCircle, Moon, Palette, RotateCcw, Search, SlidersHorizontal, Sun, Type, Volume2 } from 'lucide-react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { useLanguage } from './i18n';
import { DriverManagement } from './DriverManagement';
import type { Device } from './model';
import { ProductBrand, productNameZh } from './ProductBrand';
import type { Language, MessageKey } from './i18n';
import { accentColors, colorScheme, cursorKinds, cursorLineStyles, cursorMarkerStyles, defaultAppearance, globalColor, instrumentColor, selectedFont, useAppearance, workflowColor, workflowCss } from './appearance';
import type { AccentColor, Appearance, CornerShape, CursorAppearance, CursorKind, GlobalColor, Instrument, InterfaceFontKey, Theme, WorkflowColor } from './appearance';
import { ColorField } from './AppearanceFields';
import { WorkbenchAppearanceSettings } from './WorkbenchAppearanceSettings';
import { BrandMarqueeSettings } from './BrandMarqueeSettings';
import type { BrandMarqueeOptions } from './useBrandMarquee';
import { Dialog } from './Dialog';
import { ThemeLibrary } from './ThemeLibrary';
import { InstrumentAppearanceFields } from './InstrumentAppearanceFields';
import { buttonSoundOptions, playButtonSound, restoreButtonSound } from './buttonSounds';
import type { ButtonSound } from './buttonSounds';
import { appearancePalette, builtInAppearance, chooseTheme } from './themes';
import type { AppearanceSettings } from './themes';
import { DataStorageSettings } from './DataStorageSettings';
import type { DataStorageSettingsProps } from './DataStorageSettings';

const themeOptions = [
  { id: 'default', label: '默认', icon: Palette },
  { id: 'light', label: '浅色', icon: Sun },
  { id: 'dark', label: '深色', icon: Moon },
  { id: 'studio-light', label: '冷调白', icon: Sun },
  { id: 'studio-dark', label: '深空黑', icon: Moon },
  { id: 'custom', label: '自定义', icon: Palette },
] as const;

const appearanceSections = [
  { id: 'appearance', label: '界面与字体', icon: Type },
  { id: 'colors', label: '全局配色', icon: Palette },
  { id: 'workbench', label: '工作台外观', icon: LayoutDashboard },
  { id: 'instrument', label: '设备外观', icon: Activity },
  { id: 'workflow', label: '工作流配色', icon: GitBranch },
  { id: 'cursors', label: '图表光标', icon: Crosshair },
] as const;
type AppearanceSection = typeof appearanceSections[number]['id'];

const cornerFonts: [CornerShape, MessageKey][] = [['square', '方角字体'], ['rounded', '圆角字体']];
const fontFields: [InterfaceFontKey, 'chinese' | 'latin' | 'mono', MessageKey][] = [
  ['chineseFont', 'chinese', '中文字体'], ['latinFont', 'latin', '英文字体'], ['monoFont', 'mono', '等宽字体'],
];

const accentFields: [AccentColor | 'accent', MessageKey][] = [
  ['accent', '主强调色'], ['accent-solid', '主按钮颜色'], ['accent-active', '激活与选中'],
  ['accent-focus', '焦点描边'], ['accent-line', '强调描边'], ['accent-fill', '强调底色'], ['accent-trim', '装饰线颜色'],
];

const statusFields: [GlobalColor, MessageKey][] = [
  ['teal', '正常与成功'], ['sky', '信息提示'], ['amber', '警告'], ['danger', '报警与错误'], ['danger-fill', '报警背景'],
];

const globalGroups: { label: MessageKey; fields: [GlobalColor, MessageKey][] }[] = [
  { label: '界面区域', fields: [['background', '背景色'], ['bar', '工具栏底色'], ['header', '顶部导航背景'], ['sidebar', '侧栏背景'], ['panel', '面板背景'], ['raised', '控件背景'], ['input', '输入框背景']] },
  { label: '文字与边框', fields: [['text', '前景文字'], ['muted', '次要文字'], ['dim', '弱化文字'], ['line', '边框'], ['strong-line', '强调边框'], ['selection', '文字选中色']] },
  { label: '状态颜色', fields: statusFields },
];

const cursorLabels = { trend: '曲线光标', waveform: '波形光标' } satisfies Record<CursorKind, MessageKey>;
const cursorLineLabels = { solid: '实线', dashed: '虚线', dotted: '点线' } satisfies Record<NonNullable<CursorAppearance['line']>, MessageKey>;
const cursorMarkerLabels = { filled: '实心', hollow: '空心' } satisfies Record<NonNullable<CursorAppearance['marker']>, MessageKey>;

const workflowGroups: { label: MessageKey; fields: [WorkflowColor, MessageKey][] }[] = [
  { label: '画布与节点', fields: [['canvas', '画布背景'], ['grid', '画布网点'], ['panel', '面板背景'], ['node', '节点背景'],
    ['border', '节点边框'], ['text', '前景文字'], ['muted', '次要文字']] },
  { label: '节点分类与连线', fields: [['instrument', '仪器节点'], ['flow', '流程节点'], ['analysis', '分析与模拟'],
    ['edge', '连线颜色'], ['selection', '选中颜色']] },
  { label: '运行状态与曲线', fields: [['running', '运行中颜色'], ['success', '完成颜色'], ['failure', '失败颜色'],
    ['trace', '主曲线'], ['trace-secondary', '辅助曲线']] },
];

const instruments: { id: Instrument; label: MessageKey }[] = [
  { id: 'dmm', label: '数字万用表' },
  { id: 'supply', label: '直流电源' },
  { id: 'scope', label: '数字示波器' },
  { id: 'generator', label: '任意波形发生器' },
];

declare global {
  interface Window {
    queryLocalFonts?: () => Promise<{ family: string }[]>;
  }
}

export function SettingsDialog({ settings, devices, manageDriver, update, close, initialSection = 'appearance', brandMarquee, buttonSound, changeButtonSound, dataStorage }: {
  settings: AppearanceSettings;
  devices: Device[];
  manageDriver: (id:string) => void;
  update: Dispatch<SetStateAction<AppearanceSettings>>;
  close: () => void;
  initialSection?: 'appearance' | 'workflow';
  brandMarquee: BrandMarqueeOptions;
  buttonSound: ButtonSound;
  dataStorage: DataStorageSettingsProps;
  changeButtonSound: (sound: ButtonSound) => void;
}) {
  const appearance = useAppearance();
  const { t } = useLanguage();
  const [page, setPage] = useState<'theme' | 'app' | 'data' | 'drivers' | 'about'>('theme');
  const [section, setSection] = useState<AppearanceSection>(initialSection);
  const scrollArea = useRef<HTMLDivElement>(null);
  const [instrument, setInstrument] = useState<Instrument>('dmm');
  const [systemFonts, setSystemFonts] = useState<string[]>([]);
  const [fontSearchPending, setFontSearchPending] = useState(false);
  const [fontStatus, setFontStatus] = useState('');
  const activeTheme = settings.savedThemes?.find(({ id }) => id === settings.activeThemeId);
  const activeThemeName = activeTheme?.name ?? t(themeOptions.find(({ id }) => id === appearance.theme)?.label ?? '自定义');
  const options = appearance.instruments?.[instrument] ?? {};
  const accentOverrides = (Object.keys(accentColors) as AccentColor[]).filter((key) => appearance.colors?.[key] !== undefined);
  const sectionLabel = appearanceSections.find(({ id }) => id === section)!.label;

  useEffect(() => {
    if (isTauri()) void loadSystemFonts();
  }, []);

  async function loadSystemFonts() {
    setFontSearchPending(true);
    setFontStatus(isTauri() ? t('正在读取系统字体…') : t('请在浏览器中允许读取字体，等待后可手动输入。'));
    let browserTimeout: number | undefined;
    try {
      let families: string[];
      if (isTauri()) {
        families = await invoke<string[]>('list_system_fonts');
      } else {
        if (!window.queryLocalFonts) {
          setFontStatus(t('当前浏览器不支持读取系统字体。可手动输入字体名称，桌面版会列出全部字体。'));
          return;
        }
        const localFonts = window.queryLocalFonts().then((fonts) => fonts.map(({ family }) => family));
        families = await Promise.race([localFonts, new Promise<string[]>((_, reject) => {
          browserTimeout = window.setTimeout(() => reject(new Error('Local font access timed out')), 15000);
        })]);
      }
      const uniqueFamilies = [...new Set(families.map((family) => family.trim()).filter(Boolean))]
        .sort((left, right) => left.localeCompare(right, appearance.language));
      setSystemFonts(uniqueFamilies);
      setFontStatus(t('已读取 {count} 种系统字体', { count: uniqueFamilies.length }));
    } catch {
      setFontStatus(t('读取系统字体失败或等待授权超时。可手动输入字体名称。'));
    } finally {
      if (browserTimeout !== undefined) window.clearTimeout(browserTimeout);
      setFontSearchPending(false);
    }
  }

  function change(next: Appearance) {
    const { theme } = next;
    const palette = appearancePalette(next);
    update((current) => {
      if (!activeTheme) {
        return theme === 'custom' ? { ...current, ...palette }
          : { ...current, builtInPalettes: { ...current.builtInPalettes, [theme]: palette } };
      }
      return {
        ...current,
        savedThemes: current.savedThemes?.map((saved) => saved.id === activeTheme.id ? { ...saved, palette } : saved),
      };
    });
  }

  function selectTheme(theme: Theme, activeThemeId?: string) {
    update((current) => chooseTheme(current, theme, activeThemeId));
  }

  function changeGlobal(key: GlobalColor, color: string) {
    if (key === 'background' || key === 'accent') change({ ...appearance, [key]: color });
    else change({ ...appearance, colors: { ...appearance.colors, [key]: color } });
  }

  function resetAccentRoles() {
    const colors = { ...appearance.colors };
    for (const key of accentOverrides) delete colors[key];
    change({ ...appearance, colors });
  }

  function updateInstrument(next: typeof options) {
    change({ ...appearance, instruments: { ...appearance.instruments, [instrument]: next } });
  }

  function updateCursor(kind: CursorKind, patch: CursorAppearance) {
    change({ ...appearance, cursors: { ...appearance.cursors, [kind]: { ...appearance.cursors?.[kind], ...patch } } });
  }

  function resetSection() {
    const preset = appearance.theme === 'custom' ? appearance.themeStyle ?? colorScheme(appearance) : appearance.theme;
    const defaults = builtInAppearance(defaultAppearance, preset);
    switch (section) {
      case 'appearance':
        change({ ...appearance, cornerShape: defaults.cornerShape, headerWaveform: defaults.headerWaveform,
          fontsByCorner: defaults.fontsByCorner, chineseFont: defaults.chineseFont, latinFont: defaults.latinFont, monoFont: defaults.monoFont });
        update((current) => ({ ...current, studioStyle: 'studio', meterReadoutFormat: 'engineering' }));
        break;
      case 'colors':
        change({ ...appearance, accent: defaults.accent, background: defaults.background, colors: defaults.colors });
        break;
      case 'cursors': change({ ...appearance, cursors: defaults.cursors }); break;
      case 'workbench': change({ ...appearance, workbench: defaults.workbench }); break;
      case 'instrument': updateInstrument(defaults.instruments?.[instrument] ?? { display: 'vfd', trace: 'line' }); break;
      case 'workflow': change({ ...appearance, workflow: defaults.workflow }); break;
    }
  }

  function selectPage(nextPage: typeof page) {
    setPage(nextPage);
    if (scrollArea.current) scrollArea.current.scrollTop = 0;
  }

  function selectSection(nextSection: AppearanceSection) {
    setSection(nextSection);
    if (scrollArea.current) scrollArea.current.scrollTop = 0;
  }

  return (
    <Dialog title={t('设置')} className="appearance-dialog" close={close}>
      <div className="segmented settings-sections settings-pages" role="group" aria-label={t('设置')}>
        <button type="button" aria-pressed={page === 'theme'} onClick={() => selectPage('theme')}><Palette size={14} />{t('总体外观')}</button>
        <button type="button" aria-pressed={page === 'app'} onClick={() => selectPage('app')}><SlidersHorizontal size={14} />{t('常规设置')}</button>
        <button type="button" aria-pressed={page === 'data'} onClick={() => selectPage('data')}><FolderOpen size={14} />{t('数据与日志')}</button>
        <button type="button" aria-pressed={page === 'drivers'} onClick={() => selectPage('drivers')}><HardDrive size={14} />{t('驱动管理')}</button>
        <button type="button" aria-pressed={page === 'about'} onClick={() => selectPage('about')}><Info size={14} />{t('关于')}</button>
      </div>
      <div className="settings-scroll" ref={scrollArea}>
      {page === 'theme' && <>
        <div className="theme-picker">
          <fieldset className="theme-picker-presets">
            <legend>{t('主题')}</legend>
            <div className="theme-options">
              {themeOptions.map(({ id, label, icon: Icon }) => {
                const preview = id === 'custom' ? appearance : builtInAppearance(settings, id);
                return (
                  <button type="button" className="theme-option" key={id} aria-pressed={!activeTheme && appearance.theme === id} onClick={() => selectTheme(id)}>
                    <span className="theme-option-name"><Icon size={14} />{t(label)}</span>
                    <span className="theme-swatch" aria-hidden="true" style={{
                      backgroundColor: preview.background, borderColor: globalColor(preview, 'strong-line'),
                    }}>
                      <i style={{ backgroundColor: preview.accent }} />
                      <i style={{ backgroundColor: globalColor(preview, 'amber') }} />
                      <i style={{ backgroundColor: globalColor(preview, 'teal') }} />
                    </span>
                  </button>
                );
              })}
            </div>
          </fieldset>
          <ThemeLibrary settings={settings} update={update} appearance={appearance} currentName={activeThemeName} />
        </div>
        <div className="theme-editor">
          <nav className="theme-editor-sections" aria-label={t('主题外观分类')}>
            <div role="group" aria-label={t('基础外观')}>
              {appearanceSections.slice(0, 2).map(({ id, label, icon: Icon }) =>
                <button type="button" key={id} aria-pressed={section === id} aria-controls="theme-section-panel" onClick={() => selectSection(id)}>
                  <Icon size={15} aria-hidden="true" />{t(label)}
                </button>)}
            </div>
            <div role="group" aria-label={t('页面外观')}>
              {appearanceSections.slice(2).map(({ id, label, icon: Icon }) =>
                <button type="button" key={id} aria-pressed={section === id} aria-controls="theme-section-panel" onClick={() => selectSection(id)}>
                  <Icon size={15} aria-hidden="true" />{t(label)}
                </button>)}
            </div>
          </nav>
          <section className="theme-editor-panel" id="theme-section-panel" aria-labelledby="theme-section-title">
            <div className="theme-editor-heading">
              <h3 id="theme-section-title">{t(sectionLabel)}</h3>
              <button type="button" className="text-button" onClick={resetSection}><RotateCcw size={14} />
                {t(section === 'instrument' ? '恢复当前仪器外观' : '恢复本页默认值')}
              </button>
            </div>
          {section === 'appearance' ? (
            <div className="appearance-body">
              <div className="interface-options">
                <fieldset>
                  <legend>{t('边角样式')}</legend>
                  <div className="segmented settings-sections" role="group" aria-label={t('边角样式')}>
                    <button type="button" aria-pressed={appearance.cornerShape !== 'rounded'}
                      onClick={() => change({ ...appearance, cornerShape: 'square' })}>{t('方角')}</button>
                    <button type="button" aria-pressed={appearance.cornerShape === 'rounded'}
                      onClick={() => change({ ...appearance, cornerShape: 'rounded' })}>{t('圆角')}</button>
                  </div>
                </fieldset>
                <fieldset className="interface-style-picker" title={t('界面样式独立于配色主题设置，切换主题时会保留。')}>
                  <legend>{t('界面样式')}</legend>
                  <div className="segmented settings-sections" role="group" aria-label={t('界面样式')}>
                    <button type="button" aria-pressed={settings.studioStyle !== 'classic'}
                      onClick={() => update((current) => ({ ...current, studioStyle: 'studio' }))}>
                      {t('Studio 样式')}
                    </button>
                    <button type="button" aria-pressed={settings.studioStyle === 'classic'}
                      onClick={() => update((current) => ({ ...current, studioStyle: 'classic' }))}>
                      {t('基础样式')}
                    </button>
                  </div>
                </fieldset>
                <label>
                  <span>{t('顶栏波形')}</span>
                  <select value={appearance.headerWaveform === 'static' ? 'static' : 'cycle'} onChange={(event) => {
                    const headerWaveform = event.currentTarget.value === 'static' ? 'static' : 'cycle';
                    change({ ...appearance, headerWaveform });
                  }}>
                    <option value="cycle">{t('自动轮播')}</option>
                    <option value="static">{t('静态正弦波')}</option>
                  </select>
                </label>
                <label>
                  <span>{t('万用表读数格式')}</span>
                  <select value={appearance.meterReadoutFormat ?? 'engineering'} onChange={(event) => {
                    const meterReadoutFormat = event.currentTarget.value === 'range' ? 'range' : 'engineering';
                    update((current) => ({ ...current, meterReadoutFormat }));
                  }}>
                    <option value="engineering">{t('自动工程单位')}</option>
                    <option value="range">{t('按量程固定单位')}</option>
                  </select>
                </label>
              </div>
              <fieldset className="palette-group"><legend>{t('界面字体')}</legend>
                <div className="corner-font-groups">
                  {cornerFonts.map(([shape, title]) => <fieldset className="corner-font-group" key={shape}>
                    <legend>{t(title)}</legend>
                    <div className="font-picker-grid">
                      {fontFields.map(([key, language, label]) => <label className="font-picker" key={key}>{t(label)}
                        <input list="labdeck-system-font-list" value={appearance.fontsByCorner?.[shape]?.[key] ?? ''}
                          placeholder={selectedFont(appearance[key], language)} autoComplete="off"
                          onChange={(event) => {
                            const name = event.currentTarget.value;
                            change({ ...appearance, fontsByCorner: { ...appearance.fontsByCorner,
                              [shape]: { ...appearance.fontsByCorner?.[shape], [key]: name },
                            } });
                          }} />
                      </label>)}
                    </div>
                  </fieldset>)}
                </div>
                <datalist id="labdeck-system-font-list">
                  {[...new Set(['Maple Mono NF CN', 'Inter Variable', 'IBM Plex Mono', 'Microsoft YaHei UI', ...systemFonts])].map((family) => <option value={family} key={family} />)}
                </datalist>
                <div className="font-picker-footer">
                  <button type="button" className="button" disabled={fontSearchPending} onClick={() => void loadSystemFonts()}>
                    {fontSearchPending ? <LoaderCircle size={14} className="spin" /> : <Search size={14} />}{t('读取系统字体')}
                  </button>
                  <span role="status">{fontStatus || t('切换边角样式时应用对应字体。留空沿用原字体。')}</span>
                </div>
              </fieldset>
            </div>
          ) : section === 'cursors' ? (
            <div className="appearance-body">
                <div className="cursor-settings">
                  {cursorKinds.map((kind) => {
                    const style = appearance.cursors?.[kind];
                    return <div className="cursor-settings-item" key={kind} role="group" aria-label={t(cursorLabels[kind])}>
                      <h3>{t(cursorLabels[kind])}</h3>
                      <div className="tool-fields">
                        <label>{t('光标线型')}<select value={style?.line ?? ''} onChange={(event) =>
                          updateCursor(kind, { line: (event.target.value || undefined) as CursorAppearance['line'] })}>
                          <option value="">{t('默认线型')}</option>
                          {cursorLineStyles.map((line) => <option key={line} value={line}>{t(cursorLineLabels[line])}</option>)}
                        </select></label>
                        <label>{t('光标标记')}<select value={style?.marker ?? 'filled'} onChange={(event) =>
                          updateCursor(kind, { marker: event.target.value as CursorAppearance['marker'] })}>
                          {cursorMarkerStyles.map((marker) => <option key={marker} value={marker}>{t(cursorMarkerLabels[marker])}</option>)}
                        </select></label>
                      </div>
                      <ColorField label={t('光标颜色')} value={style?.color ?? instrumentColor(appearance, 'dmm', 'screen-cursor')}
                        change={(color) => updateCursor(kind, { color })} />
                      <button type="button" className="text-button" disabled={!style?.color} onClick={() => updateCursor(kind, { color: undefined })}>
                        <RotateCcw size={13} />{t('沿用图表配色')}
                      </button>
                    </div>;
                  })}
                </div>
            </div>
          ) : section === 'colors' ? (
            <div className="appearance-body">
              <fieldset className="palette-group">
                <legend>{t('强调色')}</legend>
                <div className="custom-colors">
                  {accentFields.map(([key, label]) => <ColorField key={key} label={t(label)} value={globalColor(appearance, key)} change={(color) => changeGlobal(key, color)} />)}
                </div>
                <button type="button" className="text-button" disabled={!accentOverrides.length} onClick={resetAccentRoles}>
                  <RotateCcw size={13} />{t('恢复联动配色')}
                </button>
              </fieldset>
              {globalGroups.map((group) => <fieldset className="palette-group" key={group.label}>
                <legend>{t(group.label)}</legend>
                {group.fields === statusFields && <div className="theme-status-preview" aria-hidden="true">
                  {statusFields.slice(0, 4).map(([key, label]) => <span key={key} style={{ color: globalColor(appearance, key) }}><i />{t(label)}</span>)}
                </div>}
                <div className="custom-colors">
                  {group.fields.map(([key, label]) => <ColorField key={key} label={t(label)} value={globalColor(appearance, key)} change={(color) => changeGlobal(key, color)} />)}
                </div>
              </fieldset>)}
            </div>
          ) : section === 'workbench' ? (
            <WorkbenchAppearanceSettings change={(workbench) => change({ ...appearance, workbench })} />
          ) : section === 'instrument' ? (
            <div className="appearance-body">
              <div className="segmented instrument-options" role="group" aria-label={t('仪器外观')}>
                {instruments.map(({ id, label }) => <button type="button" key={id} aria-pressed={instrument === id} onClick={() => setInstrument(id)}>{t(label)}</button>)}
              </div>
              <p className="muted instrument-default-hint">{t('设备面板默认使用此处的外观，可在单台设备中覆盖。')}</p>
              <InstrumentAppearanceFields instrument={instrument} options={options} change={updateInstrument} />
            </div>
          ) : (
            <div className="appearance-body">
              <div className="workflow-palette-preview" style={workflowCss(appearance)} aria-hidden="true">
                <span data-node-group="instrument">{t('仪器节点')}</span>
                <span data-node-group="flow">{t('流程节点')}</span>
                <span data-node-group="analysis">{t('分析与模拟')}</span>
              </div>
              {workflowGroups.map(({ label, fields }) => <fieldset className="palette-group" key={label}>
                <legend>{t(label)}</legend>
                <div className="custom-colors">
                  {fields.map(([key, name]) => <ColorField key={key} label={t(name)} value={workflowColor(appearance, key)}
                    change={(color) => change({ ...appearance, workflow: { ...appearance.workflow, [key]: color } })} />)}
                </div>
              </fieldset>)}
            </div>
          )}
          </section>
        </div>
      </>}
      {page === 'app' && <div className="appearance-body">
        <label className="appearance-language">
          <strong>{t('界面语言')}</strong>
          <select value={appearance.language} onChange={(event) => {
            const language = event.target.value as Language;
            update((current) => ({ ...current, language }));
          }}>
            <option value="zh-CN" lang="zh-CN">简体中文</option><option value="en" lang="en">English</option>
          </select>
        </label>
        <div className="button-sound-setting">
          <label className="appearance-language">
            <strong>{t('按键音效')}</strong>
            <select value={buttonSound} onChange={(event) => changeButtonSound(restoreButtonSound(event.target.value))}>
              {Object.entries(buttonSoundOptions).map(([id, label]) => <option value={id} key={id}>{t(label)}</option>)}
            </select>
          </label>
          <button type="button" className="button" disabled={buttonSound === 'off'} data-preview-sound
            onClick={() => void playButtonSound(buttonSound)}><Volume2 size={15} />{t('试听')}</button>
        </div>
        <BrandMarqueeSettings {...brandMarquee} />
      </div>}
      {page === 'drivers' && <DriverManagement devices={devices} manageDriver={manageDriver} />}
      {page === 'data' && <DataStorageSettings {...dataStorage} />}
      {page === 'about' && (
        <section className="help-content">
          <ProductBrand />
          <p>{appearance.language === 'en' ? 'Instrumentation & Measurement' : productNameZh} · <span className="mono">v{version}</span></p>
          <AboutProject />
          <details className="about-credits"><summary>{t('快速入门')}</summary>
            <p>{t('用四台模拟仪器体验统一工作台、采集记录和扩展面板。')}</p>
            <ul>
              <li>{t('在「工作台」创建多设备联调布局。在「设备」选择仪器，打开单机面板。')}</li>
              <li>{t('悬停波形查看时间游标，点击可锁定位置。')}</li>
              <li>{t('编辑布局后可拖动读数卡，也可用卡片上的移动按钮。')}</li>
              <li>{t('在工作台添加数学控件，从曲线、波形或仪器读数计算频谱和统计。')}</li>
            </ul>
          </details>
        </section>
      )}
      </div>
      <div className="modal-actions settings-actions">
        {page === 'theme' && <span className="theme-save-status" role="status">{t('修改自动保存在应用内的「{name}」', { name: activeThemeName })}</span>}
        <button type="button" className="button primary" onClick={close}>{t('关闭')}</button>
      </div>
    </Dialog>
  );
}
