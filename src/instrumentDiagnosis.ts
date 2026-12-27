import type { InstrumentConnectionView } from './useInstrumentSessions';
import type { MessageKey } from './i18n';

// 只根据已有会话和错误判断，不为诊断打开设备或重复上次查询。
const advice = {
  in_use: '先释放占用该地址的档案或程序，再连接当前设备。',
  busy: '设备正由工作流使用，请等任务结束后再读取。',
  lost: '连接已中断。重新连接后先核对仪器当前状态，勿直接重复写入。',
  incomplete: '上次查询未完成。检查串口握手与终止符，核对应答后再继续。',
  timeout: '上次操作超时。核对地址、通信参数和仪器当前状态，勿直接重复写入。',
  missing_port: '未找到串口。请重新连接转接器并刷新仪器资源。',
  pyusb: '请检查 USB 驱动是否与所选后端兼容，系统 VISA 可用时可切换到该后端。',
  driver: '请检查所选通信库是否已安装。使用系统 VISA 时，需要先安装本机的 VISA 运行库。',
  ivi_driver: '请在「设置 → 驱动管理 → IVI 组件与规范」核对类驱动、逻辑名称和实际资源地址是否匹配。',
  address: '请核对档案中的通信接口、协议和地址，再测试连接。',
  identity: '核对仪器身份应答、档案品牌和完整型号。仅系列匹配不能验证扩展字段。',
  offline: '请先连接设备。连接诊断完成后会关闭测试连接。',
  waiting: '请等当前连接操作结束后再读取。',
  error: '查看连接诊断中的应答和错误详情，核对仪器设置与通信参数。',
} satisfies Record<string, MessageKey>;

function issue(view?: InstrumentConnectionView): keyof typeof advice | undefined {
  if (!view || view.status === 'offline') return 'offline';
  if (view.status === 'inUse') return 'in_use';
  if (view.workflowBusy) return 'busy';
  if (view.status === 'connected') {
    if (!view.iviDriver && (view.meterIdentityMismatch || view.mappingMismatch || view.generatorProfile?.mismatch ||
        view.mapping?.match === 'series' || !view.identity?.trim())) return 'identity';
    return;
  }
  if (view.status === 'connecting' || view.status === 'disconnecting') return 'waiting';
  const error = view.error ?? '';
  if (/SERIAL_BUSY|串口被占用|port.*(?:busy|in use)|access (?:is )?denied/i.test(error)) return 'in_use';
  if (/SERIAL_MISSING|未找到串口|serial port.*(?:not found|missing)/i.test(error)) return 'missing_port';
  if (/(-410\b|query interrupted|serial query did not complete|串口应答未完成|incomplete.*serial)/i.test(error)) return 'incomplete';
  if (/PyVISA-py.*(?:USB|No device)|USB.*(?:libusb|PyVISA-py)/i.test(error)) return 'pyusb';
  if (/timed out|timeout|VI_ERROR_TMO|超时/i.test(error)) return 'timeout';
  if (/invalid (?:address|resource|configuration|port|target)|unsupported (?:transport|protocol)/i.test(error)) return 'address';
  if (/identity.*(?:match|changed)|身份.*不符/i.test(error)) return 'identity';
  if (/session_lost|disconnected|connection (?:lost|reset)|broken pipe|连接中断/i.test(error)) return 'lost';
  if (view.iviDriver || /\bIVI[- ]?C?\b/i.test(error)) return 'ivi_driver';
  if (/(?:backend|driver|visa|library|dll).*(?:missing|not found|unavailable|could not|unable|not installed)|驱动或后端不可用/i.test(error)) return 'driver';
  return view.status === 'reconnecting' ? 'waiting' : 'error';
}

export function diagnoseConnection(view?: InstrumentConnectionView) {
  const code = issue(view);
  return code && { code, advice: advice[code] };
}
