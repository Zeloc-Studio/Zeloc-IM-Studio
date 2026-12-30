import { invoke } from '@tauri-apps/api/core';

export type DesktopRequest = { id: string; request: unknown };

// 所有打开、撤销都串行提交。轮询可以独立进行，但旧会话的迟到消息不能进入新会话。
let transition: Promise<unknown> = Promise.resolve();
let active = 0;
let generation = 0;

export async function openDesktopBridge(local = false): Promise<string> {
  active = 0;
  const current = ++generation;
  const opening = transition.then(async () => {
    const key = Array.from(crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2, '0')).join('');
    const port = await invoke<number>('open_desktop_bridge', { key, local });
    if (generation !== current) throw new Error('Desktop session superseded');
    active = current;
    return port + ':' + key;
  });
  transition = opening.catch(() => undefined);
  return opening;
}

export async function closeDesktopBridge(): Promise<void> {
  active = 0;
  ++generation;
  const closing = transition.then(() => invoke<void>('close_desktop_bridge'));
  transition = closing.catch(() => undefined);
  return closing;
}

export async function nextDesktopRequest(): Promise<DesktopRequest | null> {
  const current = active;
  if (!current) return null;
  const job = await invoke<DesktopRequest | null>('next_desktop_request');
  return current === active ? job : null;
}

export async function replyDesktopRequest(id: string, response: unknown): Promise<void> {
  if (!active) throw new Error('Desktop session closed');
  await invoke('reply_desktop_request', { id, response });
}
