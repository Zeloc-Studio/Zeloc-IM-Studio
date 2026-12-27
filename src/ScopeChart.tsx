import { protectedFrame, retainFrame, thumbnail, type Annotated } from './waveHistory';
import { ScopeDecode } from './ScopeDecode';
import { decodeDefaults } from './waveDecode';
import { Activity, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ScopeMath } from './ScopeMath';
import { AudioLines, Binary, Calculator, ChevronDown, Download, History, Layers, Maximize, Play, ScanLine, Square, X } from 'lucide-react';
import { message, useLanguage } from './i18n';
import { ScopeSpectrum } from './ScopeSpectrum';
import { PhysicalScopeControls } from './PhysicalScopeControls';
import { numericLabel, type PhysicalScopeFrame } from './physicalSignals';
import { scopeCapture } from './scopeAcquisition';
import { useScopeReader, type ScopeLog } from './useScopeReader';
import type { InstrumentConnectionView } from './useInstrumentSessions';
import { fullWaveform, waveformViewport, Plot } from './Plot';
import { useScopeCursors } from './ScopeCursors';
import { ChartStyleButton } from './ChartStyle';
import { ClearChartButton } from './ChartData';
import { useWaveformActivity } from './deviceActivity';
import { defaultSetting } from './instrumentSettings';
import { simulationScope } from './virtualSignal';
import { virtualSignalMapping, type VirtualSignal } from './virtualSignalSession';
import type { ScopeSettings } from './InstrumentPanel';
import { scopeFrame as simulatedFrame } from './widgetData';
import type { DeviceSetting } from './instrumentSettings';
import { instrumentCss, traceFor, useAppearance } from './appearance';
import type { MessageKey } from './i18n';
import type { RecordTable } from './records';
import { waveformTable } from './records';
import { timeLabel } from './model';
import { useAdapterControls } from './AdapterControls';
import { DevicePanelSections } from './DevicePanelSections';
import type { DevicePanelResize, PanelContent } from './DevicePanelSections';
import type { DevicePanelLayout } from './devicePanelLayout';


type ScopeSnapshot = { frames?: PhysicalScopeFrame[]; offsets?: number[]; time: number; settings: ScopeSettings; data: ReturnType<typeof simulatedFrame> };
type HistoryFrame = ScopeSnapshot & Annotated;

function scopeSnapshot(settings: ScopeSettings, signal: DeviceSetting): ScopeSnapshot {
  const time = Date.now();
  return { time, settings, data: simulatedFrame(time, settings, signal) };
}

function measureFrame(samples: Float64Array, peakToPeak: number, scale: number) {
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let squares = 0;
  for (const sample of samples) {
    min = Math.min(min, sample);
    max = Math.max(max, sample);
    sum += sample;
    squares += sample * sample;
  }
  const midpoint = (min + max) / 2;
  const crossings: number[] = [];
  if (peakToPeak > 0) {
    for (let index = 1; index < samples.length; index++) {
      const previous = samples[index - 1];
      const current = samples[index];
      if (previous < midpoint && current >= midpoint) {
        crossings.push(index - 1 + (midpoint - previous) / (current - previous));
      }
    }
  }
  // The simulated frame covers ten time divisions, with both endpoints sampled.
  const sampleInterval = (10 * scale / 1000) / (samples.length - 1);
  const frequency = crossings.length >= 2
    ? (crossings.length - 1) / ((crossings.at(-1)! - crossings[0]) * sampleInterval) : null;
  return { peakToPeak, max, min, mean: sum / samples.length, rms: Math.sqrt(squares / samples.length), frequency };
}

const measurementRows = [
  { key: 'peakToPeak', label: '峰峰值', unit: 'V', precision: 3 },
  { key: 'max', label: '最大值', unit: 'V', precision: 3 },
  { key: 'min', label: '最小值', unit: 'V', precision: 3 },
  { key: 'mean', label: '平均值', unit: 'V', precision: 3 },
  { key: 'rms', label: '有效值', unit: 'V', precision: 3 },
  { key: 'frequency', label: '频率', unit: 'Hz', precision: 1 },
] satisfies { key: keyof ReturnType<typeof measureFrame>; label: MessageKey; unit: string; precision: number }[];

interface Props {
  deviceId: string;
  chartKey: string;
  scope: ScopeSettings;
  signal?: DeviceSetting;
  signalSources?: { id: string; label: string; channel: string; setting: DeviceSetting }[];
  virtual?: VirtualSignal;
  changeScope: (value: ScopeSettings) => void;
  log: ScopeLog;
  physical?: InstrumentConnectionView;
  save?: (table: RecordTable) => void;
  layout: DevicePanelLayout;
  shared: PanelContent;
  resize?: DevicePanelResize;
}

export function ScopeChart({ physical, deviceId, chartKey, scope, signal = defaultSetting, signalSources, virtual, changeScope, log, save, layout, shared, resize }: Props) {
  const { t } = useLanguage();
  const appearance = useAppearance();
  const [simRunning, setSimRunning] = useState(false);
  const mapping = physical?.mapping ?? (virtual && virtualSignalMapping(virtual));
  const profile = physical?.scopeProfile ?? (virtual && simulationScope(virtual.device));
  const sourceIndex = signalSources?.findIndex(row => row.id === scope.source?.id && row.channel === scope.source.channel) ?? -1;
  const missing = !!(virtual && scope.source && sourceIndex < 0 && signalSources);
  const input = sourceIndex >= 0 ? signalSources![sourceIndex].setting : signal;
  const supported = !mapping && (!profile || profile.waveform) && virtual?.device.transport !== 'RS-232';
  const enabled = supported && !missing && scope.channels.some(Boolean);
  const [mappedChannel, selectMappedChannel] = useState(1);
  const mapped = useAdapterControls(mapping, mappedChannel, physical?.connectionId);
  const channelCount = mapping?.adapter.channels ?? profile?.channels ?? scope.channels.length;
  const empty = useMemo(() => scopeCapture([], channelCount), [channelCount]);
  const [simFrame, setFrame] = useState(() => physical || !enabled ? empty : scopeSnapshot(scope, input));
  const [configBusy, setConfigBusy] = useState(false);
  const [muted, setMuted] = useState<number[]>([]);
  const reader = useScopeReader(deviceId, physical, remember, log);
  const frame: ScopeSnapshot = physical ? reader.capture ?? empty : enabled ? simFrame : empty;
  const running = physical ? reader.running : simRunning;
  const blocked = physical ? !reader.available || configBusy || reader.busy : !enabled;
  function setRunning(value: boolean) {
    if (!physical) setSimRunning(value);
    else if (value) reader.start(true);
    else reader.stop();
  }
  useWaveformActivity(deviceId, frame.time, frame.data, frame.settings.channels);
  const [expanded, setExpanded] = useState(false);
  const [viewport, setViewport] = useState(fullWaveform);
  const [split, setSplit] = useState(false);
  const [history, setHistory] = useState<HistoryFrame[]>([]);
  const [selectedFrame, setSelectedFrame] = useState<number>();
  const lastRemembered = useRef(0);
  const replay = history.find(({ time }) => time === selectedFrame);
  const shown = replay ?? frame;
  const [durations, setDurations] = useState<number[]>([]);
  const [reset, clearPersistence] = useState(0);
  const [tool, setTool] = useState<'persistence' | 'fft' | 'decode' | 'history' | 'math'>();
  const [decoder, setDecoder] = useState(decodeDefaults);
  const toolId = useId();
  const historyOpen = tool === 'history';
  const slots = history.filter(protectedFrame).length;
  const full = slots >= 12 && (!replay || !protectedFrame(replay));
  const reference = history.find(item => item.reference);
  const preview = useMemo(() => historyOpen ? history.map(item => ({
    time: item.time, path: thumbnail(item.data.find(d => d.samples.length)?.samples ?? new Float64Array()),
    name: item.name, protected: protectedFrame(item), reference: item.reference,
  })) : [], [historyOpen, history]);
  const overlay = reference && reference.time !== shown.time ? {
    data: reference.data, scale: reference.settings.scale, channels: reference.settings.channels,
    origin: reference.frames?.[0]?.originSeconds ?? -reference.settings.scale / 200,
  } : undefined;
  const plotRoot = useRef<HTMLDivElement>(null);
  function locate(position: number, span = 0.125) {
    plotRoot.current?.scrollIntoView({ block: 'nearest' });
    setViewport(waveformViewport(position - span / 2, span));
  }
  const [clearedFrame, setClearedFrame] = useState<number>();
  const hidden = shown.time === clearedFrame;
  const first = shown.frames?.[0];
  const scopeFrame = hidden ? [] : shown.data;
  const displayedScope = shown.settings;
  const shownChannels = useMemo(() => displayedScope.channels.map((on, i) => on && !muted.includes(i)),
    [displayedScope.channels, muted]);
  const cursors = useScopeCursors(scopeFrame, shownChannels, displayedScope.scale, displayedScope.verticalScale, shown.offsets, viewport, first?.originSeconds);
  const measurements = useMemo(() => shown.data.map(({ samples, peakToPeak }, index) =>
    !hidden && shownChannels[index] ? shown.frames?.find(item => item.channel === index + 1)?.stats
      ?? measureFrame(samples, peakToPeak, displayedScope.scale) : null),
  [shown.data, shown.frames, hidden, shownChannels, displayedScope.scale]);
  const colors = instrumentCss(appearance, 'scope');
  const traceStyle = traceFor(appearance, 'scope');

  useEffect(() => {
    if (!physical && !enabled) setSimRunning(false);
  }, [enabled, physical]);

  function remember(snapshot: ScopeSnapshot) {
    setHistory(current => retainFrame<HistoryFrame>(current, snapshot));
  }

  useEffect(() => {
    if (physical || !enabled) return;
    function next() {
      const snapshot = scopeSnapshot(scope, input);
      setFrame(snapshot);
      if (snapshot.time - lastRemembered.current >= 600) {
        lastRemembered.current = snapshot.time;
        remember(snapshot);
      }
    }
    if (!running) {
      // 参数变化后给出新设置的单帧预览。暂停本身不替换所见的最后一帧。
      setFrame(current => current.settings === scope && current.time > 0 ? current : scopeSnapshot(scope, input));
      return;
    }
    next();
    const timer = window.setInterval(next, 120);
    return () => window.clearInterval(timer);
  }, [running, enabled, scope, physical, input.frequency, input.output, input.amplitude, input.wave, input.offset, input.phase, input.generator]);

  useEffect(() => {
    if (!expanded) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) setExpanded(false);
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [expanded]);

  function updateHistory(patch: Partial<HistoryFrame>) {
    if (replay) setHistory((current) => current.map((item) => item.time === replay.time ? { ...item, ...patch } : item));
  }

  function selectHistory(time?: number) {
    setClearedFrame(undefined);
    setSelectedFrame(time);
    setViewport(fullWaveform);
    if (time !== undefined) setRunning(false);
  }

  const channelViews = useMemo(() => split && shownChannels.some(Boolean)
    ? shownChannels.flatMap((enabled, index) => enabled ? [shownChannels.map((_, channel) => channel === index)] : [])
    : [shownChannels], [split, shownChannels]);

  const tools = [
    { key: 'persistence', icon: Layers, title: t('波形余辉'),
      status: t(replay && durations.some(Boolean) ? '回看时暂停' : durations.some(Boolean) ? '已开启' : '关闭') },
    { key: 'fft', icon: AudioLines, title: t('波形 FFT'), status: t('本地频谱分析') },
    { key: 'decode', icon: Binary, title: t('通讯协议解码'), status: decoder.protocol },
    { key: 'math', icon: Calculator, title: t('波形运算'), status: 'A ± B' },
    { key: 'history', icon: History, title: t('波形历史'), status: (replay ? t('回看中') + ' · ' : '') + history.length },
  ] as const;
  const waveform = <section className={'panel scope-panel instrument-themed' + (physical ? ' physical-waveform' : '') + (expanded ? ' chart-expanded' : '')}
      style={colors} aria-label={t('实时采集图表')}>
      <div className="scope-header">
        <div className="scope-title">
          <div className="scope-identity"><h2>{t('波形')}</h2></div>
        </div>
        <div className="scope-tools">
          <ChartStyleButton chartKey={chartKey} fallback={traceStyle} />
          <ClearChartButton compact disabled={!shown.time} restore={hidden} onClick={() => {
            setClearedFrame(hidden ? undefined : shown.time);
            setViewport(fullWaveform);
          }} />
          {save && <button type="button" className="button acquisition-button" disabled={hidden || !shownChannels.some(Boolean)}
            title={t('保存到记录')} aria-label={t('保存到记录')}
            onClick={() => {
              const channels = scopeFrame.flatMap(({ samples }, index) => shownChannels[index] ? [{ samples, name: 'CH' + (index + 1) }] : []);
              const origin = first ? first.originSeconds ?? 0 : undefined;
              save({ ...waveformTable(replay?.name || t('波形'), channels, displayedScope.scale, origin),
                markers: replay?.markers, capturedAt: shown.time });
            }}><Download size={14} /><span>{t('保存到记录')}</span></button>}
          <button disabled={!running && blocked} className={'button acquisition-button run-stop' + (running ? ' running' : '')} title={t(running ? '暂停波形' : '继续波形')} aria-label={t(running ? '暂停波形' : '继续波形')} onClick={() => {
            if (physical && !running && !reader.canRead) return reader.start(true);
            setRunning(!running);
            if (!running) selectHistory();
            log(message(running ? '波形显示已暂停' : '波形显示已恢复'));
          }}>{running ? <Square size={12} /> : <Play size={13} />}<span>{t(running ? '停止' : '运行')}</span></button>
          <button disabled={blocked || running} className={'button acquisition-button' + (physical ? ' physical-scope-read' : '')} title={t('单次采集')} aria-label={t('单次采集')} onClick={() => {
            if (physical) {
              if (reader.canRead) selectHistory();
              reader.start(false);
              return;
            }
            setRunning(false);
            const snapshot = scopeSnapshot(scope, input);
            setFrame(snapshot);
            remember(snapshot);
            selectHistory();
            log(message('已采集一帧模拟波形'));
          }}><ScanLine size={14} /><span>{t('单次')}</span></button>
          <button className="icon-button" title={t(expanded ? '退出全屏' : '展开图表')} aria-label={t(expanded ? '退出全屏' : '展开图表')} onClick={() => setExpanded(!expanded)}>{expanded ? <X size={16} /> : <Maximize size={15} />}</button>
        </div>
      </div>
      <div className="scope-view-tools">
        {cursors.controls}
        <button className="button" type="button" aria-pressed={split} onClick={() => setSplit(!split)}>{t('通道分图')}</button>
        <button className="button" type="button" disabled={viewport.span === 1} onClick={() => setViewport(fullWaveform)}>{t('重置缩放')}</button>
        <span className="muted">{t('滚轮缩放 · 中键平移')}</span>
      </div>
      {virtual && !enabled && <div className="scope-read-hint muted" role="status">
        {t(!supported ? '当前连接仅支持参数设置，没有波形传输。' : missing ? '接线来源已移除，请重新选择。' : '当前没有启用通道，请在采集设置中打开通道。')}
      </div>}
      {physical && <div className="scope-read-hint muted" role="status">
        {physical.iviDriver ? t('此驱动的参数读写请使用高级 IVI 操作。') : physical.mapping ? t('已适配参数，暂未适配波形传输。') : reader.busy && !reader.running ? t('正在读取…') : reader.hint}
        {!reader.error && reader.timing && <span className="mono"> · {reader.timing}</span>}
        {reader.error && <div role="alert">{reader.error}</div>}
      </div>}
      <div className="plot-shell" ref={plotRoot}>
        <div className="plot-topline">
          <div className="scope-settings-strip">
            <span className={running ? 'plot-state' : 'plot-state stopped'}>
              {running ? <span className="status-dot" /> : <Square size={8} />}
              <span>{t(running ? '采集中' : '已暂停')}</span>
            </span>
            <label className="scope-strip-item">
              <span>{t('时基')}</span>
              <strong className="mono">{numericLabel(first?.secondsPerDiv ?? (shown.time ? displayedScope.scale / 1000 : undefined), 's/div')}</strong>
            </label>
            <span className={'scope-strip-item trigger-summary scope-' + displayedScope.triggerSource.toLowerCase()}>
              {physical && (shown.frames?.length ?? 0) > 1 ? <strong>{t('同帧采集')} · {shown.frames?.length} CH</strong> :
                <><span>{t('触发')}</span><strong>{physical ? '' : displayedScope.triggerSource + ' · '}{displayedScope.trigger}</strong></>}
            </span>
          </div>
          <span className="scope-points mono">{physical && first ? timeLabel(shown.time) + ' · ' + numericLabel(first.rate, 'Sa/s') + ' · ' +
            first.samples.length + '/' + first.points + ' pts' : (scopeFrame[0]?.samples.length ?? 0) + ' pts'}</span>
        </div>
        <div className={'scope-wave-view' + (split ? ' scope-wave-split' : '')}>
          {channelViews.map((channels) => <Plot key={channels.map(Number).join('') + hidden} chartKey={chartKey} mode="waveform"
            secondsPerDiv={first?.secondsPerDiv} originSeconds={first?.originSeconds} verticalOffset={shown.offsets} channels={channels} scale={displayedScope.scale} verticalScale={displayedScope.verticalScale}
            scopeFrame={hidden ? undefined : scopeFrame} triggerSource={displayedScope.triggerSource} traceStyle={traceStyle} sweeping={running}
            persistence={!hidden && !replay && durations.some(Boolean) ? { durations, reset, time: shown.time } : undefined}
            reference={overlay} viewport={viewport} changeViewport={setViewport} cursors={cursors.overlay} markers={hidden ? undefined : replay?.markers} />)}
        </div>
      </div>
      {cursors.feedback}
      <div className="scope-footer channel-deck">
        {shownChannels.map((enabled, index) => (
          <div className={'scope-channel scope-ch' + (index + 1)} key={index} data-active={enabled}>
            <button type="button" className="scope-channel-key mono" aria-label={t('图表通道') + ' CH' + (index + 1)} aria-pressed={enabled}
              disabled={!displayedScope.channels[index]} title={t('仅切换曲线显示。启停通道请使用采集设置。')}
              onClick={() => setMuted(enabled ? [...muted, index] : muted.filter(i => i !== index))}>CH{index + 1}</button>
            <span className="scope-channel-scale mono">{physical ? numericLabel(displayedScope.channels[index] ?
              displayedScope.verticalScale[index] : undefined, 'V/div') : displayedScope.verticalScale[index] + ' V/div'}</span>
            <span className="scope-channel-vpp mono">{physical ?
              numericLabel(enabled && !hidden ? scopeFrame[index].peakToPeak : undefined, 'Vpp') :
              <>{enabled && !hidden ? scopeFrame[index].peakToPeak.toFixed(2) : '—'} <small>Vpp</small></>}</span>
          </div>
        ))}
      </div>
      <div className="wave-tools" role="group" aria-label={t('波形工具')}>
        {tools.map(({ key, title, icon: Icon, status }) =>
          <button key={key} type="button" id={toolId + '-' + key} aria-expanded={tool === key}
            aria-controls={toolId + '-body'} onClick={() => setTool(tool === key ? undefined : key)}>
            <Icon aria-hidden size={16} />
            <span>{title}</span>
            <small>{status}</small>
            <ChevronDown aria-hidden size={14} />
          </button>)}
      </div>
      <div className="wave-tool-body" id={toolId + '-body'} role="region" hidden={!tool}
        aria-labelledby={tool ? toolId + '-' + tool : undefined}>
        {tool === 'math' && <ScopeMath data={scopeFrame} channels={shownChannels} scale={displayedScope.scale}
          origin={first?.originSeconds ?? -displayedScope.scale / 200} overlay={overlay} capturedAt={shown.time} save={save}/>}
        {tool === 'persistence' && <div className="wave-inspect">
          <div className="scope-view-tools">
            {shownChannels.map((_, index) => <label key={index}>CH{index + 1} <select value={durations[index] ?? 0}
              onChange={e => {
                const duration = +e.target.value;
                setDurations(old => shownChannels.map((_, i) => i === index ? duration : old[i] ?? 0));
              }}>
              <option value={0}>{t('关闭')}</option><option value={100}>100 ms</option><option value={1000}>1 s</option>
              <option value={5000}>5 s</option><option value={-1}>{t('无限余辉')}</option>
            </select></label>)}
            <button type="button" className="button" onClick={() => clearPersistence(n => n + 1)}>{t('清除余辉')}</button>
            <span className="muted">{t('同一位置重复出现时颜色加深。坐标变化或回看时清除。')}</span>
          </div>
        </div>}
        {/* 暂停不可见的频谱及瀑布图，切换工具不清空已积累的帧。 */}
        <Activity mode={tool === 'fft' ? 'visible' : 'hidden'}>
          <ScopeSpectrum active={tool === 'fft'} replay={!!replay} data={scopeFrame} channels={shownChannels}
            scale={displayedScope.scale} time={shown.time} chartKey={chartKey + ':fft'} save={save} />
        </Activity>
        <ScopeDecode open={tool === 'decode'} settings={decoder} onChange={setDecoder} data={scopeFrame} channels={shownChannels} scale={displayedScope.scale} origin={first?.originSeconds}
          time={shown.time} truncated={!!first && first.samples.length < first.points} locate={(at, span) => { setRunning(false); locate(at, span); }} />
        {historyOpen && <div className="scope-history">
          <p>{t('保护帧')} {slots}/12
            {reference && ' · ' + t('参考波形') + ' ' + (reference.name || timeLabel(reference.time))}</p>
          <p className="muted">{t('命名、标记、置顶或作为参考可防止覆盖。切换设备前请将重要波形保存到记录。')}</p>
          {full && <p role="status">{t('保护帧已满，请取消其他帧的保护后重试。')}</p>}
          <div className="wave-thumbs">{preview.map(item => <button key={item.time} type="button" className="button"
            aria-pressed={replay?.time === item.time} onClick={() => selectHistory(item.time)}>
            <svg viewBox="0 0 100 24" aria-hidden="true"><path d={item.path} fill="none" stroke="currentColor" /></svg>
            <span className="ellipsis">{item.reference ? 'REF ' : item.protected ? '★ ' : ''}{item.name || timeLabel(item.time)}</span>
          </button>)}</div>
          <div className="scope-view-tools">
            <select aria-label={t('波形历史')} value={selectedFrame ?? ''} onChange={(event) =>
              selectHistory(event.target.value ? Number(event.target.value) : undefined)}>
              <option value="">{t('当前波形')}</option>
              {history.map((item) => <option key={item.time} value={item.time}>{protectedFrame(item) ? '★ ' : ''}{timeLabel(item.time)}.{String(item.time % 1000).padStart(3, '0')}{item.name ? ' · ' + item.name : ''}</option>)}
            </select>
            {!replay && shown.time > 0 && !hidden && <button type="button" className="button" onClick={() => {
              remember(shown); selectHistory(shown.time);
            }}>{t('选取当前帧')}</button>}
            {replay && !replay.reference && <button type="button" className="button" disabled={full}
              onClick={() => setHistory(current => current.map(item => ({ ...item, reference: item.time === replay.time })))}>
              {t('设为参考波形')}</button>}
            {reference && <button type="button" className="button" onClick={() =>
              setHistory(current => current.map(item => item.reference ? { ...item, reference: false } : item))}>{t('取消参考波形')}</button>}
            {replay && <>
              <input aria-label={t('波形名称')} maxLength={60} disabled={full} placeholder={t('波形名称')} value={replay.name ?? ''}
                onChange={(event) => updateHistory({ name: event.target.value })} />
              <button type="button" className="button" aria-pressed={replay.pinned ?? false}
                disabled={full}
                onClick={() => updateHistory({ pinned: !replay.pinned })}>{t('置顶波形')}</button>
              <button type="button" className="button" disabled={full || (replay.markers?.length ?? 0) >= 12} onClick={() =>
                updateHistory({ markers: [...(replay.markers ?? []), { at: cursors.marker,
                  label: t('标记 {number}', { number: (replay.markers?.length ?? 0) + 1 }) }] })}>{t('添加事件标记')}</button>
            </>}
          </div>
          {overlay && <p className="muted">{t('虚线为同通道参考波形，按时间和电压对齐。视窗外的部分不显示。')}</p>}
          {replay?.markers?.map((marker, index) => <div className="scope-view-tools" key={index}>
            <button type="button" className="button" onClick={() => locate(marker.at)}>
              {t('定位')} {numericLabel((first?.originSeconds ?? -displayedScope.scale / 200) + marker.at * displayedScope.scale / 100, 's')}</button>
            <input aria-label={t('标记 {number}', { number: index + 1 })} maxLength={48} value={marker.label}
              onChange={(event) => updateHistory({ markers: replay.markers!.map((item, at) => at === index ? { ...item, label: event.target.value } : item) })} />
            <button type="button" className="text-button" onClick={() => updateHistory({ markers: replay.markers!.filter((_, at) => at !== index) })}>{t('删除标记')}</button>
          </div>)}
        </div>}
      </div>
    </section>;
  const acquisition = <section className="panel scope-device-controls instrument-themed" style={colors} aria-label={t('采集设置')}>
      {virtual && <div className="scope-simulation-source">
        <label>{t('模拟接线')} <select disabled={running} value={missing ? -2 : sourceIndex} onChange={event => {
          const row = signalSources?.[+event.target.value];
          changeScope({ ...scope, source: row ? { id: row.id, channel: row.channel } : undefined });
        }}>
          {missing && <option value={-2}>{t('接线来源已移除，请重新选择。')}</option>}
          <option value={-1}>{t('自动选择')} · {signalSources?.length && new Set(signalSources.map(row => row.id)).size === 1
            ? signalSources[0].label + ' · CH1' : t('默认演示信号')}</option>
          {signalSources?.map((row, i) => <option key={i} value={i}>{row.label} · {row.channel}</option>)}
        </select></label>
        {!input.output && <span className="muted">{t('当前输出关闭')}</span>}
        {!mapping && profile?.model === '@virtual-scope' && <span className="muted">{t('通用演示参数，不代表此型号实机支持。')}</span>}
      </div>}
      {mapping ? <>
        <div className="segmented">{Array.from({ length: channelCount }, (_, i) =>
          <button key={i} className="button" type="button" disabled={mapped.busy}
            aria-pressed={mappedChannel === i + 1} onClick={() => selectMappedChannel(i + 1)}>CH{i + 1}</button>)}</div>
        {mapped.controls}
      </> : <PhysicalScopeControls channelCount={channelCount} session={physical?.scopeSession} virtual={virtual} profile={profile} live={physical?.settings?.scope}
        connected={!!virtual || physical?.status === 'connected'} locked={running || reader.busy}
        busy={configBusy} setBusy={setConfigBusy} log={log} />}
    </section>;
  const measurementPanel = <section className="panel scope-measurements instrument-themed" style={colors} aria-label={t('测量数据')}>
      <h2>{t('测量数据')}</h2>
      <table>
        <thead><tr>
          <th scope="col">{t('测量项目')}</th>
          {measurements.map((values, index) => <th key={index} scope="col"
            className={'mono scope-ch' + (index + 1)} data-active={values !== null}>CH{index + 1}</th>)}
        </tr></thead>
        <tbody>{measurementRows.map(({ key, label, unit, precision }) => <tr key={key}>
          <th scope="row">{t(label)} {!physical && <small className="mono">{unit}</small>}</th>
          {measurements.map((values, index) => <td key={index} className="mono" data-active={values !== null}>
            {physical ? numericLabel(values?.[key], unit) : values?.[key]?.toFixed(precision) ?? '—'}
          </td>)}
        </tr>)}</tbody>
      </table>
      {first && !hidden && <div className="scope-read-hint muted">
        {shown.frames?.map(f => <span key={f.channel} className="mono">CH{f.channel} · {t('偏移')} {numericLabel(f.offset, 'V')}　</span>)}
        {first.samples.length < first.points && <div>{t('测量值按完整帧计算，保存到记录的是图中显示的采样点。')}</div>}
      </div>}
    </section>;
  return <DevicePanelSections layout={layout} resize={resize} content={{ ...shared, waveform, acquisition, measurements: measurementPanel }} />;
}
