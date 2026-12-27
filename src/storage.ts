import { useLayoutEffect, useState } from 'react';

// 保留旧前缀。备份只覆盖用户编辑的配置，日志、采样和授权均不参与轮换。
export const recoveryNotes = new Map<string, boolean>();
const storagePrefix = 'labdeck.v1.';
const failedWrites = new Map<string, () => boolean>();

const backupPrefix = 'labdeck.previous.';
const backupKeys = new Set(['devices', 'workbenches', 'workflows', 'appearance', 'channelSettings', 'scopeSettings',
  'selectedChannels', 'panelSnapshots', 'customCatalog']);

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// 启动只检查旧版迁移也依赖的最小结构。保留草稿、空列表和旧工作流节点。
function readable(key: string, value: unknown): boolean {
  const list = Array.isArray(value) && value.every(object);
  switch (key) {
    case 'simulationEnabled': return typeof value === 'boolean';
    case 'devices': return list && value.every(d => typeof d.id === 'string' && typeof d.model === 'string' &&
      typeof d.vendor === 'string' && typeof d.address === 'string' && Array.isArray(d.commands));
    case 'workbenches': return list && value.every(b => typeof b.id === 'string' &&
      (b.widgets === undefined || Array.isArray(b.widgets) && b.widgets.every((w: unknown) => object(w) && object(w.rect))) &&
      (b.deviceIds === undefined || Array.isArray(b.deviceIds)));
    case 'workflows': return list && value.every(f => typeof f.id === 'string' && Array.isArray(f.nodes) &&
      f.nodes.every((n: unknown) => object(n) && object(n.position) && object(n.data) && typeof n.data.kind === 'string') &&
      Array.isArray(f.edges) && f.edges.every(object));
    case 'panelSnapshots': case 'customCatalog': return list;
    case 'channelSettings': return object(value) && Object.values(value).every(v => object(v) && Object.values(v).every(object));
    case 'scopeSettings': return object(value) && Object.values(value).every(v => object(v) && Array.isArray(v.channels) && Array.isArray(v.verticalScale));
    case 'appearance': case 'selectedChannels': case 'usbAutoConnect': return object(value);
    default: return true;
  }
}
function validText(key: string, raw: string | null) {
  if (raw === null) return false;
  try { return readable(key, JSON.parse(raw)); } catch { return false; }
}

function writePrimary(key: string, raw: string) {
  try { localStorage.setItem(key, raw); }
  catch (error) {
    if (!(error instanceof Error) || error.name !== 'QuotaExceededError') throw error;
    // 空间不足先释放旧副本，绝不挤掉主配置、记录或日志。
    for (const item of backupKeys) localStorage.removeItem(backupPrefix + item);
    localStorage.setItem(key, raw);
  }
}

export function saveStoredText(key: string, raw: string) {
  const id = storagePrefix + key;
  const previous = backupKeys.has(key) ? localStorage.getItem(id) : null;
  if (previous === raw) return;
  writePrimary(id, raw);
  if (!backupKeys.has(key) || !previous || previous.length > 524288 || !validText(key, previous)) return;
  try { localStorage.setItem(backupPrefix + key, previous); } catch { /* 主配置已保存，副本可在下次更新时重建。 */ }
}

export function checkLocalStorage() {
  const probe = storagePrefix + 'startup-probe';
  writePrimary(probe, 'ok');
  try {
    if (localStorage.getItem(probe) !== 'ok') throw new Error('Storage readback failed');
  } finally {
    localStorage.removeItem(probe);
  }
  for (const id of Object.keys(localStorage)) {
    if (!id.startsWith(storagePrefix)) continue;
    const key = id.slice(storagePrefix.length);
    const raw = localStorage.getItem(id);
    if (validText(key, raw)) continue;
    // 仅修复受管理的配置。记录文件或其他未知损坏仍交给原启动诊断，不直接丢弃。
    if (!backupKeys.has(key) && !['simulationEnabled', 'usbAutoConnect'].includes(key)) throw Error('Storage readback failed: ' + key);
    const previous = backupKeys.has(key) ? localStorage.getItem(backupPrefix + key) : null;
    const recover = validText(key, previous);
    if (raw && raw.length <= 524288) {
      try { localStorage.setItem('labdeck.damaged.' + key, raw); } catch { /* 配额耗尽时优先恢复。 */ }
    }
    if (recover) writePrimary(id, previous!);
    else localStorage.removeItem(id);
    recoveryNotes.set(key, recover);
  }
  // 恢复的是历史配置，不能按旧地址自动打开仪器。
  if (recoveryNotes.size) writePrimary(storagePrefix + 'simulationEnabled', 'true');
}

export function retryStoredWrites() {
  for (const persist of [...failedWrites.values()]) persist();
  return failedWrites.size === 0;
}

export function readStored<T>(key: string, fallback: () => T): T {
  try {
    const saved = localStorage.getItem(storagePrefix + key);
    if (saved !== null) return JSON.parse(saved) as T;
  } catch {
    // A damaged entry or unavailable storage falls back to the in-memory defaults.
  }
  return fallback();
}

export function useStored<T>(key: string, fallback: () => T, restore?: (value: T) => T, onPersist?: (saved: boolean) => void, enabled = true) {
  const [value, setValue] = useState<T>(() => {
    const stored = readStored(key, fallback);
    return restore ? restore(stored) : stored;
  });
  useLayoutEffect(() => {
    if (!enabled) return;
    function persist() {
      try {
        saveStoredText(key, JSON.stringify(value));
        failedWrites.delete(key);
      } catch {
        // Retain the newest value for a retry if storage is temporarily unavailable.
        failedWrites.set(key, persist);
        onPersist?.(false);
        return false;
      }
      onPersist?.(true);
      return true;
    }
    persist();
  }, [key, value, onPersist, enabled]);
  return [value, setValue] as const;
}
