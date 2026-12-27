export type SessionTiming = ReturnType<typeof createSessionTiming>;

// 每次通讯按一次宿主请求计时。整机快照可能打包多条底层指令，不按单条 SCPI 解释。
// 仅在打开对应设备面板时订阅。独立更新统计，避免示波器高频读帧拖慢整个工作区。
export function createSessionTiming() {
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let data = { count: 0, failed: 0, last: 0, average: 0, max: 0 };
  return {
    current: () => data,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (!listeners.size) {
          clearTimeout(timer);
          timer = undefined;
        }
      };
    },
    async measure<T>(task: () => Promise<T>) {
      const start = performance.now();
      let ok = false;
      try {
        const result = await task();
        ok = true;
        return result;
      } finally {
        const last = Math.max(0, performance.now() - start);
        const count = data.count + 1;
        data = { count, last, failed: data.failed + Number(!ok),
          average: data.average + (last - data.average) / count, max: Math.max(data.max, last) };
        if (listeners.size && timer === undefined) timer = setTimeout(() => {
          timer = undefined;
          listeners.forEach(notify => notify());
        }, 250);
      }
    },
  };
}
