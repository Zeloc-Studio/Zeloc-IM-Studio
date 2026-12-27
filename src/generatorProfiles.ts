// 型号能力来自 BenchMesh 的 siglent_sdg1000x / 2000x / 6000x 与数据手册。
// 频率以 Hz 存储。6000X 暂只开放有明确幅度资料的 40 MHz 以内。
// 最小脉宽、边沿和任意波频率按系列取自 TestController 的 SiglentSDGxxxxX 适配表。
// 时间单位为秒。6000X 各子型号共用较保守的限制。
const x = { customLoad: true, minWidth: 32.6e-9, minEdge: 16.8e-9, maxEdge: 22.4, arb: 6e6, pulse: 10e6 };
// SDG1000X Plus 专用编程手册 §3.2 仅列出 50 Ω 与 HZ，优先于通用 X 系列资料。
const plus = { customLoad: false, minWidth: 19.4e-9, minEdge: 10e-9, maxEdge: 22.4, arb: 20e6, pulse: 20e6 };
const x2000 = { customLoad: true, minWidth: 16.3e-9, minEdge: 8.4e-9, maxEdge: 22.4, arb: 20e6, pulse: 25e6 };
const x6000 = { customLoad: true, minWidth: 3.4e-9, minEdge: 2e-9, maxEdge: 75, arb: 40e6, pulse: 40e6 };
function limits(sineMHz: number, squareMHz: number, rampMHz: number, fullMHz: number, timing: typeof x) {
  const { minWidth, minEdge, maxEdge, arb, pulse } = timing;
  return {
    maxFrequency: { SINE: sineMHz * 1e6, SQUARE: squareMHz * 1e6, RAMP: rampMHz * 1e6, PULSE: pulse, ARB: arb },
    fullAmplitudeHz: fullMHz * 1e6, arbUpload: timing === plus, customLoad: timing.customLoad, minWidth, minEdge, maxEdge,
  };
}

const sdg = new Map([
  ['SDG1022X Plus', limits(25, 20, 2, 20, plus)], ['SDG1032X Plus', limits(30, 20, 2, 20, plus)],
  ['SDG1062X Plus', limits(60, 20, 2, 20, plus)],
  ['SDG1032X', limits(30, 30, 0.5, 10, x)], ['SDG1062X', limits(60, 60, 0.5, 10, x)],
  ['SDG2042X', limits(40, 25, 1, 20, x2000)], ['SDG2082X', limits(80, 25, 1, 20, x2000)], ['SDG2122X', limits(120, 25, 1, 20, x2000)],
  ...['SDG6022X', 'SDG6032X', 'SDG6052X'].flatMap(model =>
    [model, model + '-E'].map(name => [name, limits(40, 40, 5, 40, x6000)] as const)),
]);

// 该键不参与档案识别，不能赋予未适配的实物任何读写能力。
export const virtualGeneratorModel = '@virtual-generator';
const demonstration = { ...limits(1, 1, 1, 1, x), arbUpload: true };
export function generatorCapabilities(model: string) {
  return model === virtualGeneratorModel ? demonstration : sdg.get(model);
}

function sdgModel(name: string) {
  const model = name.trim().toUpperCase().replace(/[ \t]*PLUS$/, ' Plus');
  // 保留历史演示档案的兼容查询，但没有写入参数表。
  if (sdg.has(model) || model === 'SDG1024X Plus') return { model, family: model.slice(0, 4) };
}

const siglent = /^SIGLENT(?:[ \t]+TECHNOLOGIES)?$/i;

export function generatorProfileForDevice(model: string, vendor: string) {
  const brand = vendor.trim();
  if (siglent.test(brand) || brand === '鼎阳' || brand === '鼎阳科技') return sdgModel(model);
}

// 同系列只允许兼容查询。仅当档案与实物完全一致且具有控制能力表时才能写入。
export function identifyGenerator(model: string, identity?: string, vendor?: string) {
  const brand = vendor?.trim();
  if (brand && !siglent.test(brand) && brand !== '鼎阳' && brand !== '鼎阳科技') return;
  const [manufacturer, reported] = (identity ?? '').trim().split(',', 2);
  if (!reported || !siglent.test(manufacturer.trim())) return;
  const profile = sdgModel(model);
  const actual = sdgModel(reported);
  if (!profile || !actual || actual.family !== profile.family) return;
  return { model: actual.model, mismatch: actual.model !== profile.model };
}
