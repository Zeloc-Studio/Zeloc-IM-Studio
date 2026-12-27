import { useLanguage } from './i18n';
import { unsupportedResponse } from './engine';
import { memo, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { BookOpen, Network, Power, Radio, Send, Terminal, Usb } from 'lucide-react';
import { outputLimits, timeLabel } from './model';
import type { Device, Transport } from './model';
import type { CommandReply } from './engine';
import { CatalogView } from './CatalogView';
import { channelNames } from './deviceChannels';
import { catalogSources, commandProfileFor, deviceCommandList } from './catalog';
import { useCatalog } from './CatalogContext';
import { Dialog } from './Dialog';
import { commitOnBlur, parameterKey } from './generatorEdit';
import { reviewedFor, reviewedSuggestions } from './reviewedCatalog';
import { benchmeshReferenceFor } from './modelReferences';
import { TerminalScripts } from './TerminalScripts';
import { TerminalCommandInput, TerminalCommandText } from './TerminalCommandInput';
import { physicalCommandIssue, physicalCommandKind } from './terminalScriptModel';
import { continuitySettings, measurements, waves } from './instrumentSettings';
import type { DeviceSetting, Measurement, ScopeSettings } from './instrumentSettings';

export { defaultScope, defaultSetting, measurements, waves } from './instrumentSettings';
export type { DeviceSetting, Measurement, ScopeSettings } from './instrumentSettings';

const interfaceIcons = { LAN: Network, USB: Usb, 'RS-232': Terminal, GPIB: Radio };

export function InterfaceTag({ transport }: { transport: Transport }) {
  const Icon = interfaceIcons[transport];
  return <span className="interface-tag"><Icon size={11} />{transport}</span>;
}

// 档位直接取模拟引擎定义。实机控件只展示匹配到的驱动或用户配置支持的档位。
const simulatedModes = (Object.keys(measurements) as Measurement[]).map(mode => ({ mode, ranges: measurements[mode].ranges }));
export function meterModes() {
  return simulatedModes;
}

export { channelNames } from './deviceChannels';

export const timebaseOptions = [0.05, 0.1, 0.2, 0.5, 1];
export function formatTimebase(scale: number) {
  return scale < 1 ? Number((scale * 1000).toPrecision(4)) + ' µs/div' : Number(scale.toPrecision(4)) + ' ms/div';
}

export function toggleScopeChannel(scope: ScopeSettings, index: number): ScopeSettings {
  const channels: ScopeSettings['channels'] = [...scope.channels];
  channels[index] = !channels[index];
  return { ...scope, channels };
}

export interface Exchange {
  id: string;
  device: string;
  time: number;
  command: string;
  reply: CommandReply;
}

export const commandTargetHints = {
  simulation: '发送后由模拟环境应答。',
  physical: '发送后指令会在实机执行。设置和操作指令可能改变仪器状态。',
  ivi: '当前使用 IVI-C，请在设备面板读写属性或执行操作。发送原始命令需切换到 SCPI 直连。',
  offline: '实机发送需要先在设备面板连接仪器。',
} as const;

export function commandTargetMode(simulation: boolean, status?: { connected: boolean; canSendCommands: boolean }) {
  if (simulation) return 'simulation';
  if (!status?.connected) return 'offline';
  return status.canSendCommands ? 'physical' : 'ivi';
}

export function InstrumentTerminal({ device, exchanges, targetMode, runCommand, saveHistory, manageScripts = false, connectionId }: {
  device: Device; exchanges: Exchange[]; runCommand?: (device: Device, command: string, simulatedReply?:string, timeout?:number, generation?:number) => Promise<CommandReply>;
  targetMode: keyof typeof commandTargetHints;
  saveHistory?: (history: Exchange[]) => void;
  manageScripts?: boolean;
  connectionId?: number;
}) {
  const { t } = useLanguage();
  const { profiles, models } = useCatalog();
  const profile = commandProfileFor(device, profiles, models);
  const shortcuts = useMemo(() => deviceCommandList(device, profile), [device, profile]);
  const references = useMemo(() =>
    device.commandSet && device.commandSet.mode !== 'auto' ? [] : reviewedSuggestions(device),
    [device.kind, device.vendor, device.model, device.commandSet?.mode]);
  const suggestions = useMemo(() => [
    ...shortcuts.map((value) => ({ value })),
    ...(profile?.commands.map(([value, description]) => ({ value, description })) ?? []),
    ...references,
  ], [shortcuts, profile, references]);
  const [command, setCommand] = useState(shortcuts[0] ?? '');
  const [pending, setPending] = useState(false);
  const [scriptRunning, setScriptRunning] = useState(false);
  const transmission = useRef({ sending: false, scriptRunning: false });
  const [catalogOpen, setCatalogOpen] = useState(false);
  const targetHint = useId();
  const draftHint = useId();
  const history = useMemo(() => exchanges.filter((entry) => entry.device === device.id && (targetMode==='simulation'?entry.reply.physical===false:entry.reply.physical===true)), [exchanges, device.id,targetMode]);
  const invalid = targetMode === 'physical' && command.trim() && !physicalCommandKind(command.trim());

  async function send(value: string, fromScript = false, timeout?:number) {
    if (!runCommand || transmission.current.sending || transmission.current.scriptRunning !== fromScript || !value.trim()
      || (targetMode === 'physical' && !physicalCommandKind(value.trim()))) return;
    transmission.current.sending = true;
    setPending(true);
    try {
      return await runCommand(device, value.trim(), undefined, timeout, connectionId);
    } finally {
      transmission.current.sending = false;
      setPending(false);
    }
  }

  return <>
    <div className="command-panel">
      <button className="button" onClick={() => setCatalogOpen(true)}><BookOpen size={15} />{t('仪器命令库')}</button>
      <div className="command-shortcuts">
        {shortcuts.slice(0, 7).map((value) => (
          <button type="button" key={value} className="small-chip mono" title={t('填入终端')} onClick={() => setCommand(value)}>{value}</button>
        ))}
      </div>
      <CommandHistory history={history} canSend={Boolean(runCommand)} />
      {saveHistory && history.length > 0 && <button className="button" type="button" onClick={() => saveHistory(history)}>{t('保存到记录')}</button>}
      <form className="command-form" onSubmit={(event) => { event.preventDefault(); void send(command); }}>
        <TerminalCommandInput value={command} change={setCommand} options={suggestions} describedBy={draftHint + ' ' + targetHint} />
        <button type="submit" className="button primary" disabled={!runCommand || pending || scriptRunning || !command.trim() || Boolean(invalid)}>
          <Send size={14} />{t('发送指令')}
        </button>
      </form>
      <p id={draftHint} className={invalid ? 'form-error' : 'muted instrument-default-hint'}>{t(invalid ? physicalCommandIssue(command)
        : '输入指令查看补全，按方向键选择，Enter 或 Tab 填入。也可按 Ctrl+空格查看候选。')}</p>
      <p id={targetHint} className="muted instrument-default-hint">{t(commandTargetHints[targetMode])}</p>
      {manageScripts && <TerminalScripts device={device} key={device.id+':'+targetMode+':'+connectionId} targetMode={targetMode} deviceId={device.id}
        target={[device.vendor, device.model, device.address].filter(Boolean).join(' · ')} physical={targetMode === 'physical'}
        session={JSON.stringify([device.id, device.address, device.connection, device.identityQuery,
          device.iviLogicalName, connectionId, targetMode, Boolean(runCommand)])}
        busy={pending || scriptRunning} canSend={Boolean(runCommand)} send={(value,ms) => send(value, true,ms)} setScriptRunning={(running) => {
          transmission.current.scriptRunning = running;
          setScriptRunning(running);
        }} />}
    </div>
    {catalogOpen && <Dialog title={t('仪器命令库')} close={() => setCatalogOpen(false)} className="catalog-dialog">
      <DeviceCatalog device={device} load={(value) => { setCommand(value); setCatalogOpen(false); }} />
    </Dialog>}
  </>;
}

export const verticalScaleOptions = [0.5, 1, 2, 5];
export function ScopeControls({ scope, changeScope, channel, embedded = false }: {
  scope: ScopeSettings; changeScope: (value: ScopeSettings) => void; channel?: string; embedded?: boolean;
}) {
  const { t } = useLanguage();
  return <div className="scope-controls">
    <section className="inspector-section">
      <h3>{t('采集设置')}</h3>
      {!embedded && <label className="property"><span>{t('水平时基')}</span><select className="mono"
        value={scope.scale} onChange={(event) => changeScope({ ...scope, scale: Number(event.target.value) })}>
        {timebaseOptions.map((value) => <option key={value} value={value}>{formatTimebase(value)}</option>)}
      </select></label>}
      <label className="property"><span>{t('触发源')}</span><select className="mono"
        value={scope.triggerSource} onChange={(event) => changeScope({ ...scope, triggerSource: event.target.value })}>
        {channelNames.slice(0, scope.channels.length).map((channel) => <option key={channel}>{channel}</option>)}
      </select></label>
      <div className="property trigger-row"><span>{t('触发方式')}</span><div className="segmented mono">
        {['AUTO', 'NORM', 'SINGLE'].map((value) => <button type="button" key={value} aria-pressed={scope.trigger === value}
          onClick={() => changeScope({ ...scope, trigger: value })}>{value}</button>)}
      </div></div>
    </section>
    <section className="inspector-section channel-section">
      <h3>{t('模拟通道')}</h3>
      {scope.channels.map((enabled, index) => {
        const name = channelNames[index];
        if (channel && channel !== 'all' && channel !== name) return null;
        return <div className="channel-control" key={name}>
          <span className={'channel-badge channel-' + index}>{name}</span>
          <select aria-label={name + ' ' + t('垂直档位')} className="mono" value={scope.verticalScale[index]} onChange={(event) => {
            const next = [...scope.verticalScale];
            next[index] = Number(event.target.value);
            changeScope({ ...scope, verticalScale: next });
          }}>
            {verticalScaleOptions.map((value) => <option key={value} value={value}>{value.toFixed(1)} V/div</option>)}
          </select>
          {!embedded && <button className={'switch channel-' + index} type="button" role="switch"
            aria-label={name + ' ' + t('通道')} aria-checked={enabled}
            onClick={() => changeScope(toggleScopeChannel(scope, index))} />}
        </div>;
      })}
    </section>
  </div>;
}

export const CommandHistory = memo(function CommandHistory({ history, canSend = true }: { history: Exchange[]; canSend?: boolean }) {
  const { t } = useLanguage();
  return <div className="command-output" role="log" aria-label={t('命令应答记录')}>
    {history.length === 0 && <p>{t(canSend ? '发送一条指令以查看应答。' : '当前没有命令记录。')}</p>}
    {history.slice().reverse().map((entry) => <div className="exchange" key={entry.id}>
      <time>{timeLabel(entry.time)}</time>
      <span className="tx">› <TerminalCommandText value={entry.command} /><small> · {t(entry.reply.physical===undefined?'来源未知':entry.reply.physical?'实机':'模拟环境')}</small></span>
      <span className={entry.reply.supported ? 'rx' : 'warn'}>‹ {entry.reply.error
        ? t(entry.reply.physical ? '实机通讯失败' : '模拟引擎错误') + ' · ' + entry.reply.response
        : !entry.reply.supported && entry.reply.response === unsupportedResponse ? t(unsupportedResponse) : entry.reply.response}</span>
    </div>)}
  </div>;
});

export function DeviceCatalog({ device, load }: { device: Device; load: (command: string) => void }) {
  const { t } = useLanguage();
  const { profiles, models } = useCatalog();
  const profile = commandProfileFor(device, profiles, models);
  const commands = deviceCommandList(device, profile);
  const benchmesh = benchmeshReferenceFor(device);
  const matching = [profile, benchmesh, ...reviewedFor(device)].filter((item): item is NonNullable<typeof item> => Boolean(item?.commands.length));
  const [all, setAll] = useState(false);
  return <>
    <p className="catalog-match">{profile ? profile.name + ' · ' + t(catalogSources[profile.source]) : t(device.commandSet?.mode === 'custom' ? '自定义指令' : '通用 SCPI')}
      {!all && <button className="text-button" onClick={() => setAll(true)}>{t('浏览全部定义')}</button>}
    </p>
    {all ? <CatalogView loadCommand={load} /> : matching.length ? <CatalogView target={device} profiles={matching} loadCommand={load} /> :
      <div className="catalog-content command-shortcuts">
        {commands.length ? commands.map((command) => <button type="button" className="small-chip mono" key={command}
          onClick={() => load(command)}>{command}</button>) : <p>{t('请在仪器档案中添加自定义指令。')}</p>}
      </div>}
  </>;
}

export function DeviceControls({ device, setting, update, showMode = true, showPower = true, children }: {
  device: Device;
  setting: DeviceSetting;
  update: (value: DeviceSetting) => void;
  showMode?: boolean;
  showPower?: boolean;
  children?: ReactNode;
}) {
  const { t } = useLanguage();
  const { kind } = device;
  const options = kind === 'dmm' ? meterModes() : [];
  const fixed = setting.mode === '通断' ? continuitySettings : undefined;
  const actualRange = fixed?.range ?? setting.range;
  const actualNplc = fixed?.nplc ?? setting.nplc ?? 1;
  const nplc = fixed ? [fixed.nplc] : [...new Set([0.01, 0.1, 1, 10, 100, actualNplc])].sort((a, b) => a - b);
  const { unit } = measurements[setting.mode];
  const ranges = fixed ? [fixed.range] : [...new Set([
    ...(options.find(({ mode }) => mode === setting.mode)?.ranges ?? []),
    ...(setting.range === 'auto' ? [] : [setting.range]),
  ])].sort((a, b) => a - b);
  return (
    <section className="inspector-section">
      <h3>{t(kind === 'dmm' ? '测量设置' : '输出设置')}</h3>
      {kind === 'dmm' ? (
        <>
          {showMode && <label className="property"><span>{t('测量功能')}</span><select value={setting.mode} onChange={(event) => update({ ...setting, mode: event.target.value as Measurement, range: 'auto' })}>{options.map(({ mode }) => <option value={mode} key={mode}>{t(mode)}</option>)}</select></label>}
          <label className="property"><span>{t('量程')}</span><select value={actualRange} disabled={Boolean(fixed)} onChange={(event) => update({ ...setting, range: event.target.value === 'auto' ? 'auto' : Number(event.target.value) })}>
            {!fixed && <option value="auto">{t('自动')}</option>}
            {ranges.map((range) => <option key={range} value={range}>{range} {unit}</option>)}
          </select></label>
          <label className="property"><span>NPLC</span><select className="mono" value={actualNplc} disabled={Boolean(fixed)} onChange={(event) => update({ ...setting, nplc: Number(event.target.value) })}>
            {nplc.map((value) => <option key={value}>{value}</option>)}
          </select></label>
          <div className="property"><span>{t('自动调零')}</span><button className="switch channel-1" type="button" role="switch" aria-label={t('自动调零')} aria-checked={fixed?.autoZero ?? setting.autoZero ?? true} disabled={Boolean(fixed)} onClick={() => update({ ...setting, autoZero: !(setting.autoZero ?? true) })} /></div>
        </>
      ) : (
        <>
          {kind === 'supply' ? (
            <>
              <NumberProperty label={t('设定电压')} unit="V" value={setting.voltage} change={(value) => update({ ...setting, voltage: value })} max={outputLimits.supply.voltage} />
              <NumberProperty label={t('电流限制')} unit="A" value={setting.limit} change={(value) => update({ ...setting, limit: value })} max={outputLimits.supply.current} />
            </>
          ) : (
            <>
              <label className="property"><span>{t('波形')}</span><select value={setting.wave} onChange={(event) => update({ ...setting, wave: event.target.value as DeviceSetting['wave'] })}>{waves.map((key) => <option value={key} key={key}>{t(key)}</option>)}</select></label>
              <NumberProperty label={t('设定频率')} unit="kHz" value={setting.frequency} change={(value) => update({ ...setting, frequency: value })} max={outputLimits.generator.frequency} />
              <NumberProperty label={t('设定幅值')} unit="Vpp" value={setting.amplitude} change={(value) => update({ ...setting, amplitude: value })} max={outputLimits.generator.amplitude} />
              <NumberProperty label={t('直流偏置')} unit="V" value={setting.offset ?? 0} min={-outputLimits.generator.offset}
                max={outputLimits.generator.offset} change={(value) => update({ ...setting, offset: value })} />
              <NumberProperty label={t('相位')} unit="°" value={setting.phase ?? 0} max={outputLimits.generator.phase}
                change={(value) => update({ ...setting, phase: value })} />
            </>
          )}
          {showPower && <div className="property"><span><Power size={13} />{t('输出')}</span>
            <button type="button" className={'switch output-' + setting.channel.toLowerCase()} role="switch" aria-label={t('模拟输出')}
              aria-checked={setting.output} onClick={() => update({ ...setting, output: !setting.output })} />
          </div>}
        </>
      )}
      {children}
    </section>
  );
}

function NumberProperty({ label, value, unit, min = 0, max, change }: {
  label: string; value: number; unit: string; min?: number; max: number; change: (value: number) => void;
}) {
  const { t } = useLanguage();
  const id = useId();
  return (
    <div className="property">
      <label htmlFor={id}>{label}</label>
      <div className="number-property">
        <input key={value} id={id} name="value" type="number" className="mono" defaultValue={value}
          min={min} max={max} step="any" required title={t('参数编辑完成后自动应用。')}
          onKeyDown={e => parameterKey(e, () => { e.currentTarget.value = String(value); })}
          onBlur={e => {
            const input = e.currentTarget;
            if (!commitOnBlur(e.relatedTarget) || !input.validity.valid) input.value = String(value);
            else if (input.valueAsNumber !== value) change(input.valueAsNumber);
          }} />
        <span className="mono">{unit}</span>
      </div>
    </div>
  );
}
