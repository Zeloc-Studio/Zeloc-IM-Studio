import { useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookOpen, Send } from 'lucide-react';
import { commandProfileFor, deviceCommandList, uniqueCommands } from './catalog';
import { useCatalog } from './CatalogContext';
import { Dialog } from './Dialog';
import type { CommandReply } from './engine';
import { useLanguage } from './i18n';
import { commandTargetHints, CommandHistory, DeviceCatalog } from './InstrumentPanel';
import { TerminalCommandInput } from './TerminalCommandInput';
import { isReadCommand } from './terminalSyntax';
import { physicalCommandIssue, physicalCommandKind } from './terminalScriptModel';
import type { Exchange } from './InstrumentPanel';
import type { Device } from './model';
import type { WorkbenchWidget } from './workbench';

type Mode = 'read' | 'control';

export function CommandWidget({ widget, devices, chooseDevice, exchanges, targetMode, runCommand, controlsHost }: {
  widget: WorkbenchWidget;
  devices: Device[];
  chooseDevice: (id?: string) => void;
  exchanges: Exchange[];
  targetMode: keyof typeof commandTargetHints;
  runCommand?: (device: Device, command: string) => Promise<CommandReply>;
  controlsHost?: HTMLElement | null;
}) {
  const { t } = useLanguage();
  const { profiles, models } = useCatalog();
  const [mode, setMode] = useState<Mode>('read');
  const [draft, setDraft] = useState('');
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const modeHint = useId();
  const draftHint = useId();
  const targetHint = useId();
  const sending = useRef(false);
  const device = devices.find(({ id }) => id === widget.commandDeviceId);
  const profile = device && commandProfileFor(device, profiles, models);
  const commands = useMemo(() => {
    if (!device) return [];
    return uniqueCommands([
      ...(widget.commandShortcuts ?? []).filter(({ deviceId }) => deviceId === device.id).map(({ command }) => command),
      ...deviceCommandList(device, profile),
      ...(profile?.commands.map(([command]) => command) ?? []),
    ]).filter((command) => {
      if (targetMode !== 'physical') return isReadCommand(command) === (mode === 'read');
      return physicalCommandKind(command) === (mode === 'read' ? 'query' : 'write');
    });
  }, [device, profile, widget.commandShortcuts, mode, targetMode]);
  const options = useMemo(() => commands.map((value) => ({ value })), [commands]);
  const history = useMemo(() => exchanges.filter(entry => entry.device === device?.id &&
    entry.reply.physical === (targetMode !== 'simulation')), [exchanges, device?.id, targetMode]);
  const value = draft.trim();
  const physicalKind = targetMode === 'physical' && value ? physicalCommandKind(value) : undefined;
  const invalid = targetMode === 'physical' && Boolean(value) && !physicalKind;
  const read = physicalKind ? physicalKind === 'query' : isReadCommand(value);
  const canSend = !!runCommand && !!device && !!value && !pending && !invalid && (read || mode === 'control');

  function load(value: string) {
    setDraft(value);
    setMode(isReadCommand(value) ? 'read' : 'control');
    setCatalogOpen(false);
  }

  async function send() {
    if (!canSend || !device || !runCommand || sending.current) return;
    sending.current = true;
    setPending(true);
    try {
      await runCommand(device, value);
    } finally {
      sending.current = false;
      setPending(false);
    }
  }

  const controls = controlsHost && <section className="widget-command widget-control-section" aria-label={t('命令')}>
    <div className="widget-command-target">
      <select aria-label={t('目标仪器')} value={widget.commandDeviceId ?? ''} disabled={pending}
        onChange={(event) => { chooseDevice(event.target.value || undefined); setDraft(''); }}>
        <option value="">{t('选择仪器')}</option>
        {widget.commandDeviceId && !device && <option value={widget.commandDeviceId} disabled>{t('来源已不可用')}</option>}
        {devices.map((item) => <option value={item.id} key={item.id}>{item.model} · {item.address}</option>)}
      </select>
      <div className="segmented" role="group" aria-label={t('命令')} aria-describedby={modeHint}>
        <button type="button" aria-pressed={mode === 'read'} disabled={pending} onClick={() => setMode('read')}>{t('读取')}</button>
        <button type="button" aria-pressed={mode === 'control'} disabled={pending} onClick={() => setMode('control')}>{t('控制')}</button>
      </div>
    </div>
    <p id={modeHint} className="muted">{t(mode === 'read' ? '读取用于查询仪器信息或读数，例如 *IDN?。'
      : '控制用于设置或操作仪器，例如修改量程。')}</p>
    <div className="widget-command-picker">
      <select aria-label={t('选择命令')} aria-describedby={device ? draftHint : undefined} value={commands.includes(draft) ? draft : ''} disabled={!device || pending}
        onChange={(event) => load(event.target.value)}>
        <option value="" disabled>{t('选择命令')}</option>
        {commands.map((command) => <option key={command} value={command}>{command}</option>)}
      </select>
      <button type="button" className="button icon-button" aria-label={t('仪器命令库')} title={t('仪器命令库')}
        disabled={!device || pending} onClick={() => setCatalogOpen(true)}><BookOpen size={15} /></button>
    </div>
    <form className="command-form" onSubmit={(event) => { event.preventDefault(); void send(); }}>
      <TerminalCommandInput value={draft} change={setDraft} options={options}
        describedBy={device ? draftHint + ' ' + targetHint : undefined} disabled={!device || pending}
        placeholder={mode === 'read' ? '*IDN?' : undefined} />
      <button type="submit" className="button primary icon-button" aria-label={t('发送指令')} title={t('发送指令')}
        disabled={!canSend}><Send size={14} /></button>
    </form>
    {device ? <>
      <p id={draftHint} className="muted">{t('选择命令会填入输入框。点击发送后执行。')}</p>
      <p id={targetHint} className="muted">{t(commandTargetHints[targetMode])}</p>
    </> : <p className="muted">{t('请先选择要发送指令的仪器。')}</p>}
    {pending && <span role="status" className="muted">{t('命令正在发送…')}</span>}
    {invalid ? <span className="form-error" role="status">{t(physicalCommandIssue(value))}</span>
      : mode === 'read' && value && !read && <span className="muted" role="status">{t('写入命令请切换到「控制」。')}</span>}
    {device && catalogOpen && <Dialog title={t('仪器命令库')} close={() => setCatalogOpen(false)} className="catalog-dialog">
      <DeviceCatalog device={device} load={load} />
    </Dialog>}
  </section>;
  return <>
    <section className="widget-command" aria-label={t('命令')}>
      {device && <div className="widget-result-caption mono">
        <span className="ellipsis" title={device.model}>{device.model}</span>
        {value && <span className="ellipsis" title={value}>{value}</span>}
        <span>{t(mode === 'read' ? '读取' : '控制')}</span>
      </div>}
      {device ? <CommandHistory canSend={Boolean(runCommand)} history={history} />
        : <p className="widget-result-empty muted">{t(widget.commandDeviceId ? '来源已不可用' : '未选择仪器')}</p>}
    </section>
    {controlsHost && createPortal(controls, controlsHost)}
  </>;
}
