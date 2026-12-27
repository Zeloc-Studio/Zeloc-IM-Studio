export interface Annotated {
  time: number; name?: string; pinned?: boolean; reference?: boolean; markers?: { at: number; label: string }[];
}

export function protectedFrame(frame: Annotated) {
  return Boolean(frame.pinned || frame.reference || frame.name?.trim() || frame.markers?.length);
}

export function retainFrame<T extends Annotated>(history: T[], incoming: T) {
  if (history.some(frame => frame.time === incoming.time)) return history;
  let ordinary = 1;
  return [incoming, ...history.filter(frame => protectedFrame(frame) || ++ordinary <= 12)]
    .sort((a, b) => b.time - a.time);
}

export function thumbnail(samples: Float64Array) {
  // 小图保留桶内极值，避免抽点恰好跨过窄脉冲。
  const bins = Math.min(56, samples.length);
  if (!bins) return '';
  const min = Math.min(...samples), max = Math.max(...samples);
  const y = (v: number) => max === min ? 12 : 22 - Math.round((v - min) * 20 / (max - min));
  let result = '';
  for (let i = 0; i < bins; i++) {
    const part = samples.subarray(Math.floor(i * samples.length / bins), Math.floor((i + 1) * samples.length / bins));
    const x = 100 * i / Math.max(1, bins - 1);
    result += (i ? 'L' : 'M') + x + ' ' + y(Math.max(...part)) + 'V' + y(Math.min(...part));
  }
  return result;
}
