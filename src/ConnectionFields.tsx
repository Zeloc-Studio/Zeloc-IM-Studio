import { useId } from 'react';
import { connectionVisaBackend, instrumentTarget, usbTmcResourceExample, validSerialPort } from './connection';
import { useLanguage } from './i18n';
import { visaBackends } from './model';
import type { ConnectionConfig, VisaBackend } from './model';
import { lanResourceDraft, usbBackendStatus, usbBackendsFor, usbChoices, usbResourceOptions, validLanHost, validUsbResource } from './instrumentResources';
import type { InstrumentResources } from './instrumentResources';
import { SuggestionInput } from './SuggestionInput';

type Translator = ReturnType<typeof useLanguage>['t'];

export function backendName(t: Translator, backend: VisaBackend) {
  return backend === 'system' ? t('系统 VISA') : backend === 'pyvisa-ivi' ? t('PyVISA（系统库）') : 'PyVISA-py';
}

function UsbDiscoveryHint({ resources }: { resources: InstrumentResources }) {
  const { t } = useLanguage();
  const { visa, usb } = resources;
  // 按接口分组。另一台仪器有地址，或本机已装 VISA，都不能推断这个接口已有驱动。
  const missing = usb.filter(item => item.problem === 28 && item.usbProtocol);
  const problems = usb.filter(item => item.problem && (item.problem !== 28 || !item.usbProtocol));
  const unmatched = usb.filter(item => !item.problem && !item.resource && !item.uncertain);
  const uncertain = usb.filter(item => !item.problem && !item.resource && item.uncertain);
  const devices = (items: typeof usb) => items.map(item => [item.name, item.hardware,
    item.usbProtocol !== item.name && item.usbProtocol,
    item.driverService && t('驱动服务 {service}', { service: item.driverService }),
    item.problem && t('设备管理器代码 {code}', { code: item.problem })].filter(Boolean).join(' · ')).join(' / ');
  const rejected = visaBackends.filter(key => visa[key]?.usbAddressRejected);
  const failed = visaBackends.filter(key => visa[key]?.usbEnumerationFailed);
  const names = (keys: VisaBackend[]) => keys.map(key => backendName(t, key)).join(' / ');
  const hasLive = usb.some(item => !!item.resource);
  if (hasLive && !unmatched.length && !uncertain.length && !missing.length && !problems.length &&
      !rejected.length && !failed.length) return null;
  return <div className="span-two device-editor-help" role="status">
    {!!missing.length && <>
      <strong>{t(visa.system.available
        ? '系统 VISA 可用，但以下 USBTMC 接口仍未安装驱动。'
        : '以下 USBTMC 接口尚未安装驱动，系统 VISA 当前也不可用。')}</strong>
      <div>{devices(missing)}</div>
      <div>{t('请在「设置 → 驱动管理 → 仪器驱动 → USBTMC 驱动」查看安装指引，重新插拔仪器后刷新资源。')}</div>
    </>}
    {!!problems.length && <div>{t('以下接口报告了设备管理器错误，请先核对对应代码。')} {devices(problems)}</div>}
    {!!unmatched.length && <div>{t('Windows 已识别 USBTMC，本次未匹配到在线 VISA 地址。')} {devices(unmatched)}</div>}
    {!!uncertain.length && <div>{t('以下 USB 设备无法逐台对应，请按仪器序列号核对上方地址。')} {devices(uncertain)}</div>}
    {!!rejected.length && <div>{t('部分 USB 地址格式或序列号无效，已忽略。')} {names(rejected)}</div>}
    {!!failed.length && <div>{t('USB 枚举未完成，请重新插拔后刷新。')} {names(failed)}</div>}
    {(!usb.length || !!unmatched.length) && <div>{t(!visa.system.available
      ? '系统 VISA 不可用。可安装或修复 64 位 VISA 并启用 USB 支持，或确认 PyVISA-py 可访问设备。'
      : !usb.length
        ? '暂未枚举到 USBTMC 仪器。请检查数据线和仪器 USB 模式，再刷新电脑上的仪器资源。'
        : unmatched.every(item => item.driverService)
          ? 'Windows 已分配驱动服务。请先检查仪器的 USB 模式和 VISA 工具中的地址，不要直接更换现有驱动。'
          : '请在 NI MAX 等工具中核对 USBTMC 驱动和资源地址，仪器就绪后刷新。')}</div>}
  </div>;
}

export function VisaBackendField({ config, resources, change }: {
  config: ConnectionConfig; resources?: InstrumentResources; change: (backend: VisaBackend) => void;
}) {
  const { t } = useLanguage();
  const helpId = useId();
  const backend = connectionVisaBackend(config);
  if (!backend || config.transport === 'RS-232') return null;
  const usb = config.transport === 'USB' ? config.resource : undefined;
  const detected = resources && usb ? usbBackendsFor(usb, resources) : [];
  const help = detected.length && !detected.includes(backend)
    ? t('当前后端未枚举到该地址。检测到此设备的后端有 {providers}，请切换后保存。', {
      providers: detected.map(key => backendName(t, key)).join(' / '),
    })
    : backend === 'pyvisa-ivi' ? t('通过 PyVISA 调用 Windows 系统 VISA 库，沿用现有 USBTMC 驱动。')
    : usb && backend === 'pyvisa-py' && usbBackendStatus(usb, resources?.visa[backend]) === 'missing'
      ? t('PyVISA-py 未检测到该设备。请核对 USB 地址、连接线和驱动后刷新。')
    : backend === 'system' ? t('VISA 负责按地址连接仪器并收发数据。系统 VISA 使用电脑上已安装的库，例如 NI-VISA。')
    : config.transport === 'LAN' ? t('PyVISA-py 可直连已开启 VXI-11 或 HiSLIP 的网络仪器，请选择与仪器一致的协议。')
    : t('PyVISA-py 通过 libusb 访问 USBTMC，需要驱动允许读取序列号和收发数据。');
  return <div className="span-two device-editor-comm-field">
    <label>{t('VISA 后端')}<select aria-describedby={helpId} value={backend}
      onChange={(event) => change(event.target.value as VisaBackend)}>
      {visaBackends.map((key) => {
        if (config.transport === 'GPIB' && key !== 'system') return null;
        if (key === 'pyvisa-ivi' && usb === undefined) return null;
        const result = resources?.visa[key];
        const label = backendName(t, key);
        const status = usb === undefined ? undefined : usbBackendStatus(usb, result);
        return <option key={key} value={key} disabled={result?.available === false && key !== backend}>
          {label}{result && (' · ' + t(status === 'detected' ? '已检测到此设备' : status === 'missing' ? '未检测到此设备'
            : status === 'failed' ? 'USB 检测失败' : result.available ? '可用' : '未检测到'))}
        </option>;
      })}
    </select></label>
    <p id={helpId} className="device-editor-help">
      {help}
      {!!resources?.visa.system.implementations?.length && <><br />{t(resources.visa.system.available
        ? '检测到的系统 VISA' : '检测到 VISA 安装项，但当前无法打开系统 VISA。')} · {resources.visa.system.implementations.join('、')}</>}
    </p>
  </div>;
}

function NumberField({ label, value, change, min, max, error, optional = false }: {
  label: string; value?: number; change: (value: number) => void; min: number; max?: number; error?: string; optional?: boolean;
}) {
  const errorId = useId();
  return <label>{label}<input className="mono" type="number" value={value === undefined || Number.isNaN(value) ? '' : value}
    aria-invalid={Boolean(error) || undefined} aria-describedby={error ? errorId : undefined}
    min={min} max={max} required={!optional} onChange={(event) => change(event.currentTarget.valueAsNumber)} />
    {error && <span id={errorId} className="device-editor-field-error">{error}</span>}</label>;
}

export function ConnectionFields({ config, resources, savedLanResources, change, requiresDtr, fixedPort }: {
  fixedPort?: boolean;
  requiresDtr?: boolean;
  config: ConnectionConfig; resources?: InstrumentResources; savedLanResources: { name: string; resource: string }[];
  change: (config: ConnectionConfig) => void;
}) {
  const { t } = useLanguage();
  const protocolHelpId = useId();
  const backend = connectionVisaBackend(config);
  const visaResources = backend ? resources?.visa[backend]?.resources ?? [] :
    [...new Set(Object.values(resources?.visa ?? {}).flatMap(({ resources }) => resources))];
  const manualAddress = t('没有匹配的设备时，可手动输入地址。');
  if (config.transport === 'LAN') {
    const knownResources = new Map(savedLanResources.map(({ name, resource }) => [resource, name] as const));
    const addresses = new Set([...resources?.lanResources ?? [], ...Object.values(resources?.visa ?? {}).flatMap(({ resources }) => resources),
      ...knownResources.keys()]);
    const candidates = Array.from(addresses).flatMap((resource) => {
      const draft = lanResourceDraft(resource);
      const name = knownResources.get(resource);
      return draft && instrumentTarget(draft, true)
        ? [{ id: resource, label: name ? name + ' · ' + resource : resource, draft }] : [];
    });
    const ports = [...new Set(candidates.filter(({ draft }) => draft.host.toLowerCase() === config.host.trim().toLowerCase())
      .filter(({ draft }) => draft.protocol === 'tcp').map(({ draft }) => draft.port))];
    return <>
    <label>{t('协议')}<select aria-describedby={protocolHelpId} value={config.protocol} onChange={(event) => change({
      ...config, protocol: event.target.value as typeof config.protocol, instrument: '',
    })}>
      <option value="tcp">TCP Socket</option><option value="vxi11">VXI-11</option><option value="hislip">HiSLIP</option>
    </select></label>
    <SuggestionInput label={t('IP 地址或主机名')} value={config.host} placeholder="192.168.1.10" options={candidates}
      empty={manualAddress} help={t('在仪器的网络设置中查看 IP 地址，也可从列表选择已发现的资源。')}
      error={config.host.trim() && !validLanHost(config.host) ? t('请输入有效的 IP 地址或主机名，例如 192.168.1.10。请去掉网址前缀和端口。') : undefined}
      write={(host) => change({ ...config, host })}
      choose={(option) => {
        const match = candidates.find(({ id }) => id === option.id);
        if (match) change({ ...config, ...match.draft, visaBackend: config.visaBackend });
      }} />
    {!!resources?.lan.length && <p className="span-two device-editor-help">
      {t('本机网卡地址（用于核对网段）')} · {resources.lan.map(({ name, address }) => name + ' ' + address).join('、')}
    </p>}
    <p id={protocolHelpId} className="span-two device-editor-help">{t(config.protocol === 'tcp'
      ? 'TCP Socket 直接连接仪器的 IP 地址和端口。端口号请看仪器的网络设置或手册。'
      : config.protocol === 'hislip' ? 'HiSLIP 是部分仪器支持的网络协议。仪器子地址通常是 hislip0，可留空使用默认值。'
      : 'VXI-11 是常见的网络仪器协议。仪器子地址通常是 inst0，可留空使用默认值。')}</p>
    {config.protocol === 'tcp'
      ? <><NumberField label={t('端口')} value={config.port} min={1} max={65535} change={(port) => change({ ...config, port })}
        error={!Number.isNaN(config.port) && (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535)
          ? t('端口号应为 1 到 65535 之间的整数。') : undefined} />
        {ports.length > 0 && <label>{t('已发现的端口')}<select value="" onChange={(event) => change({ ...config, port: Number(event.target.value) })}>
          <option value="" disabled>{t('选择端口')}</option>
          {ports.map((port) => <option key={port} value={port}>{port}</option>)}
        </select></label>}</>
      : <>
        <label>{t('仪器子地址')}<input className="mono" value={config.instrument} placeholder={config.protocol === 'hislip' ? 'hislip0' : 'inst0'}
          onChange={(event) => change({ ...config, instrument: event.target.value })} /></label>
        <NumberField label={t('VISA 接口编号')} value={config.visaBoard ?? 0} min={0} max={0xffff_ffff}
          change={(visaBoard) => change({ ...config, visaBoard: Number.isNaN(visaBoard) ? undefined : visaBoard })} />
      </>}
    </>;
  }
  if (config.transport === 'RS-232') return <>
    {!fixedPort && <SuggestionInput label={t('串口')} value={config.port} placeholder="COM5"
      options={(resources?.serial ?? []).map(({ port, name }) => ({ id: port, label: name && name !== port ? port + ' · ' + name : port }))}
      empty={t('当前没有匹配的串口，可手动输入 COM 号。')} help={t('也可以在 Windows 设备管理器的「端口（COM 和 LPT）」中查看。')}
      error={config.port.trim() && !validSerialPort(config.port) ? t('请输入 Windows 分配的串口号，例如 COM5。') : undefined}
      write={(port) => change({ ...config, port })} choose={({ id }) => change({ ...config, port: id })} />}
    <NumberField label={t('波特率')} value={config.baudRate} min={1} change={(baudRate) => change({ ...config, baudRate })} />
    <label>{t('数据位')}<select value={config.dataBits} onChange={(event) => change({ ...config, dataBits: Number(event.target.value) })}>
      {[5, 6, 7, 8].map((number) => <option key={number}>{number}</option>)}
    </select></label>
    <label>{t('校验位')}<select value={config.parity} onChange={(event) => change({ ...config, parity: event.target.value as typeof config.parity })}>
      <option value="none">{t('无')}</option><option value="even">{t('偶校验')}</option><option value="odd">{t('奇校验')}</option>
      <option value="mark">Mark</option><option value="space">Space</option>
    </select></label>
    <label>{t('停止位')}<select value={config.stopBits} onChange={(event) => change({ ...config, stopBits: Number(event.target.value) })}>
      {[1, 1.5, 2].map((number) => <option key={number}>{number}</option>)}
    </select></label>
    <label>{t('流控')}<select value={config.flowControl} onChange={(event) => change({ ...config, flowControl: event.target.value as typeof config.flowControl })}>
      {!requiresDtr && <option value="none">{t('无')}</option>}<option value="rts-cts">RTS/CTS</option><option value="xon-xoff">XON/XOFF</option>
      <option value="dtr-high">{t('DTR 保持高电平')}</option><option value="dtr-dsr">DTR/DSR</option>
    </select></label>
    <label>{t('命令终止符')}<select value={config.terminator} onChange={(event) => change({ ...config, terminator: event.target.value as typeof config.terminator })}>
      <option value="lf">LF</option><option value="cr">CR</option><option value="crlf">CRLF</option><option value="none">{t('无')}</option>
    </select></label>
    <p className="span-two device-editor-help">{t('串口选 Windows 分配的 COM 号。波特率等参数要和仪器一致。终止符是每条命令末尾的换行约定，以仪器手册为准。')}</p>
  </>;
  if (config.transport === 'USB') return <>
    <label>{t('协议')}<select aria-describedby={protocolHelpId} value={config.protocol} onChange={(event) => change({ ...config, protocol: event.target.value as typeof config.protocol })}>
      <option value="usbtmc">USBTMC</option><option value="raw">{t('USB RAW（实机暂未支持）')}</option>
    </select></label>
    <SuggestionInput className="span-two" label={t('USB 资源地址')} value={config.resource}
      options={backend && resources ? usbChoices(resources, backend).map(({ providers, ...option }) => ({
        ...option, summary: providers.length ? providers.map(key => backendName(t, key)).join(' / ')
          : t('IVI 登记地址 · 本次未检测到'),
      })) : usbResourceOptions(config.protocol, visaResources, resources?.usb ?? [])}
      empty={manualAddress}
      placeholder={config.protocol === 'raw' ? usbTmcResourceExample.replace('INSTR', 'RAW') : usbTmcResourceExample}
      error={config.resource.trim() && !validUsbResource(config.resource, config.protocol)
        ? t('USB 资源地址格式不正确，请选择已发现的资源或复制完整地址。') : undefined}
      write={(resource) => change({ ...config, resource })} choose={({ id }) => change({ ...config, resource: id })} />
    {resources && config.protocol === 'usbtmc' && <UsbDiscoveryHint resources={resources} />}
    <p id={protocolHelpId} className="span-two device-editor-help">{t(config.protocol === 'usbtmc'
      ? 'USBTMC 是台式仪器常用的 USB 通讯协议。可从 NI MAX 等 VISA 工具复制以 USB 开头、以 ::INSTR 结尾的资源地址。'
      : 'USB RAW 用于厂商自定义的 USB 通讯，本版本仅保存地址。')}</p>
  </>;
  const gpibCandidates = visaResources.flatMap((resource) => {
    const match = /^GPIB(\d*)::(\d+)(?:::(\d+))?::INSTR$/i.exec(resource);
    return match && Number(match[2]) <= 30 && Number(match[3] ?? 0) <= 30 ? [{ resource, match }] : [];
  });
  return <>
    {!!gpibCandidates.length && <label className="span-two">{t('已发现的 GPIB 地址')}<select value="" onChange={(event) => {
      const candidate = gpibCandidates.find(({ resource }) => resource === event.target.value);
      if (candidate) {
        const [, board, primary, secondary] = candidate.match;
        change({ ...config, board: Number(board), primary: Number(primary), secondary: secondary === undefined ? undefined : Number(secondary) });
      }
    }}>
      <option value="" disabled>{t('选择 GPIB 地址')}</option>
      {gpibCandidates.map(({ resource }) => <option key={resource} value={resource}>{resource}</option>)}
    </select></label>}
    <NumberField label={t('GPIB 控制器编号')} value={config.board} min={0} max={0xffff_ffff}
      change={(board) => change({ ...config, board })} />
    <NumberField label={t('GPIB 主地址')} value={config.primary} min={0} max={30} change={(primary) => change({ ...config, primary })} />
    <NumberField label={t('GPIB 次地址')} value={config.secondary} min={0} max={30} optional
      change={(secondary) => change({ ...config, secondary: Number.isNaN(secondary) ? undefined : secondary })} />
    <p className="span-two device-editor-help">{t('控制器编号对应电脑的 GPIB 适配器。主地址在仪器上查看，次地址仅在仪器明确要求时填写。')}</p>
  </>;
}
