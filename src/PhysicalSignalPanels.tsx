import { useEffect, useEffectEvent, useMemo, useState, type ReactNode } from 'react';
import { useAdapterControls } from './AdapterControls';
import { AdapterWaveform } from './AdapterWaveform';
import type { VirtualSignal } from './virtualSignalSession';
import { virtualGeneratorModel } from './generatorProfiles';
import { waveformTable, type RecordTable } from './records';
import { Download, Power, RefreshCw } from 'lucide-react';
import { instrumentCss, traceFor, useAppearance } from './appearance';
import { GeneratorControls, generatorProblem } from './GeneratorControls';
import { GeneratorControlError, generatorPatch, sameState, validateGenerator, type GeneratorAction } from './generatorControl';
import { deviceChannelCount } from './deviceChannels';
import { ClearChartButton } from './ChartData';
import { ChartStyleButton } from './ChartStyle';
import { finishBeforeExit } from './DesktopLifecycle';
import { DevicePanelSections, type DevicePanelResize, type PanelContent } from './DevicePanelSections';
import type { DevicePanelLayout } from './devicePanelLayout';
import { generatorPreview, type GeneratorChannel, type GeneratorState, type LocalWave } from './generatorPanel';
import { SequenceTools } from './PanelTools';
import { useLanguage } from './i18n';
import { timeLabel, type Device } from './model';
import { Plot } from './Plot';
import { Readout } from './Readout';
import { numericLabel } from './physicalSignals';
import type { InstrumentConnectionView } from './useInstrumentSessions';
import { Dialog } from './Dialog';
import './physicalSignals.css';
import './generatorSummary.css';

type PanelProps = {
  connection: InstrumentConnectionView;
  device: Device;
  layout: DevicePanelLayout;
  shared: PanelContent;
  resize?: DevicePanelResize;
};

function Facts({ entries }: { entries: [string, ReactNode][] }) {
  return <dl className="signal-facts">{entries.filter(([, value]) => value !== null).map(([label, value]) =>
    <div key={label}><dt>{label}</dt><dd className="mono">{value ?? '—'}</dd></div>)}</dl>;
}

function EmptyGrid({ children }: { children: ReactNode }) {
  return <div className="signal-empty plot-area"><span>{children}</span></div>;
}

type ChannelResult = {
  state?: GeneratorState;
  time: number;
  revision: number;
  error?: string;
  feedback?: string;
};

const outputs = [1, 2] as const;

function channelValue(state?: GeneratorState) {
  if (!state) return '—';
  if (state.wave === 'DC') return numericLabel(state.offset, 'V');
  if (state.wave === 'NOISE') return numericLabel(state.stdev, 'Vrms');
  if (state.frequency == null) return '—';
  // 常用频率与模拟面板保持一致，低频与高频自动换用合适量纲，不把微小值显示为零。
  const khz = state.frequency / 1000;
  return khz >= 1 && khz < 1000 && Number(khz.toFixed(3)) === khz
    ? khz.toFixed(3) + ' kHz' : numericLabel(state.frequency, 'Hz');
}

export function GeneratorPanel({ device, connection, layout, shared, resize, editDevice, selected, chooseChannel, virtual, save }: PanelProps & {
  selected: string; chooseChannel: (name: string) => void; virtual?: VirtualSignal; save: (table: RecordTable) => void;
  editDevice: () => void;
}) {
  const { t } = useLanguage();
  const appearance = useAppearance();
  const colors = instrumentCss(appearance, 'generator');
  const channel: GeneratorChannel = selected === 'CH2' ? 2 : 1;
  const setChannel = (n: GeneratorChannel) => chooseChannel('CH' + n);
  const [results, setResults] = useState<Partial<Record<GeneratorChannel, ChannelResult>>>({});
  const [hidden, setHidden] = useState(false);
  const [error, setError] = useState('');
  const [writing, setWriting] = useState(false);
  const [reading, setReading] = useState(false);
  const [arbBusy, setArbBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [discard, setDiscard] = useState<GeneratorChannel | 'all'>();
  const [enable, setEnable] = useState<GeneratorChannel>();
  const [request, setRequest] = useState<{ scope: 'all' | 'selected' }>({ scope: 'all' });
  const profile = connection.generatorProfile;
  const mapping = connection.mapping;
  const mapped = useAdapterControls(mapping, channel, connection.connectionId);
  const fields = mapped.data;
  const connected = connection.status === 'connected';
  const canRead = connected && !!connection.readGenerator;
  const busy = reading || writing || arbBusy;
  const result = canRead ? results[channel] : undefined;
  const state = result?.state;
  const dc = state?.wave === 'DC';
  const chartKey = 'device:' + device.id + ':waveform:CH' + channel;
  // 本地记录只跟随当前设备会话和通道。断线、切换设备或另选波形后不沿用。
  const [local, setLocal] = useState<Partial<Record<GeneratorChannel, LocalWave>>>({});
  const selectedWave = virtual?.get('CH' + channel).generator?.arb ?? local[channel];
  const preview = useMemo(() => generatorPreview(state, selectedWave), [state, selectedWave]);
  const hint = connection.iviDriver ? t('此驱动的参数读写请使用高级 IVI 操作。') : !connected ? t('连接仪器后可读取数据。') : canRead
    ? t('读取通道设置和输出状态，不开启输出。') : t('当前型号尚未适配参数读取，请使用命令终端。');

  function update(n: GeneratorChannel, data: Omit<ChannelResult, 'revision' | 'time'>, keepDraft = false) {
    const time = Date.now();
    setResults(previous => ({ ...previous, [n]: {
      ...data, time, revision: (previous[n]?.revision ?? 0) + (keepDraft ? 0 : 1),
    } }));
    if (n === channel && !keepDraft) setDirty(false);
  }

  // 共用一条仪器会话，先读所选通道再读另一路，不能并发查询。单路出错不清空另一路。
  const read = useEffectEvent(async (valid: () => boolean) => {
    const query = connection.readGenerator;
    if (!query) return;
    const order: GeneratorChannel[] = [channel];
    if ((virtual || request.scope === 'all') && (!virtual || deviceChannelCount(device) > 1)) order.push(channel === 1 ? 2 : 1);
    for (const n of order) {
      if (!valid()) return;
      try {
        const actual = await query(n);
        if (valid()) update(n, { state: actual });
      } catch (reason) {
        if (!valid()) return;
        const detail = reason instanceof Error ? reason.message : String(reason);
        update(n, { error: detail === 'INSTRUMENT_BUSY' ? t('仪器正在处理另一条指令，请稍后重试。') :
          /Unexpected generator channel|Missing waveform type/.test(detail)
            ? t('信号源应答与当前通道或波形不符，请检查命令终端。') : t('读取失败') + ' · ' + detail });
      }
    }
    if (valid()) setReading(false);
  });
  // 外部脚本、工作流和工作台也会更新虚拟设置。只在通道参数变化时刷新，不在每帧读取。
  const revision = virtual && !mapping ? JSON.stringify(outputs.map(n => virtual.get('CH' + n))) : undefined;
  useEffect(() => {
    if (!canRead) {
      setReading(false);
      return;
    }
    let valid = true;
    setReading(true);
    setHidden(false);
    setError('');
    const timer = window.setTimeout(() => void finishBeforeExit(read(() => valid)), 0);
    return () => { valid = false; window.clearTimeout(timer); };
  }, [canRead, connection.connectionId, request, revision]);

  const live = connection.settings?.generator;
  useEffect(() => {
    // 只处理新到达的快照。编辑或待确认期间直接跳过，避免清除草稿与重建编辑器。
    if (!live || virtual || busy || dirty || enable || discard || !canRead) return;
    for (const n of outputs) {
      const previous = results[n]?.state;
      const actual = live[n];
      if (actual && (!previous || !sameState(previous, actual))) update(n, { state: actual });
    }
  }, [live]);

  function refreshBoth() {
    setReading(true);
    setRequest({ scope: 'all' });
  }

  function requestRead(target: GeneratorChannel | 'all') {
    if (!canRead) setError(hint);
    else if (dirty) setDiscard(target);
    else choose(target);
  }

  function choose(target: GeneratorChannel | 'all') {
    setDiscard(undefined);
    setDirty(false);
    if (target === 'all') refreshBoth();
    else {
      setReading(canRead);
      setChannel(target);
      setRequest({ scope: 'selected' });
    }
  }

  async function apply(n: GeneratorChannel, action: GeneratorAction) {
    const previous = results[n]?.state;
    if (!connection.writeGenerator || !previous || busy) return;
    setError('');
    setWriting(true);
    try {
      const actual = await connection.writeGenerator(n, previous, action);
      // 关闭输出不应中断编辑。只有仪器其余参数仍与草稿的基线一致时，才保留未应用的改动。
      const preserve = action === false && sameState({ ...previous, output: false }, actual);
      update(n, { state: actual, feedback: t(virtual ? '已更新模拟参数。' : '已通过实机回读确认。') }, preserve);
      if (n === channel) setHidden(false);
    } catch (reason) {
      const detail = reason instanceof Error ? reason.message : String(reason);
      const problem = generatorProblem(detail);
      const actual = reason instanceof GeneratorControlError ? reason.actual : undefined;
      const message = problem ? t(problem) : t('操作未能确认，请检查实机输出状态并重新读取参数。') + ' · ' + detail;
      if (detail === 'INSTRUMENT_BUSY') setError('CH' + n + ' · ' + message);
      else update(n, { state: actual, error: message });
    } finally {
      setWriting(false);
    }
  }

  function waveLabel(s?: GeneratorState) {
    switch (s?.wave) {
      case 'SINE': return t('正弦波');
      case 'SQUARE': return t('方波');
      case 'RAMP': return t(s.symmetry === 50 ? '三角波' : '斜坡波');
      case 'PULSE': return t('脉冲波');
      case 'DC': return t('直流电压');
      case 'ARB': return s.arb?.name ? t('任意波形') + ' · ' + s.arb.name : t('任意波形');
      case 'NOISE': return t('噪声');
      default: return s?.wave;
    }
  }
  const wave = waveLabel(state);
  const loadLabel = (s?: GeneratorState) => s?.load === 'HZ' ? t('高阻') : numericLabel(s?.load, 'Ω');
  const load = loadLabel(state);
  const requested = enable && canRead && connection.writeGenerator ? results[enable]?.state : undefined;
  const channels = <div className="generator-channel-bar">
    <div className="instrument-channel-grid" role="group" aria-label={t('输出通道')}>
      {outputs.slice(0, mapping?.adapter.channels ?? (profile && !virtual ? 2 : deviceChannelCount(device))).map(n => {
        const sample = canRead ? results[n] : undefined;
        const current = sample?.state;
        const selected = n === channel;
        const mappedState = mapped.snapshots[n]?.data;
        const enabled = mapping ? mappedState?.output === 'ON' : current?.output;
        const mappedLabel = mappedState && (mappedState.frequency != null ? numericLabel(Number(mappedState.frequency), 'Hz')
          : mappedState.offset != null ? numericLabel(Number(mappedState.offset), 'V') : '—');
        const patch = current && generatorPatch(current);
        let disabledReason: string | undefined;
        if (!current) disabledReason = sample?.error || hint;
        else if (profile?.mismatch) disabledReason = t('档案与实机型号不同。请先编辑档案，选择实机型号后再控制。');
        else if (!profile || !connection.writeGenerator) disabledReason = t('此型号目前仅支持读取参数。');
        else if (!current.output) {
          const issue = patch ? validateGenerator(profile.model, current, patch) : 'GENERATOR_UNSUPPORTED';
          if (selected && dirty) disabledReason = t('参数未写入，请检查输入。');
          else if (current.wave === 'ARB' && (!current.arb?.name || /^EMPTY$/i.test(current.arb.name))) disabledReason = t('无法确认任意波形名称，请重新选择并读取。');
          else if (issue) disabledReason = t(generatorProblem(issue) ?? '当前波形或负载未适配，无法应用设置或开启输出。');
        }
        if (mapping) disabledReason = mapped.canSwitch && ['ON', 'OFF'].includes(String(mappedState?.output)) ? undefined : t('仅可读取');
        const status = mapping ? mappedState?.output === undefined ? t('等待读数') : mapped.show(mappedState.output) : current ? t(current.output ? '已开启' : '已关闭') : !connected ? t('仪器未连接')
          : !canRead ? t('暂不支持') : sample?.error ? t('读取失败') : t('等待读数');
        const powerLabel = mapping || current ? t(enabled ? '关闭输出' : '开启输出') : status;
        return <div className={'panel output-channel instrument-themed output-ch' + n} key={n} style={colors} data-selected={selected}>
          <button className="output-channel-select" type="button" aria-pressed={selected} disabled={mapped.busy || busy || (!mapping && !canRead)}
            aria-label={'CH' + n} aria-description={(waveLabel(current) ?? status) + ' · ' + channelValue(current)}
            title={mapping ? status : sample?.time && current ? t('更新于 {time}', { time: timeLabel(sample.time) }) : hint}
            onClick={() => { if (!selected) { if (mapping) setChannel(n); else requestRead(n); } }}>
            <span className="mono">CH{n}{mapping && <small>{mapped.show(mappedState?.waveform)}</small>}{current && <small>{waveLabel(current)}</small>}</span>
            <strong className="mono">{mappedLabel ?? channelValue(current)}</strong>
          </button>
          <span className="generator-output-state" data-enabled={enabled}>{status}</span>
          <button type="button" className="output-channel-power icon-button" role={mapping || current ? 'switch' : undefined} aria-checked={enabled}
            title={disabledReason ?? powerLabel} aria-label={'CH' + n + ' · ' + powerLabel}
            disabled={busy || mapped.busy || !!disabledReason} onClick={() => mapping ? mapped.toggleOutput(n) : current?.output || virtual ? void finishBeforeExit(apply(n, !current?.output)) : setEnable(n)}>
            <Power size={16} />
          </button>
        </div>;
      })}
    </div>
    {!mapping && <div className="generator-channel-tools">
      <button className="button primary physical-generator-read" type="button" disabled={busy || !connected} title={hint}
        onClick={() => requestRead('all')}>
        <RefreshCw size={14} />{t(writing || arbBusy ? '正在应用…' : reading ? '正在读取…' : '读取参数')}</button>
      {result && state && <div className="generator-channel-info" role="status">
        <strong className="mono">CH{channel} · {wave}</strong>
        <span className="muted">{t('更新于 {time}', { time: timeLabel(result.time) })}</span>
      </div>}
    </div>}
    {enable && requested && <Dialog title={t('确认开启输出')} close={() => setEnable(undefined)}>
      <strong className="mono">{profile?.model} · CH{enable} · {loadLabel(requested)}</strong>
      <p>{waveLabel(requested)} · {channelValue(requested)}
        {requested.amplitude != null && ' · ' + requested.amplitude + ' Vpp'}
        {requested.phase != null && ' · ' + requested.phase + '°'}
        {requested.wave !== 'DC' && ' · ' + t(requested.wave === 'NOISE' ? '平均值' : '直流偏置') + ' ' + numericLabel(requested.offset, 'V')}
        {requested.wave === 'PULSE' && ' · ' + t('脉宽') + ' ' + numericLabel(requested.width, 's')}
        {requested.wave === 'SQUARE' && requested.duty != null && ' · ' + t('占空比') + ' ' + requested.duty + '%'}
        {requested.wave === 'RAMP' && requested.symmetry != null && ' · ' + t('对称度') + ' ' + requested.symmetry + '%'}
        {requested.polarity === 'INVT' && ' · ' + t('波形反相')}</p>
      <p>{t('请核对接线和负载。操作会立即影响实机输出，切换波形或调整参数时可能出现过渡信号。')}</p>
      <div className="modal-actions">
        <button type="button" className="button" onClick={() => setEnable(undefined)}>{t('取消')}</button>
        <button type="button" className="button primary" disabled={busy} onClick={() => {
          void finishBeforeExit(apply(enable, true));
          setEnable(undefined);
        }}>{t('开启输出')}</button>
      </div>
    </Dialog>}
    {discard && <Dialog title={t('放弃未应用的修改？')} close={() => setDiscard(undefined)}>
      <p>CH{channel} · {t('此操作将清除当前通道尚未应用的修改。')}</p>
      <div className="modal-actions">
        <button type="button" className="button" onClick={() => setDiscard(undefined)}>{t('取消')}</button>
        <button type="button" className="button primary" disabled={busy} onClick={() => choose(discard)}>{t('放弃修改')}</button>
      </div>
    </Dialog>}
    {virtual && profile?.model === virtualGeneratorModel && <p className="muted">{t('通用演示参数，不代表此型号实机支持。')}</p>}
    {profile?.mismatch && <div className="generator-model-notice" role="status">
      <span>{t('档案为 {saved}，实机为 {actual}。按实机型号只读，档案未更改。', { saved: device.model, actual: profile.model })}</span>
      <button className="text-button" type="button" onClick={editDevice}>{t('编辑档案')}</button>
    </div>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {canRead && outputs.map(n => results[n]?.error &&
      <p key={n} className="form-error" role="alert">CH{n} · {results[n]?.error}</p>)}
  </div>;
  const generator = <section className="panel generator-console instrument-themed" style={colors}>
    <div className="generator-summary">
      {mapping ? <>
        <div><h2>{t('设定频率')}</h2><Readout value={typeof fields.frequency === 'number' ? String(fields.frequency / 1000) : '---'} unit="kHz" instrument="generator" /></div>
        <div><h2>{t('设定幅值')}</h2><Readout value={String(fields.amplitude ?? '---')} unit={String(fields.amplitudeUnit ?? '')} instrument="generator" /></div>
      </> : state?.wave === 'NOISE' ? <>
        <div><h2>{t('标准差')}</h2><Readout value={state.stdev == null ? '---' : String(state.stdev)} unit="Vrms" instrument="generator" /></div>
        <div><h2>{t('平均值')}</h2><Readout value={state.offset == null ? '---' : String(state.offset)} unit="V" instrument="generator" /></div>
      </> : dc ? <>
        <div><h2>{t('直流电压')}</h2><Readout value={state.offset == null ? '---' : String(state.offset)} unit="V" instrument="generator" /></div>
        <div><h2>{t('输出负载')}</h2><div className="generator-load mono">{load}</div></div>
      </> : <>
        <div><h2>{t('设定频率')}</h2><Readout value={state?.frequency != null ? String(+(state.frequency / 1000).toPrecision(8)) : '---'} unit="kHz" instrument="generator" /></div>
        <div><h2>{t('设定幅值')}</h2><Readout value={state?.amplitude != null ? String(state.amplitude) : '---'} unit="Vpp" instrument="generator" /></div>
      </>}
    </div>
  </section>;
  const waveform = mapping ? <AdapterWaveform adapter={mapping.adapter} data={fields} channel={channel} deviceId={device.id} save={save} /> : <section className="panel generator-console instrument-themed" style={colors}>
    <div className="plot-shell">
      <div className="plot-topline"><span className="scope-strip-item">CH{channel} · {t('输出波形预览')}</span>
        <div className="plot-heading-actions">
          <ChartStyleButton chartKey={chartKey} fallback={traceFor(appearance, 'generator')} />
          <ClearChartButton compact disabled={!preview} restore={!!preview && hidden} onClick={() => setHidden(!hidden)} />
          <button type="button" className="icon-button" title={t('保存到记录')} aria-label={t('保存到记录')} disabled={!preview || hidden}
            onClick={() => preview && save(waveformTable('CH' + channel + ' · ' + t('输出波形预览'),
              [{ name: 'CH' + channel, samples: preview.traces[0].samples }], preview.scale))}><Download size={14} /></button>
        </div></div>
      {preview && !hidden ? <Plot chartKey={chartKey} mode="waveform" channels={[true]} waveformPreview scale={preview.scale}
        scopeFrame={preview.traces} verticalScale={[preview.volts]} previewChannel={channel === 1 ? 'a' : 'b'}
        traceStyle={traceFor(appearance, 'generator')} /> : <EmptyGrid>{preview && hidden ? t('恢复显示')
          : state?.wave === 'ARB' || state?.wave === 'NOISE' ? t('波形预览不可用，请用示波器查看实际输出。')
          : state ? t('当前波形缺少预览参数。') : busy ? t('正在读取…') : result?.error || error || hint}</EmptyGrid>}
    </div>
    {preview && <p className="muted">{t(virtual ? '参数预览，不代表实测输出。' : state?.wave === 'ARB' ? '按本次上传的本地点列和回读参数预览，实际输出请用示波器测量。' : '根据回读参数预览，实际波形请用示波器测量。')}</p>}
  </section>;
  const sequence = <SequenceTools key={device.id + selected} device={device} channel={selected}/>;
  const generatorSettings = mapping ? <section className="panel signal-settings">
    <h2>{t('输出设置')} · CH{channel}</h2>{mapped.controls}{sequence}
  </section> : <section className="panel signal-settings">
    {state && connection.writeGenerator
      ? <GeneratorControls key={channel + '-' + result?.revision} model={profile!.model} channel={channel} state={state}
          connection={connection} onRefresh={points => {
            setLocal(previous => ({ ...previous, [channel]: points }));
            refreshBoth();
          }} onArbBusy={setArbBusy} onDirtyChange={setDirty}
          busy={busy} execute={action => void finishBeforeExit(apply(channel, action))}
          message={result?.feedback ?? ''} error={result?.error || error} />
      : <><h2>{t('输出设置')} · CH{channel}</h2>
        <p>{!state ? hint : t(profile?.mismatch ? '档案与实机型号不同。请先编辑档案，选择实机型号后再控制。' : '此型号目前仅支持读取参数。')}</p></>}
    {sequence}
    {state && <details className="generator-readback" open={connection.writeGenerator ? undefined : true}>
      <summary>{t('通道回读')} · CH{channel}</summary>
      <Facts entries={[
        [t('波形'), wave],
        [t('输出状态'), t(state.output ? '已开启' : '已关闭')],
        [t('输出负载'), load],
        [t('极性'), state.polarity ? t(state.polarity === 'INVT' ? '反相' : '正相') : null],
        [t('设定频率'), state.frequency != null ? numericLabel(state.frequency, 'Hz') : null],
        [t('设定幅值'), state.amplitude != null ? numericLabel(state.amplitude, 'Vpp') : null],
        [t('标准差'), state.stdev != null ? numericLabel(state.stdev, 'Vrms') : null],
        [t(state.wave === 'NOISE' ? '平均值' : '直流偏置'), numericLabel(state.offset, 'V')],
        [t('相位'), state.phase == null ? null : state.phase + '°'],
        [t('周期'), state.period != null ? numericLabel(state.period, 's') : null],
        [t('占空比'), state.duty != null ? state.duty + '%' : null],
        [t('对称度'), state.symmetry != null ? state.symmetry + '%' : null],
        [t('脉宽'), state.width != null ? numericLabel(state.width, 's') : null],
        [t('上升时间'), state.rise != null ? numericLabel(state.rise, 's') : null],
        [t('下降时间'), state.fall != null ? numericLabel(state.fall, 's') : null],
        [t('带宽'), state.bandEnabled ? numericLabel(state.bandwidth, 'Hz') : null],
        [t('高电平'), state.high != null ? numericLabel(state.high, 'V') : null],
        [t('低电平'), state.low != null ? numericLabel(state.low, 'V') : null],
      ]} />
    </details>}
  </section>;
  return <DevicePanelSections layout={layout} resize={resize} content={{ ...shared, channels, generator, waveform, generatorSettings }} />;
}
