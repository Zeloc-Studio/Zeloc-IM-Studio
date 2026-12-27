import { useLanguage } from './i18n';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { ArrowRight, Check, Circle, GitBranch, LayoutGrid, ListFilter, Plus, Redo2, Search, SlidersHorizontal, Square, Undo2 } from 'lucide-react';
import { kindLabel } from './model';
import type { Device } from './model';
import { Dialog } from './Dialog';
import type { SampleTable } from './analysis';
import type { RecordTable } from './records';
import { WorkbenchReadback } from './WorkbenchReadback';
import { WidgetGrid } from './WidgetGrid';
import { isAnalysisWidget, widgetTypeKeys, widgetTypes } from './workbench';
import type { GridRect, WidgetType, WorkbenchWidget, WidgetConfiguration, WidgetSource } from './workbench';
import { analysisSources, hasPhysicalValues, resolveField, supportsLiveSource, waveformChannels, workspaceDevices } from './widgetData';
import type { PhysicalDeviceStatus, WidgetSample } from './widgetData';
import { mathOperations } from './mathData';
import type { Exchange } from './InstrumentPanel';
import type { CommandReply } from './engine';
import type { ExtensionFor } from './extensions';
import { sourceReplacements } from './workbenchBindings';
import { WidgetProperties } from './WidgetProperties';

interface Props {
  id: string;
  name: string;
  widgets: WorkbenchWidget[];
  selectedWidget: string | null;
  selectWidget: (id: string) => void;
  addWidget: (type: WidgetType) => void;
  addExtensionWidget: (extensionId: string) => void;
  widgetExtensions: ExtensionFor<'widget'>[];
  positionWidget: (id: string, rect: GridRect) => void;
  reorderWidget: (id: string, beforeId: string | null) => void;
  removeWidget: (id: string) => void;
  copyWidget: (id: string) => void;
  undoWidgets?: () => void;
  redoWidgets?: () => void;
  configureAnalysisWidget: (id: string, config: WidgetConfiguration) => void;
  bindWidget: (source?: WidgetSource) => void;
  instrumentControls: (source: WidgetSource) => ReactNode;
  samples: WidgetSample[];
  physicalDeviceStatus?: PhysicalDeviceStatus;
  devices: Device[];
  availableDevices: Device[];
  selectedDeviceIds?: string[];
  chooseDevices: (ids?: string[]) => void;
  switchSource: (from: string, to: string) => void;
  recordingTime: string | null;
  toggleRecording: () => void;
  configActions: ReactNode;
  workflowFeed?: ReactNode;
  records: SampleTable[];
  saveToRecords: (table: RecordTable) => void;
  runCommand?: (device: Device, command: string) => Promise<CommandReply>;
  exchanges: Exchange[];
  chooseCommandDevice: (widgetId: string, deviceId?: string) => void;
}

export function Workspace({ workflowFeed, id, name, widgets, selectedWidget, selectWidget, addWidget, positionWidget, reorderWidget, removeWidget, copyWidget, undoWidgets, redoWidgets,
  addExtensionWidget, widgetExtensions,
  configureAnalysisWidget, samples, devices: selectedDevices, availableDevices, selectedDeviceIds, chooseDevices, switchSource, recordingTime, toggleRecording, configActions,
  records: archive, saveToRecords: save, runCommand, exchanges, chooseCommandDevice, bindWidget, instrumentControls, physicalDeviceStatus }: Props) {
  const environment = physicalDeviceStatus ? 'physical' : 'simulation';
  const records = useMemo(() => archive.filter(r => r.environment === environment), [archive, environment]);
  const saveToRecords = (table: RecordTable) => save({ ...table, environment: table.environment ?? environment });
  const { t } = useLanguage();
  const [editing, setEditing] = useState(false);
  const [addMenu, setAddMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const menu = menuRef.current;
    const anchor = menu?.parentElement;
    if (!menu || !anchor) return;
    const header = document.querySelector('.topbar');
    const footer = document.querySelector('.statusbar');
    // 窗口缩放、滚动、按钮换行后按实际可用空间选择展开方向，避免菜单落在状态栏下方。
    const position = () => {
      const rect = anchor.getBoundingClientRect();
      const gap = 7;
      const above = rect.top - (header?.getBoundingClientRect().bottom ?? 0) - gap * 2;
      const below = (footer?.getBoundingClientRect().top ?? innerHeight) - rect.bottom - gap * 2;
      const up = below < Math.min(menu.scrollHeight + 2, 440) && above > below;
      menu.style.bottom = up ? 'calc(100% + 7px)' : 'auto';
      menu.style.top = up ? 'auto' : 'calc(100% + 7px)';
      menu.style.maxHeight = Math.min(440, Math.max(above, below, 48)) + 'px';
      const left = Math.min(document.documentElement.clientWidth - menu.offsetWidth - gap,
        Math.max(gap, rect.right - menu.offsetWidth));
      menu.style.left = (left - rect.left) + 'px';
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(anchor);
    if (footer) observer.observe(footer);
    if (header) observer.observe(header);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position);
    };
  }, [addMenu]);
  const [devicePickerOpen, setDevicePickerOpen] = useState(false);
  const [signalChainOpen, setSignalChainOpen] = useState(false);
  const [controlHost, setControlHost] = useState<HTMLDivElement | null>(null);
  const devices = workspaceDevices(selectedDevices, physicalDeviceStatus);
  const online = physicalDeviceStatus
    ? workspaceDevices(availableDevices.filter(device => physicalDeviceStatus(device.id).connected), physicalDeviceStatus) : [];
  const selectedOnline = online.filter(d => !selectedDeviceIds || selectedDeviceIds.includes(d.id)).length;
  const replacements = online.length ? sourceReplacements(widgets, availableDevices, online, devices) : [];
  const widget = widgets.find(({ id }) => id === selectedWidget);
  const boundDevice = widget?.source && devices.find(({ id }) => id === widget.source?.deviceId);
  const latest = samples.at(-1);
  const canRecord = physicalDeviceStatus
    ? devices.some(device => physicalDeviceStatus(device.id).connected && supportsLiveSource('trend', device, true) && hasPhysicalValues(latest, device.id))
    : samples.length > 0 && analysisSources(devices).length > 0;
  useEffect(() => {
    if (selectedWidget) controlHost?.parentElement?.scrollTo({ top: 0 });
  }, [selectedWidget, controlHost]);

  function editKeys(event: KeyboardEvent<HTMLElement>) {
    if (!editing || event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || !(event.ctrlKey || event.metaKey)
      || !(event.target instanceof Element) || event.target.closest('input, textarea, select, [contenteditable], dialog')) return;
    const key = event.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    event.preventDefault();
    if (key === 'y' || event.shiftKey) redoWidgets?.();
    else undoWidgets?.();
  }

  return <>
    <main className="workspace" onKeyDown={editKeys}>
      <div className="workspace-heading">
        <h1 className="ellipsis" title={name}>{name}</h1>
        <div className="heading-actions">
          <button type="button" className="button" aria-haspopup="dialog" onClick={() => setDevicePickerOpen(true)}>
            <ListFilter size={15} />{t('选择设备')} <span className="mono">{physicalDeviceStatus
              ? t('已选在线 {count}/{total}', { count: selectedOnline, total: devices.length })
              : devices.length + '/' + availableDevices.length}</span>
          </button>
          {widgets.some(({ type }) => type === 'math') && <button type="button" className="button" aria-haspopup="dialog"
            disabled={editing} onClick={() => setSignalChainOpen(true)}><GitBranch size={15} />{t('信号处理链')}</button>}
          <button type="button" className={'button record-button' + (recordingTime !== null ? ' recording' : '')}
            disabled={recordingTime === null && !canRecord} onClick={toggleRecording}>
            {recordingTime === null ? <Circle size={13} /> : <Square size={13} />}
            {t(recordingTime === null ? '开始记录' : '停止记录')}
            {recordingTime !== null && <span className="mono" aria-hidden="true">{recordingTime}</span>}
          </button>
          <button className={'button' + (editing ? ' selected' : '')} type="button" aria-pressed={editing}
            onClick={() => { setEditing(!editing); setAddMenu(false); }}>
            {editing ? <Check size={15} /> : <LayoutGrid size={15} />}{t(editing ? '完成布局' : '编辑布局')}
          </button>
          {editing && <div className="workbench-history" role="group" aria-label={t('布局历史')}>
            <button type="button" className="button icon-button" disabled={!undoWidgets} onClick={undoWidgets}
              title={t('撤销')} aria-label={t('撤销')}><Undo2 size={15} /></button>
            <button type="button" className="button icon-button" disabled={!redoWidgets} onClick={redoWidgets}
              title={t('重做')} aria-label={t('重做')}><Redo2 size={15} /></button>
          </div>}
          <div className="menu-anchor">
            <button className="button" aria-expanded={addMenu} onClick={() => setAddMenu(!addMenu)}><Plus size={15} />{t('添加控件')}</button>
            {addMenu && <div ref={menuRef} className="floating-menu" aria-label={t('添加控件')}>
              {widgetTypeKeys.map((type) => <button key={type} onClick={() => { addWidget(type); setAddMenu(false); }}><Plus size={14} />{t(widgetTypes[type].label)}</button>)}
              {widgetExtensions.length > 0 && <>
                <span className="floating-menu-heading">{t('扩展控件')}</span>
                {widgetExtensions.map((extension) => <button key={extension.id} title={extension.description}
                  onClick={() => { addExtensionWidget(extension.id); setAddMenu(false); }}>
                  <Plus size={14} />{extension.name}
                </button>)}
              </>}
            </div>}
          </div>
          {configActions}
        </div>
      </div>

      {!physicalDeviceStatus && !canRecord && devices.length > 0 && <p className="record-source-hint">{t('当前设备未发布可记录的标量，请检查连接和驱动能力。')}</p>}
      {physicalDeviceStatus && (recordingTime !== null || !canRecord || devices.some(d => ['scope', 'generator'].includes(d.kind) || physicalDeviceStatus(d.id).ivi)) &&
        <p className="record-source-hint" role="status">{t(recordingTime !== null || canRecord
          ? '仅记录开始后的新读数。信号源和 IVI 按回读更新，示波器按采集帧记录峰峰值。'
          : devices.some(d => physicalDeviceStatus(d.id).connected && supportsLiveSource('trend', d, true))
            ? '等待首次读数，请先读取参数或启动采集。' : '当前设备未发布可记录的标量，请检查连接和驱动能力。')}</p>}
      {physicalDeviceStatus && online.length > 0 && (replacements.length > 0 || !selectedOnline) &&
        <section className="bench-source-notice">
          <div className="bench-source-summary">
            <strong>{t('已连接 {total} 台，本工作台已选其中 {count} 台', { total: online.length, count: selectedOnline })}</strong>
            <button type="button" className="text-button" onClick={() => setDevicePickerOpen(true)}>{t('选择设备')}</button>
          </div>
          {replacements.length > 0 && <small className="muted">{t(recordingTime !== null ? '请先停止记录再切换数据源。'
            : '可将同一档案的实时读数切换到在线设备，命令和工作流保持不变。')}</small>}
          {replacements.map(({ from, candidates }) => <div className="bench-source-row" key={from.id}>
            <span>{from.model} · {from.address} · {physicalDeviceStatus(from.id).connected
              ? t('未选入工作台') : t(physicalDeviceStatus(from.id).label)}</span>
            <ArrowRight size={14} aria-hidden="true" />
            {candidates.length === 1
              ? <button type="button" className="button" disabled={recordingTime !== null}
                onClick={() => switchSource(from.id, candidates[0].id)}>
                {t(from.id === candidates[0].id ? '选入工作台' : '切换到')} {candidates[0].model} · {candidates[0].address}
              </button>
              : <select aria-label={t('为 {source} 选择在线设备', { source: from.model + ' · ' + from.address })}
                value="" disabled={recordingTime !== null} onChange={e => switchSource(from.id, e.target.value)}>
                <option value="" disabled>{t('选择在线设备')}</option>
                {candidates.map(d => <option key={d.id} value={d.id}>{d.vendor} {d.model} · {d.address}</option>)}
              </select>}
          </div>)}
        </section>}

      {workflowFeed}
      <WidgetGrid key={physicalDeviceStatus ? 'physical' : 'simulation'} workbenchId={id} widgets={widgets} devices={devices} availableDevices={availableDevices}
        samples={samples} physicalDeviceStatus={physicalDeviceStatus} editing={editing} selected={selectedWidget}
        select={(id) => {
          selectWidget(id);
          if (id === selectedWidget && window.matchMedia('(max-width: 930px)').matches) {
            controlHost?.closest('aside')?.scrollIntoView({ block: 'nearest' });
          }
        }} position={positionWidget} reorder={reorderWidget}
        remove={removeWidget} copy={copyWidget} records={records} saveToRecords={saveToRecords} configure={configureAnalysisWidget}
        exchanges={exchanges} runCommand={runCommand} chooseCommandDevice={chooseCommandDevice}
        controlHost={controlHost} instrumentControls={instrumentControls} />
    </main>
    <aside className="inspector widget-inspector" id="widget-properties" aria-label={t('控件属性')}>
      <div className="inspector-top"><h2>{t('控件属性')}</h2></div>
      <div className="inspector-content widget-inspector-content" inert={editing}>
        {widget ? <WidgetProperties widget={widget} devices={devices} change={bindWidget} status={physicalDeviceStatus} />
          : <p className="inspector-empty"><SlidersHorizontal size={17} aria-hidden="true" />{t('选择控件以设置数据源和仪器。')}</p>}
        <div ref={setControlHost} />
        {widget && !['command', 'waveform'].includes(widget.type) && physicalDeviceStatus && devices.map(device => {
          const connection = physicalDeviceStatus(device.id).ivi;
          if (!connection || (connection.iviReading && boundDevice && device.id !== boundDevice.id)) return null;
          return <WorkbenchReadback key={device.id + ':' + connection.connectionId} connection={connection}
            name={device.model + ' · ' + device.iviLogicalName} time={connection.iviReading?.time}/>;
        })}
        {widget?.source && !isAnalysisWidget(widget.type) && widget.type !== 'math' && widget.type !== 'command'
          && boundDevice && resolveField(widget.type, boundDevice, widget.source) && instrumentControls(widget.source)}
      </div>
    </aside>
    {devicePickerOpen && <WorkbenchDevices status={physicalDeviceStatus} devices={availableDevices} selectedDeviceIds={selectedDeviceIds}
      close={() => setDevicePickerOpen(false)} save={(ids) => { chooseDevices(ids); setDevicePickerOpen(false); }} />}
    {signalChainOpen && <Dialog title={t('信号处理链')} close={() => setSignalChainOpen(false)}>
      <div className="signal-chain-list">
        {widgets.filter(({ type }) => type === 'math').map((output, index) => {
          const math = output.math;
          const sources = math?.operation === 'overlay' ? [math.first, math.second, math.third, math.fourth]
            : [math?.first, math?.second, math?.third, math?.temperature];
          const inputs = sources.flatMap((input) => {
            if (!input) return [];
            if ('recordId' in input) {
              const table = records.find(({ id }) => id === input.recordId);
              return [table?.columns[input.column] ? table.name + ' · ' + table.columns[input.column] : t('来源已不可用')];
            }
            if ('widgetId' in input) {
              const source = widgets.find(({ id }) => id === input.widgetId);
              if (source?.type === 'waveform' && input.channel) {
                const bound = devices.find(({ id }) => id === source.source?.deviceId);
                if (!bound || !source.source || !supportsLiveSource('waveform', bound, !!physicalDeviceStatus)
                  || !waveformChannels(bound, source.source).includes(input.channel)) return [t('来源已不可用')];
              }
              return [[source?.title ?? (source ? t(widgetTypes[source.type].label) : t('来源已不可用')), input.channel?.startsWith('CH') ? input.channel : '']
                .filter(Boolean).join(' · ')];
            }
            const source = input.device;
            const device = devices.find(({ id }) => id === source.deviceId);
            if (!device) return [t('来源已不可用')];
            const type = source.field === 'waveform' ? 'spectrum' : 'trend';
            const field = supportsLiveSource(type, device, !!physicalDeviceStatus) && resolveField(type, device, source);
            if (!field) return [t('来源已不可用')];
            return [[device.model, source.channel, t(field.label)].filter(Boolean).join(' · ')];
          });
          return <div key={output.id} className="panel signal-chain-row">
            <div>{inputs.length ? inputs.map((input, at) => <span key={at}>{input}</span>) : <span>{t('选择数据源')}</span>}</div>
            <ArrowRight size={15} aria-hidden="true" />
            <div><strong>{t(mathOperations[math?.operation ?? 'overlay'])}</strong><button type="button" className="text-button" onClick={() => {
              selectWidget(output.id);
              setSignalChainOpen(false);
            }}>{output.title ?? t('数学')} #{index + 1}</button></div>
          </div>;
        })}
      </div>
    </Dialog>}
  </>;
}

function WorkbenchDevices({ devices, selectedDeviceIds, close, save, status }: {
  status?: PhysicalDeviceStatus;
  devices: Device[];
  selectedDeviceIds?: string[];
  close: () => void;
  save: (ids?: string[]) => void;
}) {
  const { t } = useLanguage();
  const [all, setAll] = useState(selectedDeviceIds === undefined);
  const [selected, setSelected] = useState(() => new Set(selectedDeviceIds ?? devices.map(({ id }) => id)));
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const visible = devices.filter((device) => [device.vendor, device.model, device.address, device.transport,
    kindLabel[device.kind], t(kindLabel[device.kind])].join(' ').toLowerCase().includes(query));
  if (status) visible.sort((a, b) => Number(status(b.id).connected) - Number(status(a.id).connected));
  const count = all ? devices.length : devices.filter(({ id }) => selected.has(id)).length;
  const setVisible = (checked: boolean) => setSelected((current) => {
    const next = new Set(current);
    for (const { id } of visible) {
      if (checked) next.add(id);
      else next.delete(id);
    }
    return next;
  });

  return <Dialog title={t('工作台设备')} close={close} className="workbench-device-dialog">
    <div className="workbench-device-toolbar">
      <div className="segmented" role="group" aria-label={t('设备范围')}>
        <button type="button" aria-pressed={all} onClick={() => setAll(true)}>{t('全部设备')}</button>
        <button type="button" aria-pressed={!all} onClick={() => setAll(false)}>{t('指定设备')}</button>
      </div>
      <span className="mono muted" role="status">{t('已选 {count} 台', { count })}</span>
    </div>
    <label className="search">
      <Search size={15} /><input aria-label={t('搜索仪器')} placeholder={t('搜索仪器…')}
        value={search} onChange={(event) => setSearch(event.target.value)} />
    </label>
    {!all && visible.length > 0 && <div className="workbench-device-bulk">
      <button type="button" className="text-button" onClick={() => setVisible(true)}>{t('选中当前列表')}</button>
      <button type="button" className="text-button" onClick={() => setVisible(false)}>{t('清除当前列表选择')}</button>
    </div>}
    <div className="workbench-device-list">
      {visible.map(({ id, model, vendor, address, transport }) => <label className="workbench-device-option" key={id}>
        <input type="checkbox" checked={all || selected.has(id)} disabled={all} onChange={(event) => {
          const checked = event.target.checked;
          setSelected((current) => {
            const next = new Set(current);
            if (checked) next.add(id);
            else next.delete(id);
            return next;
          });
        }} />
        <span><strong>{vendor} {model}{status && <span className="bench-device-state" data-online={status(id).connected}> · {t(status(id).label)}</span>}</strong><small className="mono muted">{address}</small></span>
        <span className="interface-tag">{transport}</span>
      </label>)}
      {!visible.length && <p className="workbench-device-empty muted">{t('没有匹配的仪器')}</p>}
    </div>
    <div className="modal-actions">
      <button type="button" className="button" onClick={close}>{t('取消')}</button>
      <button type="button" className="button primary" onClick={() => save(all ? undefined : devices.filter(({ id }) => selected.has(id)).map(({ id }) => id))}>
        <Check size={15} />{t('保存选择')}
      </button>
    </div>
  </Dialog>;
}
