import { diagnoseConnection } from './instrumentDiagnosis';
import { is34401Profile, isKeithleySupplyProfile, needsSerialRemote } from './instrumentProfiles';
import type { InstrumentConnectionView } from './useInstrumentSessions';
import { useRef, useState } from 'react';
import { Network } from 'lucide-react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { connectionDraft, connectionVisaBackend, instrumentTarget, supportsIviProfile, usbTmcResourceExample } from './connection';
import { Dialog } from './Dialog';
import { finishBeforeExit } from './DesktopLifecycle';
import { message, useLanguage } from './i18n';
import type { MessageKey, UiMessage } from './i18n';
import type { Device, EventContext, EventLevel } from './model';
import { autoIviDmm6500 } from './model';

export const statuses = {
  success: '收到身份应答', invalidTarget: '连接地址无效', connectFailed: '无法建立 TCP 连接',
  visaUnavailable: '所选 VISA 后端不可用', visaConnectFailed: '无法打开 VISA 仪器资源',
  pyUsbSerialUnreadable: 'PyVISA-py 无法读取 USB 序列号',
  pyUsbNotFound: 'PyVISA-py 未找到此 USB 仪器',
  iviUnavailable: '本机 IVI-C 类驱动不可用', iviConnectFailed: '无法建立 IVI 驱动会话',
  usbConnectFailed: '无法打开 USB 仪器',
  serialConnectFailed: '无法打开串口', serialBusy: '串口被占用或访问被拒绝',
  serialMissing: '未找到串口', serialInUse: '上位机正在使用此串口',
  sendFailed: '发送身份查询失败', readFailed: '读取身份应答失败', timeout: '连接或应答超时',
  disconnected: '对端已断开连接', incomplete: '应答不完整', invalidReply: '身份应答格式无效',
  unavailable: '无法启动连接诊断',
} satisfies Record<string, MessageKey>;
export const resultHints: Partial<Record<keyof typeof statuses, MessageKey>> = {
  success: '测试结束后会关闭测试连接。需要采集或控制时，请在设备面板点击「连接仪器」。',
  visaUnavailable: '请检查所选通信库是否已安装。使用系统 VISA 时，需要先安装本机的 VISA 运行库。',
  pyUsbSerialUnreadable: '已发现同型号 USBTMC 设备，但当前驱动无法读取 USB 序列号以匹配目标，尚未查询固件。可在「编辑仪器档案」中选择可用的「系统 VISA」或「PyVISA（系统库）」并保存。',
  pyUsbNotFound: '尚未发送查询。请核对 USB 地址和连接线。PyVISA-py 需要兼容 libusb 的驱动，系统 VISA 能连接时可直接使用它，无需更换驱动。',
  iviUnavailable: '请检查 IVI 公共组件、仪器类驱动和型号驱动是否已安装。',
  iviConnectFailed: '请在「设置 → 驱动管理 → IVI 组件与规范」核对类驱动、逻辑名称和实际资源地址是否匹配。',
  serialBusy: '请先退出占用串口的其他上位机窗口或串口工具，再重试。若仍失败，请检查访问权限。',
  serialMissing: '请检查转接器是否已插入，刷新仪器资源后重新选择 COM 口。',
  serialInUse: '请先断开使用此串口的仪器，再运行连接诊断。',
  timeout: '请核对仪器是否开机、连接地址是否正确，以及仪器是否支持档案里的身份查询。',
};
export type ProbeResult = { status: keyof typeof statuses; elapsedMs: number; sent: boolean; response: string; detail?: string };
type Attempt = ProbeResult & { target: string; command: string; at: number; systemTest: boolean; address: string };

const wireTerminators = { lf: '\\n', cr: '\\r', crlf: '\\r\\n' } as const;

export function ConnectionDiagnostics({ device, editDevice, log, connection: current }: {
  connection?: InstrumentConnectionView;
  device: Device; editDevice: () => void; log?: (entry: UiMessage, level: EventLevel, context: EventContext) => void;
}) {
  const { t, language } = useLanguage();
  const desktop = isTauri();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [attempts, setAttempts] = useState<Attempt[]>([]);
  const connection = connectionDraft(device.transport, device);
  const windowsDesktop = desktop && navigator.userAgent.includes('Windows');
  const backend = connectionVisaBackend(connection);
  const usbTmc = connection.transport === 'USB' && connection.protocol === 'usbtmc';
  const invalidIvi = (device.iviLogicalName !== undefined || device.iviClass !== undefined) && (!windowsDesktop || !supportsIviProfile(device, connection));
  const liveTarget = desktop && !invalidIvi ? instrumentTarget(connection, windowsDesktop) : undefined;
  const endpoint = liveTarget?.endpoint;
  const address = liveTarget?.address ?? '';
  const connectionStatus = current?.status;
  const issue = open && current && current.status !== 'offline' && diagnoseConnection(current);
  const serialInUse = endpoint?.mode === 'serial' && connectionStatus !== undefined &&
    connectionStatus !== 'offline' && connectionStatus !== 'error';
  const liveLabel = device.iviLogicalName === autoIviDmm6500 ? t('IVI-C DMM（自动配置）')
    : device.iviLogicalName ? (device.iviClass ?? 'IviDmm') + ' · ' + device.iviLogicalName : endpoint?.mode === 'serial' ? t('串口实机')
    : backend === 'system' ? t('系统 VISA') : backend === 'pyvisa-ivi' ? t('PyVISA（系统库）') : backend === 'pyvisa-py' ? 'PyVISA-py' : '';
  const targetLabel = [t('实机连接'), liveLabel, address].filter(Boolean).join(' · ');
  const iviLogicalName = device.iviLogicalName;
  const query = device.identityQuery === undefined ? '*IDN?' : device.identityQuery;
  const canCompare = windowsDesktop && usbTmc && backend === 'pyvisa-py' && !iviLogicalName;
  const latest = attempts[0];
  const canTestSystem = canCompare && latest?.address === address &&
    (latest.status === 'pyUsbNotFound' || latest.status === 'pyUsbSerialUnreadable');

  function unavailableHint() {
    if (!desktop) return t('请打开桌面版测试真实仪器。');
    if (invalidIvi) return t('请检查仪器档案中的 IVI 驱动与连接配置。');
    if (connection.transport === 'USB' && connection.protocol === 'raw') return t('USB RAW（实机暂未支持）');
    if (!windowsDesktop && (connection.transport === 'RS-232' || usbTmc && backend !== 'pyvisa-py')) {
      return t('所选连接方式需要 Windows 桌面版。');
    }
    if (usbTmc && (windowsDesktop || backend === 'pyvisa-py')) {
      return t('请在仪器档案中填写完整的 USBTMC VISA 资源地址，例如 {resource}。', { resource: usbTmcResourceExample });
    }
    if (windowsDesktop && connection.transport === 'RS-232') {
      return t('请填写有效的 COM 端口和串口参数，并选择 LF、CR 或 CRLF 终止符。');
    }
    return t(backend ? '请检查仪器档案中的 VISA 资源参数。' : '请检查仪器档案中的接口与地址，再测试连接。');
  }

  async function run(systemTest = false) {
    if (inFlight.current || serialInUse || !endpoint || (systemTest && !canTestSystem)) return;
    // 仅在用户点击后用同一地址做单次对照，不重发失败的命令，也不改写档案。
    const target = systemTest ? { mode: 'usb', resource: address } : endpoint;
    const label = systemTest ? [t('实机连接'), t('系统 VISA'), address].join(' · ') : targetLabel;
    const at = Date.now();
    const serialRemote = query !== null && endpoint.mode === 'serial' && needsSerialRemote(device);
    const ending = wireTerminators[endpoint.mode === 'serial' ? endpoint.terminator : 'lf'];
    const command = iviLogicalName ? (device.iviClass ?? 'IviDmm') + '_InitWithOptions'
      : query === null ? '' : (serialRemote ? 'SYST:REM' + ending : '') + query + ending;
    inFlight.current = true;
    setBusy(true);
    let result: ProbeResult;
    try {
      result = await finishBeforeExit(invoke<ProbeResult>('probe_instrument', {
        target, serialRemote, iviLogicalName, iviClass: device.iviClass, identity: iviLogicalName ? undefined : { query },
      }));
    } catch (error) {
      result = { status: 'unavailable', sent: false, response: '', elapsedMs: Date.now() - at, detail: String(error) };
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
    setAttempts((current) => [{ ...result, target: label, command, at, systemTest, address }, ...current].slice(0, 8));
    log?.(message(resultLabel(result)), result.status === 'success' ? 'ok' : 'error', {
      mode: 'physical', operation: 'diagnostics', elapsedMs: result.elapsedMs,
      reason: result.status === 'success' ? undefined : result.status === 'timeout' ? 'timeout'
        : result.status === 'disconnected' ? 'disconnected' : result.status === 'invalidTarget' ? 'invalid-config'
          : result.status === 'visaUnavailable' || result.status === 'iviUnavailable' || result.status === 'pyUsbSerialUnreadable' ? 'driver' : 'failed',
    });
  }

  return <>
    <button type="button" className="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <Network size={14} />{t('连接诊断')}
    </button>
    {open && <Dialog title={t('连接诊断') + ' · ' + device.model} className="connection-diagnostics" close={() => setOpen(false)}>
      {endpoint ? <>
        <p className="muted instrument-default-hint diagnostic-target">{targetLabel}</p>
        {issue && <p role="status">{t('当前连接建议')} · {t(issue.advice)}</p>}
        {endpoint.mode === 'serial' && isKeithleySupplyProfile(device) &&
          <p className="muted instrument-default-hint">{t('2231A 使用 9600、8 位数据、无校验、1 位停止、无流控和 LF。背面 DB9 是 TTL 接口，请使用匹配的转接器。')}</p>}
        {endpoint.mode === 'serial' && is34401Profile(device) &&
          <p className="muted instrument-default-hint">{t('请将仪器设为 RS-232 和 SCPI，波特率、数据位和校验位与仪器一致。使用带 DTR/DSR 握手线的交叉串口线，停止位为 2。')}</p>}
        {endpoint.mode === 'serial' && (latest?.status === 'timeout' || latest?.status === 'incomplete') &&
          <p role="status">{t('未收到完整应答。请检查串口握手线、波特率与校验位，确认读数完成后再试。')}</p>}
        {serialInUse ? <p role="status">{t('请先断开使用此串口的仪器，再运行连接诊断。')}</p>
          : <p className="muted instrument-default-hint">{iviLogicalName ? t('通过 IVI 驱动查询身份，完成后关闭测试连接。')
          : query === null ? t('仅打开并关闭测试连接。') : t('使用 {query} 查询仪器身份，完成后关闭测试连接。', { query })}</p>}
        <div className="tool-fields">
          <button type="button" className="button primary" disabled={busy || serialInUse} onClick={() => void run()}>
            {t(busy ? '正在测试连接…' : '测试连接')}
          </button>
          {canTestSystem && <button type="button" className="button" disabled={busy} onClick={() => void run(true)}>
            {t('用系统 VISA 测试')}
          </button>}
          {latest?.address === address && ((canCompare && (canTestSystem || latest.systemTest)) ||
            (endpoint.mode === 'serial' && !serialInUse && latest.status !== 'success')) &&
            <button type="button" className="button" disabled={busy} onClick={() => { setOpen(false); editDevice(); }}>
              {t('编辑仪器档案')}
            </button>}
        </div>
      </> : <>
        <p className="muted instrument-default-hint">{unavailableHint()}</p>
        {desktop && <div className="tool-fields">
          <button type="button" className="button primary" onClick={() => { setOpen(false); editDevice(); }}>
            {t('编辑仪器档案')}
          </button>
        </div>}
      </>}
      <div className="connection-attempts" aria-live="polite">
        {attempts.map((result, index) => {
          const hint = result.systemTest && result.status === 'success'
            ? '系统 VISA 测试成功，档案尚未更改。点击「编辑仪器档案」，将「VISA 后端」设为「系统 VISA」，保存后再连接仪器。'
            : resultHints[result.status];
          return <details className="panel" key={result.at} open={index === 0 || undefined}>
            <summary>
              <span className={result.status === 'success' ? 'probe-ok' : 'probe-error'}>{t(result.status === 'success' && !result.sent
                ? '连接已打开' : statuses[result.status])}</span>
              <span>{result.target}</span><span className="mono">{result.elapsedMs} ms · {new Date(result.at).toLocaleTimeString(language)}</span>
            </summary>
            <dl>
              <dt>{t('发送')}</dt><dd className="mono">{result.sent ? result.command : '—'}</dd>
              <dt>{t('应答')}</dt><dd className="mono">{result.response || '—'}</dd>
              {result.detail && <><dt>{t('详情')}</dt><dd>{result.detail}</dd></>}
            </dl>
            {hint && <p className="muted instrument-default-hint">{t(hint)}</p>}
          </details>;
        })}
      </div>
    </Dialog>}
  </>;
}

function resultLabel({ status, sent }: ProbeResult) {
  return status === 'success' && !sent ? '连接已打开' : statuses[status];
}
