import { brandLabel, brandSearch, modelTitle, resolveBrandInput } from './brandNames';
import type { InstrumentConnectionView } from './useInstrumentSessions';
import { endpointKey } from './resourceHub';
import { AdapterEditor, validateAdapterText } from './AdapterEditor';
import { builtinAdapter, adapters } from './adapterRegistry';
import { ModelCapabilityInfo, modelSummary, useModelCapabilities } from './ModelCapabilityInfo';
import { capabilitiesFor, indexModelCapabilities } from './modelCapabilities';
import { replyKey } from './terminalSyntax';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { Plus, Trash2, Upload } from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { readDevicePhoto } from './devicePhoto';
import { deviceChannelCount, channelLimit } from './deviceChannels';
import { catalogConnection, devicePluginProfile, pluginCategories, pluginCategoryKey, catalogModelKey, catalogProfileById, profileFits, catalogSources, matchCommandProfile, sameVendor } from './catalog';
import { useCatalog } from './CatalogContext';
import { is34401Profile, isKeithleySupplyProfile } from './instrumentProfiles';
import { instrumentTarget, meterSerialDefaults, supplySerialDefaults, canAutoConfigureIviDmm6500, canUseIviClass, connectionAddress, connectionDraft, connectionVisaBackend, transports, validConnection, validSerialPort, matchesIviBinding } from './connection';
import { ConnectionFields, VisaBackendField } from './ConnectionFields';
import { discoverInstrumentResources, preferredVisaBackend, validLanHost, validUsbResource } from './instrumentResources';
import type { InstrumentResources } from './instrumentResources';
import { validatedInstrumentWebUrl } from './instrumentIdentity';
import { Dialog } from './Dialog';
import { useLanguage } from './i18n';
import type { MessageKey } from './i18n';
import { autoIviDmm6500, iviClassesForKind, iviClassLabels, identityQueryPattern, iviLogicalNamePattern, kindLabel, makeId } from './model';
import type { CommandSet, ConnectionConfig, Device, IviClass, Kind, Transport, VisaBackend } from './model';
import { reviewedModels, reviewedFor } from './reviewedCatalog';
import { exactReferenceByModel, referenceModelSuggestions } from './modelReferences';
import { SuggestionInput } from './SuggestionInput';
import { physicalMeterControlsSchema } from './physicalMeterControls';
import type { PhysicalMeterControls } from './physicalMeterControls';

export function DeviceEditor({ device, preset, savedDevices, initialKind, isNew, close, save, remove, sessionView }: {
  sessionView?: (device: Device) => InstrumentConnectionView | undefined;
  device?: Device; preset?: ConnectionConfig; initialKind?: Kind; isNew: boolean; close: () => void; save: (device: Device) => void;
  remove?: () => void; savedDevices: Device[];
}) {
  const { t } = useLanguage();
  const { profiles, models: modelIndex } = useCatalog();
  const capabilities = useModelCapabilities();
  const pinned = device?.commandSet?.mode === 'catalog' ? device.commandSet.profileId : device?.catalogId;
  const [kind, setKind] = useState<Kind | ''>(device?.kind ?? initialKind ?? '');
  const categories = useMemo(() => pluginCategories(profiles), [profiles]);
  const [category, setCategory] = useState(() => device && pluginCategoryKey(devicePluginProfile(device, profiles)));
  const group = category ? categories.get(category) : undefined;
  const [selectedDefinition, selectDefinition] = useState(pinned);
  const typeModels = useMemo(() => {
    if (group) return [];
    const entries = modelIndex.filter((entry) => entry.kind === kind && !pluginCategoryKey(entry.profile));
    const existing = new Set(entries.map(catalogModelKey));
    const extra = adapters.filter(a => a.kind === kind).flatMap(a => a.models.map(model => ({ kind: a.kind, vendor: a.vendor, model })));
    return [...entries, ...[...referenceModelSuggestions, ...reviewedModels, ...extra].filter(entry => {
      const k = catalogModelKey(entry);
      if (entry.kind !== kind || existing.has(k)) return false;
      existing.add(k);
      return true;
    })];
  }, [modelIndex, kind, group]);
  const vendors = useMemo(() => [...new Map(typeModels.filter((entry) => entry.vendor)
    .map((entry) => [entry.vendor.toLowerCase(), entry.vendor])).values()].sort((a, b) => a.localeCompare(b)), [typeModels]);
  const [vendorInput, setVendor] = useState(device?.vendor ?? '');
  const vendor = useMemo(() => group || vendorInput === device?.vendor ? vendorInput : resolveBrandInput(vendorInput, vendors),
    [group, vendorInput, device?.vendor, vendors]);
  const [model, setModel] = useState(device?.model ?? '');
  const definition = group?.profiles.find(item => item.id === selectedDefinition && item.vendor === vendor && item.model === model);
  const modelCapabilities = useMemo(() => definition ? indexModelCapabilities([definition]) : capabilities, [definition, capabilities]);
  const [webUiUrl, setWebUiUrl] = useState(device?.webUiUrl ?? '');
  const [identity, setIdentity] = useState(device?.identity ?? '');
  // 覆盖项绑定到具体档案，切换型号后不得把上一台的通道数或控制命令套到新设备上。
  const profileKey = JSON.stringify([kind, definition?.id, vendor.trim().toUpperCase(), model.trim().toUpperCase()]);
  const [queryDraft, setQueryDraft] = useState({ profileKey, query: device?.identityQuery === undefined ? '*IDN?' : device.identityQuery ?? '' });
  const identityQuery = queryDraft.profileKey === profileKey ? queryDraft.query : '*IDN?';
  const [overrides, setOverrides] = useState(() => ({ profileKey, count: device?.channelCount, mapping: device?.adapter ? JSON.stringify(device.adapter, null, 2) : '',
    panel: device?.meterControls ? JSON.stringify(device.meterControls, null, 2) : '' }));
  const current = overrides.profileKey === profileKey ? overrides : { profileKey, count: undefined, panel: '', mapping: '' };
  const panelConfig = current.panel;
  const [initialProfileKey] = useState(profileKey);
  const [driverKey, setDriverKey] = useState(profileKey);
  const [storedDriver, setDriver] = useState<'scpi' | IviClass | 'ivi-auto'>(device?.iviLogicalName === autoIviDmm6500
    ? 'ivi-auto' : device?.iviLogicalName ? device.iviClass ?? 'IviDmm' : 'scpi');
  const driver = driverKey === profileKey ? storedDriver : 'scpi';
  const [iviName, setIviName] = useState(device?.iviLogicalName === autoIviDmm6500 ? '' : device?.iviLogicalName ?? '');
  const [photo, setPhoto] = useState(device?.photo);
  const [loadingPhoto, setLoadingPhoto] = useState(false);
  const [photoError, setPhotoError] = useState(false);
  const [commands, setCommands] = useState(device?.commands ?? []);
  const [bindingKey, setBindingKey] = useState(profileKey);
  const [storedMode, setCommandMode] = useState<CommandSet['mode']>(device?.commandSet?.mode === 'custom' || device?.commandSet?.mode === 'generic'
    ? device.commandSet.mode : device?.commandSet?.mode === 'catalog' || (pinned && !device?.commandSet) ? 'catalog' : 'auto');
  const [storedProfile, setProfileId] = useState(pinned ?? '');
  const commandMode = group ? 'catalog' : bindingKey !== profileKey && storedMode === 'catalog' ? 'auto' : storedMode;
  const profileId = group ? definition?.id ?? '' : bindingKey === profileKey ? storedProfile : '';
  const [transport, setTransport] = useState<Transport>(preset?.transport ?? device?.transport ?? 'LAN');
  const [connections, setConnections] = useState<Partial<Record<Transport, ConnectionConfig>>>({});
  const [initialConnection] = useState(() => preset ?? connectionDraft(device?.transport ?? 'LAN', device));
  const [previous] = useState(() => savedDevices.find(item => item.id === device?.id));
  const [error, setError] = useState<MessageKey | null>(null);
  const [resources, setResources] = useState<InstrumentResources>();
  const [resourceStatus, setResourceStatus] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  const [resourceRefresh, setResourceRefresh] = useState(0);
  const [selectedBackends, setSelectedBackends] = useState<Partial<Record<Transport, VisaBackend>>>({});
  const advancedOptions = useRef<HTMLDetailsElement>(null);
  const webUrlHelpId = useId();
  const identityOptions = useRef<HTMLDetailsElement>(null);
  const meterMapping = useRef<HTMLDetailsElement>(null);
  const simulationOptions = useRef<HTMLDetailsElement>(null);
  const driverHelpId = useId();
  const meterMappingHelpId = useId();
  const commandSourceHelpId = useId();
  const identityHelpId = useId();
  const desktop = isTauri();
  const serialMeter = kind === 'dmm' && is34401Profile({ kind, vendor, model });
  const serialSupply = kind === 'supply' && isKeithleySupplyProfile({ kind, vendor, model });
  const base = transport === initialConnection.transport ? initialConnection : connectionDraft(transport);
  const selectedConfig = connections[transport] ?? base;
  const draft = selectedConfig.transport === 'RS-232' && serialMeter && selectedConfig.flowControl === 'none'
    ? meterSerialDefaults(selectedConfig) : selectedConfig;
  const requestedBackend = connectionVisaBackend(draft);
  const savedBackend = 'visaBackend' in draft ? draft.visaBackend : undefined;
  const chosenBackend = selectedBackends[transport];
  const visaBackend = requestedBackend && (chosenBackend ??
    (driver !== 'scpi' || savedBackend
      ? requestedBackend : preferredVisaBackend(draft, resources)));
  const connection = visaBackend && (chosenBackend || visaBackend !== requestedBackend) ? { ...draft, visaBackend } : draft;
  const addressUnchanged = !isNew && device && draft === initialConnection;
  const legacyUnchanged = !isNew && device && !device.connection && draft === initialConnection;
  const address = addressUnchanged ? device.address : connectionAddress(connection);
  const classOptions = kind ? iviClassesForKind[kind] : [];
  const canSelectIvi = classOptions.length > 0 && visaBackend === 'system';
  const canSelectAutoIvi = kind === 'dmm' && canSelectIvi && canAutoConfigureIviDmm6500(connection, model, vendor);
  const iviClass = driver === 'ivi-auto' ? canSelectAutoIvi ? 'IviDmm' : undefined
    : driver !== 'scpi' && canSelectIvi && classOptions.includes(driver) ? driver : undefined;
  const activeDriver = iviClass ? driver : 'scpi';
  const iviEnabled = !!iviClass;
  const fallingBackToScpi = driver !== 'scpi' && !iviEnabled;
  function classMissing(name: IviClass) {
    return name === 'IviDmm' ? resources?.ivi.available === false
      : !!resources?.ivi.classes && !resources.ivi.classes[name];
  }
  const missingClass = iviClass ? classMissing(iviClass) : classOptions.length > 0 && classOptions.every(classMissing);
  // 旧版配置可能未发布类信息，资源一致时仍允许用原厂驱动验证。
  function bindingMismatch(name: string): MessageKey | undefined {
    const ivi = resources?.ivi;
    if (!iviClass || !ivi || !name) return;
    const classes = ivi.logicalClasses?.[name];
    if (Array.isArray(classes) && classes.length && !classes.includes(iviClass)) {
      return '该逻辑名称登记的仪器类与所选驱动不匹配。';
    }
    const registered = ivi.logicalResources?.[name];
    if (typeof registered === 'string' && !matchesIviBinding(connection, registered)) {
      return '该逻辑名称指向其他 VISA 地址，请核对仪器地址或更换逻辑名称。';
    }
  }
  const names = iviClass ? (resources?.ivi.logicalNames ?? []).filter(name => !bindingMismatch(name)) : [];
  const iviError = iviName.trim() && !iviLogicalNamePattern.test(iviName.trim())
    ? '请填写有效的 IVI 逻辑名称，并选择匹配的系统 VISA 资源。' : bindingMismatch(iviName.trim());
  const showIdentityQuery = !iviEnabled && (connection.transport === 'LAN' || connection.transport === 'RS-232' || !!visaBackend);
  const autoProfile = useMemo(() => kind ? matchCommandProfile(kind, vendor, model, modelIndex) : undefined, [kind, vendor, model, modelIndex]);
  const compatible = useMemo(() => group?.profiles ?? (kind ? profiles.filter(profile =>
    !pluginCategoryKey(profile) && profileFits(profile, { kind, vendor, model })) : []),
    [kind, vendor, model, profiles, group]);
  const selectedProfile = commandMode === 'catalog' ? catalogProfileById(compatible, profileId) : commandMode === 'auto' ? autoProfile : undefined;
  const modelReference = kind && exactReferenceByModel.get(catalogModelKey({ kind, vendor, model }));
  const hasCategory = Boolean(kind);
  // 已有发现结果时直接核对，不因打开确认页再次触发局域网发现。
  const discoverLan = transport === 'LAN' && ((!preset && (!device || previous === device)) || resourceRefresh > 0);
  const webAddress = webUiUrl.trim() ? validatedInstrumentWebUrl(webUiUrl) : undefined;
  const invalidWebAddress = Boolean(webUiUrl.trim() && !webAddress);
  const savedLanResources = useMemo(() => savedDevices.flatMap((item) => {
    if (item.id === device?.id || item.transport !== 'LAN') return [];
    const config = connectionDraft('LAN', item);
    if (config.transport !== 'LAN' || !validConnection(config)) return [];
    const resource = config.protocol === 'tcp'
      ? 'TCPIP0::' + config.host.trim() + '::' + config.port + '::SOCKET' : connectionAddress(config);
    return [{ resource, name: t('已保存的档案') + ' · ' + item.model }];
  }), [savedDevices, device?.id, t]);

  useEffect(() => {
    if (!desktop || !hasCategory) return;
    let cancelled = false;
    setResourceStatus('loading');
    void discoverInstrumentResources(discoverLan).then((result) => {
      if (cancelled) return;
      setResources(result);
      setResourceStatus('done');
    }, () => {
      if (!cancelled) { setResources(undefined); setResourceStatus('error'); }
    });
    return () => { cancelled = true; };
  }, [desktop, discoverLan, hasCategory, resourceRefresh]);

  const models = useMemo(() => [...new Map(typeModels
    .filter((entry) => !vendor.trim() || !entry.vendor || sameVendor(entry.vendor, vendor))
    .map((entry) => [entry.vendor.toLowerCase() + ':' + entry.model.toLowerCase(), entry])).values()]
    .sort((a, b) => a.model.localeCompare(b.model, undefined, { numeric: true })), [typeModels, vendor]);

  function chooseDefinition(items: typeof profiles, preferredVendor = '') {
    const entry = items.length === 1 ? items[0] : undefined;
    const sameBrand = items.length > 0 && items.every(item => item.vendor === items[0].vendor);
    setVendor(entry?.vendor ?? (sameBrand ? items[0].vendor! : preferredVendor));
    setModel(entry?.model ?? '');
    selectDefinition(entry?.id);
    if (entry && isNew) setTransport(catalogConnection(entry).transport);
  }

  function chooseCategory(key: string) {
    const next = categories.get(key);
    if (group || next) {
      // 分类来自插件时将来源固定到所选条目，避免其他插件的同名型号覆盖它。
      setCommandMode('auto');
      setProfileId('');
      chooseDefinition(next?.profiles ?? []);
    }
    setKind(next?.kind ?? key as Kind);
    setCategory(next ? key : undefined);
  }

  function updateConnection(config: ConnectionConfig) {
    const keepBackend = config.transport === 'USB' && config.protocol === 'raw' ? undefined : savedBackend;
    const updated = config.transport === 'RS-232' ? config : { ...config, visaBackend: keepBackend };
    setConnections((previous) => ({ ...previous, [config.transport]: updated }));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (category && !definition) {
      setError('请重新选择插件仪器类别和型号。');
      return;
    }
    if (!kind || !model.trim() || !vendor.trim() || !address) {
      setError('请填写品牌、型号和连接地址。');
      return;
    }
    if (!legacyUnchanged && !validConnection(connection)) {
      setError('请检查接口配置。');
      return;
    }
    if (!addressUnchanged && (connection.transport === 'LAN' && !validLanHost(connection.host) ||
        connection.transport === 'USB' && !validUsbResource(connection.resource, connection.protocol) ||
        connection.transport === 'RS-232' && !validSerialPort(connection.port))) {
      setError('请按字段提示修改无效的连接地址。');
      return;
    }
    const newKey = instrumentTarget(connection, true)?.key;
    if (newKey && (!previous || endpointKey(previous) !== newKey)) {
      if (savedDevices.some(d => d.id !== device?.id && endpointKey(d) === newKey)) {
        setError('地址已被其他档案使用，请检查仪器管理页面。');
        return;
      }
      if (previous && !savedDevices.includes(previous)) {
        setError('档案已更新，请重新打开后再修改地址。');
        return;
      }
      const current = previous && sessionView?.(previous);
      if (current && (current.workflowBusy || !['offline', 'error'].includes(current.status))) {
        setError('此仪器正在使用，请先断开连接。');
        return;
      }
    }
    if (invalidWebAddress) {
      if (advancedOptions.current) advancedOptions.current.open = true;
      setError('请输入有效的 HTTP 或 HTTPS 网页地址。');
      return;
    }
    let query = identityQuery.trim();
    const iviLogicalName = activeDriver === 'ivi-auto' ? autoIviDmm6500 : iviEnabled ? iviName.trim() : undefined;
    if (iviEnabled && activeDriver !== 'ivi-auto' && (!canUseIviClass(connection) || !iviLogicalName || iviError)) {
      setError(iviError ?? '请填写有效的 IVI 逻辑名称，并选择匹配的系统 VISA 资源。');
      return;
    }
    if (query && (query.length > 128 || !identityQueryPattern.test(query))) {
      if (showIdentityQuery) {
        if (advancedOptions.current) advancedOptions.current.open = true;
        if (identityOptions.current) identityOptions.current.open = true;
        setError('请输入一条不带参数的身份查询指令。');
        return;
      }
      query = device?.identityQuery === undefined ? '*IDN?' : device.identityQuery ?? '';
    }
    if (commandMode === 'catalog' && !selectedProfile && (!device || !pinned || profileId !== pinned)) {
      if (advancedOptions.current) advancedOptions.current.open = true;
      setError('请选择命令库定义。');
      return;
    }
    const validCommands = commands.map((item) => ({ command: item.command.trim(), response: item.response.trim() }));
    if (validCommands.some((item) => !item.command || !item.response)) {
      if (advancedOptions.current) advancedOptions.current.open = true;
      if (simulationOptions.current) simulationOptions.current.open = true;
      setError('请填完整每条指令和应答，或删除空行。');
      return;
    }
    if (new Set(validCommands.map((item) => replyKey(item.command))).size !== validCommands.length) {
      if (advancedOptions.current) advancedOptions.current.open = true;
      if (simulationOptions.current) simulationOptions.current.open = true;
      setError('指令名称重复。');
      return;
    }
    const labelChanged = device && (device.kind !== kind || device.model !== model.trim() || device.vendor !== vendor.trim());
    const enteredIdentity = labelChanged && identity === device.identity ? '' : identity.trim();
    let meterControls: PhysicalMeterControls | undefined;
    if (kind === 'dmm' && panelConfig.trim()) {
      try { meterControls = physicalMeterControlsSchema.parse(JSON.parse(panelConfig)); }
      catch {
        if (iviEnabled && initialProfileKey === profileKey) meterControls = device?.meterControls;
        else {
          if (advancedOptions.current) advancedOptions.current.open = true;
          if (meterMapping.current) meterMapping.current.open = true;
          setError('实机面板配置格式无效。');
          return;
        }
      }
    }
    const mapping = validateAdapterText(current.mapping, { kind, vendor, model });
    if (mapping.error || (mapping.adapter && meterControls)) {
      if (advancedOptions.current) advancedOptions.current.open = true;
      const editor = advancedOptions.current?.querySelector<HTMLDetailsElement>('details[data-adapter-editor]');
      if (editor) editor.open = true;
      setError(mapping.error ? '请检查高级设置中的功能映射。' : '请仅保留功能映射或万用表测量映射中的一项。');
      return;
    }
    save({
      adapter: mapping.adapter,
      id: device?.id ?? makeId(), model: model.trim(), vendor: vendor.trim(), kind, transport, address,
      webUiUrl: webAddress,
      identity: enteredIdentity || [vendor.trim(), model.trim(), 'SIM', '1.0'].join(','),
      identityQuery: query === '*IDN?' ? undefined : query || null,
      meterControls, channelCount: current.count,
      iviLogicalName, iviClass: iviLogicalName ? iviClass : undefined,
      commands: validCommands, photo,
      panelAppearance: device?.kind === kind ? device.panelAppearance : undefined,
      panelLayout: device?.kind === kind ? device.panelLayout : undefined,
      catalogId: definition?.id ?? (!labelChanged && device?.kind === kind && !devicePluginProfile(device, profiles) ? device.catalogId : undefined),
      commandSet: commandMode === 'catalog' ? { mode: commandMode, profileId } : { mode: commandMode },
      connection: legacyUnchanged && !validConnection(connection) ? undefined : connection,
    });
  }

  return <Dialog title={t(isNew ? '添加仪器' : '编辑仪器档案')} className="device-editor-dialog" close={close}>
    <form className="editor device-editor" data-exit-draft="dirty" onSubmit={submit} onChange={() => setError(null)}>
      {previous && previous.address !== address && <p className="device-editor-help">
        {t('地址变更')}　{previous.address} → {address}
      </p>}
      <div className="form-grid">
        <label className="span-two">{t('仪器类别')}<select value={group ? category : kind} required onChange={(event) => chooseCategory(event.target.value)}>
          <option value="" disabled>{t('选择仪器类别')}</option>
          {Object.entries(kindLabel).map(([id, label]) => <option key={id} value={id}>{t(label)}</option>)}
          {categories.size > 0 && <optgroup label={t('插件仪器类别')}>
            {[...categories].map(([id, item]) => <option key={id} value={id}>{item.name} · {t(kindLabel[item.kind])}</option>)}
          </optgroup>}
        </select></label>
        {group ? <>
          <label>{t('品牌')}<select required value={vendor} onChange={e =>
            chooseDefinition(group.profiles.filter(item => item.vendor === e.target.value), e.target.value)}>
            <option value="" disabled>{t('选择仪器品牌')}</option>
            {[...new Set(group.profiles.map(item => item.vendor!))].map(name => <option key={name} value={name}>{brandLabel(name)}</option>)}
          </select></label>
          <label>{t('型号')}<select required value={definition?.id ?? ''} onChange={e =>
            chooseDefinition(group.profiles.filter(item => item.id === e.target.value))}>
            <option value="" disabled>{t('请选择型号资料')}</option>
            {group.profiles.filter(item => !vendor || item.vendor === vendor).map(item =>
              <option key={item.id} value={item.id}>{!vendor ? brandLabel(item.vendor) + ' · ' : ''}{item.model}
                {group.profiles.some(other => other.id !== item.id && other.vendor === item.vendor && other.model === item.model)
                  ? ' · ' + item.id.slice('extension:'.length) : ''}</option>)}
          </select></label>
        </> : kind && <>
          <SuggestionInput label={t('品牌')} value={vendorInput} displayValue={brandLabel(vendor)}
            options={vendors.map((name) => ({ id: name, label: brandLabel(name), search: brandSearch(name) }))}
            write={setVendor} choose={(option) => setVendor(option.id)} />
          <SuggestionInput label={t('型号')} value={model} options={models.map((entry, index) => ({
            id: String(index), label: !vendor.trim() && entry.vendor ? brandLabel(entry.vendor) + ' · ' + entry.model : entry.model,
            search: entry.model + ' ' + brandSearch(entry.vendor),
            summary: modelSummary(t, capabilitiesFor(capabilities, entry)),
          }))} write={setModel} choose={(option) => {
            const selected = models[Number(option.id)];
            setModel(selected.model);
            if (!vendor.trim() && selected.vendor) setVendor(selected.vendor);
          }} />
        </>}
      </div>

      {kind && <>
        {!!device?.commands.length && initialProfileKey !== profileKey && <p role="status" className="device-editor-help">
          {t('设备型号已更改，原有自定义模拟应答仍保留，请逐条核对。')}
        </p>}
        {device?.adapter && initialProfileKey !== profileKey && <p role="status" className="device-editor-help">
          {t('型号已改变，保存后将移除原档案的功能映射。')}
        </p>}
        {device?.meterControls && initialProfileKey !== profileKey && <p role="status" className="device-editor-help">
          {t('品牌或型号已改变。保存后将移除原万用表面板配置，如需保留请先取消并导出档案。')}
        </p>}
        {model.trim() && vendor.trim() && <ModelCapabilityInfo info={capabilitiesFor(modelCapabilities, { kind, vendor, model })} />}
        <fieldset className="device-editor-section">
          <legend>{t('实机通讯')}</legend>
          <p className="device-editor-help">{t('先选仪器实际使用的接口，再按仪器的通讯设置填写地址。保存后可在设备面板用「连接诊断」试连。')}</p>
          {desktop && <div className="device-editor-resources">
            <button type="button" className="text-button" disabled={resourceStatus === 'loading'}
              onClick={() => setResourceRefresh((current) => current + 1)}>{t('刷新电脑上的仪器资源')}</button>
            {resourceStatus === 'loading' && <span role="status">{t('正在查找串口、网络和仪器驱动…')}</span>}
            {resourceStatus === 'error' && <span role="status">{t('无法读取本机资源，仍可手动填写。')}</span>}
          </div>}
          <div className="form-grid">
            <label>{t('接口')}<select value={transport} onChange={(event) => setTransport(event.target.value as Transport)}>
              {transports.map((value) => <option key={value}>{value}</option>)}
            </select></label>
            <ConnectionFields requiresDtr={serialMeter} config={connection} resources={resources} savedLanResources={savedLanResources} change={updateConnection} />
          </div>
          {serialSupply && connection.transport === 'RS-232' && <div className="device-editor-help">
            {t('2231A 使用 9600、8 位数据、无校验、1 位停止、无流控和 LF。背面 DB9 是 TTL 接口，请使用匹配的转接器。')}
            <button type="button" className="text-button" onClick={() => updateConnection(supplySerialDefaults(connection))}>
              {t('使用推荐串口设置')}
            </button>
          </div>}
          {serialMeter && connection.transport === 'RS-232' && <div className="device-editor-help">
            {t('请将仪器设为 RS-232 和 SCPI，波特率、数据位和校验位与仪器一致。使用带 DTR/DSR 握手线的交叉串口线，停止位为 2。')}
            <button type="button" className="text-button" onClick={() => updateConnection(meterSerialDefaults(connection))}>
              {t('使用推荐串口设置')}
            </button>
          </div>}
          {(visaBackend || fallingBackToScpi) && <div className="form-grid device-editor-comm-options">
            <VisaBackendField config={connection} resources={resources}
              change={(backend) => setSelectedBackends((current) => ({ ...current, [transport]: backend }))} />
            {canSelectIvi && <div className="span-two device-editor-comm-field">
              <label>{t('仪器驱动')}<select aria-describedby={driverHelpId} value={activeDriver}
                onChange={(event) => {
                  if (driverKey !== profileKey || event.currentTarget.value !== driver) setIviName('');
                  setDriverKey(profileKey);
                  setDriver(event.currentTarget.value as typeof storedDriver);
                }}>
                <option value="scpi">{t('SCPI 直连（默认）')}</option>
                {canSelectAutoIvi && <option value="ivi-auto" disabled={activeDriver !== 'ivi-auto' &&
                  (resources?.ivi.autoDmm6500 === false || resources?.ivi.available === false)}>{t('IVI-C DMM（自动配置）')}</option>}
                {classOptions.map(name => <option key={name} value={name} disabled={classMissing(name) && activeDriver !== name}>
                  IVI-C · {name}{kind === 'generic' && (' · ' + t(iviClassLabels[name]))}{classMissing(name) && (' · ' + t('未检测到'))}
                </option>)}
              </select></label>
              <p id={driverHelpId} className="device-editor-help">{t(activeDriver === 'ivi-auto'
                ? '使用已安装的 Keithley 驱动读取这台表，上位机按当前 USB 地址自动配置。' : iviEnabled
                ? '通过 IVI-C 读写属性、执行仪器操作。请安装对应的类驱动和型号驱动。'
                : 'SCPI 是仪器常用的文本命令。仪器支持 SCPI 时，使用默认的直连方式即可。')}
                {missingClass && <> {t('未检测到对应类驱动，请在「设置 → 驱动管理 → IVI 组件与规范」检查组件与型号驱动。')}</>}
                {canSelectAutoIvi && resources?.ivi.autoDmm6500 === false && <> {t('未检测到 Keithley DMM6500 的型号驱动。')}</>}
              </p>
            </div>}
            {iviEnabled && activeDriver !== 'ivi-auto' && <div className="span-two device-editor-comm-field">
              <SuggestionInput className="span-two" label={t('IVI 逻辑名称')} value={iviName}
                options={names.map((name) => ({
                  id: name, label: [name, resources?.ivi.logicalResources?.[name]].filter(Boolean).join(' · '),
                }))}
                help={t('填写在 NI MAX 等工具里为这台仪器设置的 IVI 别名。它应指向上面填写的仪器地址。')}
                empty={t('未找到匹配的 IVI 逻辑名称，可手动输入。')}
                error={iviError ? t(iviError) : undefined}
                write={setIviName} choose={({ id }) => setIviName(id)} />
              {resourceStatus === 'done' && !names.length && <p className="device-editor-help" role="status">
                {t(!resources?.ivi.configuration ? '未读取到 IVI 配置库，请在设置中检查 IVI 共享组件。'
                  : !resources.ivi.logicalNames.length ? '本机没有可用的 IVI 逻辑名称。请安装型号驱动并在 NI MAX 绑定地址，或选择 SCPI 直连。'
                  : '已有逻辑名称的仪器类或地址不匹配，请在设置中核对 IVI 绑定。')}
              </p>}
            </div>}
            {fallingBackToScpi && <p className="span-two device-editor-help" role="status">
              {t(visaBackend === 'system' && driver !== 'ivi-auto' ? '仪器类别与已保存的 IVI-C 驱动不匹配。请选择匹配的驱动，否则保存后将切换到 SCPI 直连。'
                : driver === 'ivi-auto' ? '自动配置需要 DMM6500 的 USBTMC 地址和系统 VISA。保存当前连接会切换到 SCPI 直连。'
                : 'IVI-C 需要系统 VISA。保存当前连接会切换到 SCPI 直连。')}
            </p>}
          </div>}
        </fieldset>
        <details className="device-editor-advanced" ref={advancedOptions}
          onInvalidCapture={(event) => { event.currentTarget.open = true; }}>
          <summary>{t('高级设置')}</summary>
          <div className="form-grid">
            {channelLimit(kind) > 1 && <>
              <label>{t('面板通道数')}<select value={current.count ?? ''}
                onChange={event => setOverrides({ ...current, count: Number(event.target.value) || undefined })}>
                <option value="">{t('自动')} · {deviceChannelCount({ kind, vendor, model })}</option>
                {Array.from({ length: channelLimit(kind) }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
              </select></label>
              <p className="device-editor-help">{t('用于模拟面板、工作台和工作流。实机读取以驱动确认的能力为准。')}</p>
            </>}
            <label className="span-two">{t('仪器 Web 界面地址')}<input className="mono" value={webUiUrl}
              maxLength={2048} placeholder="https://192.168.1.20" aria-describedby={webUrlHelpId}
              aria-invalid={invalidWebAddress || undefined} onChange={(event) => setWebUiUrl(event.target.value)} /></label>
            <p id={webUrlHelpId} className={'span-two ' + (invalidWebAddress ? 'device-editor-field-error' : 'device-editor-help')}>{t(invalidWebAddress
              ? '请输入有效的 HTTP 或 HTTPS 网页地址。'
              : '可填写仪器的管理网页。LAN 档案留空时使用仪器主机地址和默认 HTTP 端口。')}</p>
          </div>
          {kind !== 'generic' && !iviEnabled && <AdapterEditor key={profileKey} device={{ kind, vendor, model }}
            builtin={builtinAdapter({ kind, vendor, model })} text={current.mapping}
            change={mapping => setOverrides({ ...current, mapping })} />}
          {showIdentityQuery && <details className="device-editor-commands" ref={identityOptions}>
            <summary>{t('识别仪器（高级）')}</summary>
            <div className="form-grid">
              <label className="span-two">{t('身份查询指令')}<input className="mono" maxLength={128} value={identityQuery} aria-describedby={identityHelpId}
                onChange={(event) => setQueryDraft({ profileKey, query: event.target.value })} placeholder={t('留空时仅打开连接')} /></label>
              <p id={identityHelpId} className="span-two device-editor-help">{t('连接时用这条命令读取仪器身份。多数 SCPI 仪器用 *IDN?。留空时仅打开连接，软件无法用这一步核对型号。')}</p>
            </div>
          </details>}
        <fieldset className="device-editor-section">
          <legend>{t('仪器命令与模拟')}</legend>
          {!group && <div className="form-grid">
            <label>{t('命令来源')}<select value={commandMode} aria-describedby={commandSourceHelpId} onChange={(event) => {
              const mode = event.target.value as CommandSet['mode'];
              if (!profileId) setProfileId(mode === 'catalog' ? autoProfile?.id ?? '' : '');
              setBindingKey(profileKey);
              if (mode === 'custom' && simulationOptions.current) simulationOptions.current.open = true;
              setCommandMode(mode);
            }}>
              <option value="auto">{t('按型号自动匹配')}</option><option value="catalog">{t('手动选择命令库')}</option>
              <option value="generic">{t('通用 SCPI')}</option><option value="custom">{t('自定义指令')}</option>
            </select></label>
            {commandMode === 'catalog' && <label>{t('设备定义')}<select value={profileId} required onChange={(event) => setProfileId(event.target.value)}>
              <option value="" disabled>{t('选择命令库定义')}</option>
              {profileId && !selectedProfile && <option value={profileId} disabled>{t('定义已移除或型号不符，已暂停使用')}</option>}
              {compatible
                .map((profile) => <option key={profile.id} value={profile.id}>{modelTitle(profile.name, profile.vendor)} · {t(catalogSources[profile.source])}</option>)}
            </select></label>}
            <p id={commandSourceHelpId} className="span-two device-editor-help">{t(commandMode === 'auto'
              ? '建议保持自动。软件按品牌和型号查找参考命令。实际连哪台仪器，由上面的接口和地址决定。'
              : commandMode === 'catalog' ? '为这台仪器指定一份参考命令。请选型号一致的定义。'
              : commandMode === 'generic' ? '显示常见 SCPI 命令。具体支持哪些命令，可查仪器的编程手册。'
              : '使用下面手动添加的指令和模拟应答。应答只在模拟模式下使用。')}</p>
          </div>}
          {selectedProfile && <p className="device-editor-note" role="status">
            {selectedProfile.name} · {t(catalogSources[selectedProfile.source])} · {t('当前命令集 · {count} 条命令', { count: selectedProfile.commands.length })}
          </p>}
          {commandMode === 'auto' && !selectedProfile && vendor.trim() && model.trim() &&
            <p className="device-editor-note" role="status">{t(modelReference || kind && reviewedFor({ kind, vendor, model }).length
              ? '已找到型号资料。请按仪器手册填写连接方式和地址，再用连接诊断试连。'
              : '暂无型号匹配，使用通用 SCPI。')}
              {modelReference && <> <a href={modelReference.documentation.url} target="_blank" rel="noreferrer">{t('查看型号来源')}</a></>}
            </p>}
          {kind === 'dmm' && !iviEnabled && <details className="device-editor-commands" ref={meterMapping}>
            <summary>{t('万用表面板命令（高级）')}</summary>
            <p id={meterMappingHelpId} className="device-editor-help">
              {t('用 JSON 指定软件面板如何切换档位和读取测量值。有内置适配的型号可以留空。')}
            </p>
            <textarea aria-label={t('万用表测量映射（JSON）')} aria-describedby={meterMappingHelpId} className="mono" rows={9} maxLength={16000}
              value={panelConfig} onChange={(event) => setOverrides({ ...current, panel: event.target.value })} />
          </details>}
          <details className="device-editor-commands" ref={simulationOptions}>
            <summary>{t('模拟应答')}{commands.length > 0 && <span className="mono"> · {commands.length}</span>}</summary>
            <p className="device-editor-help">{t('用于无实机时试用软件，可指定模拟仪器收到命令后返回的内容。')}</p>
            <div className="form-grid">
              <label className="span-two">{t('模拟身份应答')}<input className="mono" value={identity}
                onChange={(event) => setIdentity(event.target.value)} placeholder={t('留空时按品牌和型号生成')} /></label>
            </div>
            <button type="button" className="text-button" onClick={() => setCommands([...commands, { command: '', response: '' }])}>
              <Plus size={14} />{t('添加指令')}
            </button>
            {commands.map((item, index) => (
              <div className="command-row" key={index}>
                <input aria-label={t('指令') + ' ' + (index + 1)} className="mono" placeholder="READ?" value={item.command}
                  onChange={(event) => setCommands(commands.map((value, i) => i === index ? { ...value, command: event.target.value } : value))} />
                <input aria-label={t('模拟应答') + ' ' + (index + 1)} className="mono" placeholder={t('模拟应答')} value={item.response}
                  onChange={(event) => setCommands(commands.map((value, i) => i === index ? { ...value, response: event.target.value } : value))} />
                <button type="button" className="icon-button" aria-label={t('删除指令') + ' ' + (index + 1)}
                  onClick={() => setCommands(commands.filter((_, i) => i !== index))}><Trash2 size={15} /></button>
              </div>
            ))}
          </details>
        </fieldset>
        <fieldset className="device-editor-section">
          <legend>{t('仪器标识')}</legend>
          <div className="device-photo-editor">
            <BrandLogo vendor={vendor} photo={photo} />
            <label className="button file-button" aria-disabled={loadingPhoto}><Upload size={14} />{t('上传实物图')}
              <input type="file" accept="image/png,image/jpeg,image/webp" aria-label={t('上传实物图')} disabled={loadingPhoto}
                onChange={async (event) => {
                  const input = event.currentTarget;
                  const file = input.files?.[0];
                  input.value = '';
                  if (!file) return;
                  setLoadingPhoto(true);
                  setPhotoError(false);
                  try { setPhoto(await readDevicePhoto(file)); }
                  catch { setPhotoError(true); }
                  finally { setLoadingPhoto(false); }
                }} />
            </label>
            {photo && <button type="button" className="button" disabled={loadingPhoto} onClick={() => {
              setPhoto(undefined);
              setPhotoError(false);
            }}>{t('恢复品牌标识')}</button>}
          </div>
          {photoError && <p className="form-error" role="alert">{t('无法读取实物图，请选择 12 MB 以内的 PNG、JPEG 或 WebP。')}</p>}
        </fieldset>
        </details>
      </>}
      {error && <p className="form-error" role="alert">{t(error)}</p>}
      <div className="modal-actions">
        {!isNew && remove && <button type="button" className="button device-editor-delete" aria-haspopup="dialog" onClick={remove}>
          <Trash2 size={14} />{t('删除仪器')}
        </button>}
        <button type="button" className="button" onClick={close}>{t('取消')}</button>
        <button type="submit" className="button primary" disabled={!kind || loadingPhoto}>{t('保存档案')}</button>
      </div>
    </form>
  </Dialog>;
}
