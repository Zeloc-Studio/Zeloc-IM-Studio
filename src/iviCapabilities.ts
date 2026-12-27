import type { IviCatalog, IviField, IviReply, IviRequest } from './iviControl';

// 与 engine/ivi_control.py 的 _channel 保持一致。操作参数可有各自的列表语法，不套用属性规则。
export function iviTargetState(raw: string, names?: string[], total?: number) {
  const name = raw.trim();
  if (!name) return 'empty';
  if (!/^[a-zA-Z0-9_.+/\-][a-zA-Z0-9_.+/\- ]{0,255}$/.test(name)) return 'invalid';
  if (!names?.length || names.length !== total || names.includes(name)) return 'valid';
  return 'unlisted';
}

// 只关联已知全局模式属性。核对同一档位，不用模式枚举猜测厂商是否支持某一设置。
export function iviModeKey(driver: string, key: string) {
  if (driver === 'IviDmm' && /^(RANGE$|RESOLUTION_ABSOLUTE$|AC_|FREQ_|TEMP_|APERTURE_TIME|AUTO_RANGE_VALUE$)/.test(key))
    return 'FUNCTION';
  if (driver === 'IviFgen' && /^(FUNC_|ARB_)/.test(key)) return 'OUTPUT_MODE';
  if (driver === 'IviScope') {
    if (key === 'NUM_AVERAGES' || key === 'NUM_ENVELOPES') return 'ACQUISITION_TYPE';
    if (key !== 'TRIGGER_TYPE' && /^(TRIGGER_|TV_TRIGGER_|GLITCH_|RUNT_|WIDTH_|AC_LINE_TRIGGER_)/.test(key))
      return 'TRIGGER_TYPE';
  }
}

// 模式读取与目标属性操作在同一事务内，避免后台采集插入。只处理显式读写，不自动执行动作。
export async function runIviOperation(driver: string, request: IviRequest,
  send: (request: IviRequest) => Promise<IviReply>): Promise<IviReply> {
  const { mode, ...operation } = request;
  if (!mode || (operation.op !== 'read' && operation.op !== 'write')) return send(operation);
  if (mode.key !== iviModeKey(driver, operation.key ?? '')) throw new Error('IVI_CHANGED');
  let value: number | undefined;
  try {
    const result = await send({ op: 'read', key: mode.key });
    if (typeof result.value !== 'number' || !Number.isInteger(result.value)) throw new Error('IVI_CHANGED');
    value = result.value;
  } catch (error) {
    // 类型入口存在也可能不支持当前属性。仅明确拒绝时允许保留原路径，并标明模式未核实。
    if (!String(error).includes('IVI_UNSUPPORTED') || String(error).includes('SESSION_LOST')) throw error;
  }
  if (operation.op === 'write' && value !== mode.value) throw new Error('IVI_CHANGED: ' + mode.key);
  return { ...await send(operation), mode: { key: mode.key, value } };
}

// 引擎先按 DLL 导出函数过滤属性类型。有关联选择器的属性还必须能读取全局选择器。
// 此处只判断目录依赖是否齐备，选择器当前值、通道名称和硬件选件仍须在实际操作时核实。
export function isIviFieldAvailable(catalog: IviCatalog, field: IviField): boolean {
  const entry = catalog.attributes.find(f => f.key === field.key);
  if (!entry || entry.type !== field.type || entry.scope !== field.scope ||
      entry.selector !== field.selector || (field.write && !entry.write)) return false;
  return !entry.selector || catalog.attributes.some(s =>
    s.key === entry.selector && !s.scope && !s.selector);
}

// 输入必须来自当前连接的 catalog 应答。标准文件中的全量属性不能代表已加载的类驱动。
export function describeIviCatalog(catalog: IviCatalog) {
  const scopes = new Set<string>();
  const unavailableKeys: string[] = [];
  let readable = 0, writable = 0, scoped = 0, selectorDependent = 0;
  for (const field of catalog.attributes) {
    if (!isIviFieldAvailable(catalog, field)) {
      unavailableKeys.push(field.key);
      continue;
    }
    readable++;
    if (field.write) writable++;
    if (field.selector) selectorDependent++;
    if (field.scope) {
      scoped++;
      scopes.add(field.scope);
    }
  }
  return {
    iviClass: catalog.iviClass,
    source: 'driverCatalog' as const,
    hardwareVerified: false as const,
    readable, writable, scoped, selectorDependent,
    scopes: [...scopes],
    unavailable: unavailableKeys.length,
    unavailableKeys,
    actions: catalog.actions.length,
    // 操作和属性写入分别计数。属性写入还需确认、状态比较、预检和回读。
    requiresConfirmation: catalog.actions.filter(a => a.write).length,
  };
}
