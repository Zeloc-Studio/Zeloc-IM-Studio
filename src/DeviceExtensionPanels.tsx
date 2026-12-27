import { useRef, useState } from 'react';
import { Send } from 'lucide-react';
import { Dialog } from './Dialog';
import type { CommandReply } from './engine';
import type { ExtensionFor } from './extensions';
import { useLanguage } from './i18n';
import { commandTargetHints } from './InstrumentPanel';
import type { Device } from './model';
import './deviceExtensionPanels.css';

type Panel = ExtensionFor<'panel'>;
type TargetMode = keyof typeof commandTargetHints;
type PanelAction = Panel['contribution']['actions'][number];
type PanelCommand = { panelId: string; action: PanelAction };
type PanelResult = { command: string; reply: CommandReply };
export type DeviceCommand = (device: Device, command: string, simulatedReply?: string) => Promise<CommandReply>;

export function DeviceExtensionPanels({ panels, device, runCommand, targetMode, identity, resource }: {
  panels: Panel[];
  device: Device;
  runCommand?: DeviceCommand;
  targetMode: TargetMode;
  identity?: string;
  resource?: string;
}) {
  const { t } = useLanguage();
  const [review, setReview] = useState<PanelCommand>();
  const [pending, setPending] = useState<PanelCommand>();
  const [results, setResults] = useState<ReadonlyMap<string, PanelResult>>(() => new Map());
  const sending = useRef(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const canSend = Boolean(runCommand) && (targetMode === 'simulation' || targetMode === 'physical');

  async function send(request: PanelCommand) {
    const { panelId, action } = request;
    if (!canSend || !runCommand || sending.current) return;
    sending.current = true;
    setReview(undefined);
    setPending(request);
    try {
      const reply = await runCommand(device, action.command, targetMode === 'simulation' ? action.reply : undefined);
      setResults((previous) => new Map(previous).set(panelId, { command: action.command, reply }));
    } catch (error) {
      const reply = { response: error instanceof Error ? error.message : String(error), supported: false, error: true };
      setResults((previous) => new Map(previous).set(panelId, { command: action.command, reply }));
    } finally {
      sending.current = false;
      setPending(undefined);
    }
  }

  function select(panelId: string, action: PanelAction) {
    const request = { panelId, action };
    if (targetMode === 'physical') setReview(request);
    else void send(request);
  }

  return <section className="device-extension-panels" aria-label={t('设备扩展面板')}>
    <h2>{t('设备扩展面板')}</h2>
    <p className="muted">{t(commandTargetHints[targetMode])}</p>
    {panels.map(({ id, name, contribution }) => {
      const result = results.get(id);
      const busy = pending?.panelId === id;
      const error = result && (result.reply.error || !result.reply.supported);
      return <section key={id} className="panel device-extension-panel" aria-label={name}>
        <h3>{name}</h3>
        <div className="device-extension-controls">
          {contribution.actions.map((action, index) => (
            <button key={index} type="button" className="button" disabled={!canSend || Boolean(pending)}
              onClick={() => select(id, action)}>
              <Send size={14} aria-hidden="true" />
              <span>{action.label}<code>{action.command}</code></span>
            </button>
          ))}
        </div>
        {busy && <p className="muted" role="status">{t('执行中')} · <code>{pending.action.command}</code></p>}
        {!busy && result && <div className={'device-extension-result' + (error ? ' form-error' : '')}
          role={error ? 'alert' : 'status'}>
          <span>{t('发送')} · <code>{result.command}</code></span>
          <span>{t('应答')} · {t(targetMode === 'simulation' ? '模拟环境' : '实机')}</span>
          <pre>{result.reply.response || (error ? t('通讯指令执行失败') : '—')}</pre>
        </div>}
      </section>;
    })}
    {review && <Dialog title={t('确认发送插件指令')} close={() => setReview(undefined)}
      initialFocus={cancel} className="device-extension-confirm">
      <p>{t('目标仪器')} · <strong>{device.vendor} {device.model}</strong> · {t('实机')}</p>
      <p className="mono">{resource || device.address}</p>
      {identity && <p className="mono">{identity}</p>}
      <p className="muted">{t('发送后指令会在实机执行。设置和操作指令可能改变仪器状态。')}</p>
      <h3>{review.action.label}</h3>
      <pre className="terminal-script-review mono">{review.action.command}</pre>
      <div className="modal-actions">
        <button type="button" className="button" ref={cancel} onClick={() => setReview(undefined)}>{t('取消')}</button>
        <button type="button" className="button primary" disabled={!canSend || Boolean(pending)}
          onClick={() => void send(review)}>{t('发送指令')}</button>
      </div>
    </Dialog>}
  </section>;
}
