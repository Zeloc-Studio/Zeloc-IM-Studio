import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const { outputFiles } = await build({
  stdin: {
    contents: "export * from './src/themes';export * from './src/appearance';export * from './src/workbenchAppearance';",
    resolveDir: fileURLToPath(new URL('../', import.meta.url)),
  },
  bundle: true, platform: 'node', format: 'esm', write: false, loader: { '.png': 'dataurl' },
});
const { resolveAppearance, restoreAppearanceSettings, defaultAppearance, instrumentColor, resolveInstrumentAppearance,
  readoutPalette, globalColor, contrastText, workbenchWidgetColor, chooseTheme, themePalette, encodeTheme, decodeTheme } =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

const settings = { ...restoreAppearanceSettings(defaultAppearance), theme: 'studio-light' };
const cool = resolveAppearance(settings);
function luminance(color) {
  return color.slice(1).match(/../g).reduce((total, hex, i) => {
    const value = parseInt(hex, 16) / 255;
    return total + [0.2126, 0.7152, 0.0722][i] * (value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
  }, 0);
}

function checkInk(ink, surface) {
  const ratio = (luminance(surface) + .05) / (luminance(ink) + .05);
  assert.ok(ratio >= 4.5, ink + ' on ' + surface + ' = ' + ratio);
}

test('冷调白区分画布、栏位与白卡片，文本和状态保持可读', () => {
  const backgrounds = ['background', 'header', 'bar', 'sidebar', 'panel', 'raised', 'input'].map(key => globalColor(cool, key));
  assert.equal(new Set(backgrounds).size, backgrounds.length);
  for (const bg of backgrounds) {
    for (const key of ['text', 'muted', 'dim', 'accent', 'accent-active', 'sky', 'amber', 'teal', 'danger']) {
      checkInk(globalColor(cool, key), bg);
    }
  }
  checkInk(cool.accent, contrastText(cool.accent));
  for (const key of ['text', 'muted', 'selection', 'flow', 'instrument', 'analysis', 'running', 'success', 'failure']) {
    for (const bg of ['node', 'panel', 'canvas']) checkInk(cool.workflow[key], cool.workflow[bg]);
  }
  assert.equal(new Set(['number', 'waveform', 'command', 'math'].map(type => workbenchWidgetColor(cool, type, 'corner'))).size, 4);
});

test('冷调白保持设备与工作台读数层次，单台覆盖、保存和导入互不干扰', () => {
  const dmm = readoutPalette(cool, 'dmm', 'vfd');
  const supply = readoutPalette(cool, 'supply', 'vfd');
  assert.notEqual(dmm.digits, supply.digits);
  const override = resolveInstrumentAppearance(cool, 'dmm', { colors: { ch1: '#087323' } });
  assert.equal(instrumentColor(override, 'dmm', 'ch1'), '#087323');
  assert.equal(instrumentColor(cool, 'dmm', 'ch1'), instrumentColor(cool, 'scope', 'ch4'));
  assert.deepEqual(readoutPalette(override, 'dmm', 'vfd'), dmm);
  const custom = resolveAppearance(chooseTheme(settings, 'custom'));
  const exported = encodeTheme({ name: '冷调白', palette: themePalette(custom) });
  assert.deepEqual(decodeTheme(exported).palette, JSON.parse(JSON.stringify(themePalette(cool))));
});

test('只升级旧版冷调白内置色，保留个人配色、字体、手动联动及另存主题', () => {
  const palette = { background: '#f8fafc', accent: '#3f73b3', cornerShape: 'rounded', monoFont: 'Consolas',
    colors: { panel: '#f7f1e8', text: '#171a1f', sidebar: '#f6f8fb' },
    workflow: { analysis: '#6546a0', instrument: '#a9663d' },
    instruments: { scope: { colors: { ch1: '#335599' } } } };
  const old = { ...settings, themeSettingsVersion: 4, builtInPalettes: { 'studio-light': palette, light: palette },
    savedThemes: [{ id: 'copy', name: '原版', palette }] };
  const restored = restoreAppearanceSettings(old);
  const current = resolveAppearance(restored);
  assert.equal(current.background, cool.background);
  assert.equal(current.accent, cool.accent);
  assert.equal(current.colors.panel, '#f7f1e8');
  assert.equal(current.colors.sidebar, cool.colors.sidebar);
  assert.equal(current.monoFont, 'Consolas');
  assert.equal(current.cornerShape, 'rounded');
  assert.equal(current.workflow.analysis, cool.workflow.analysis);
  assert.equal(current.workflow.instrument, '#a9663d');
  assert.equal(globalColor(current, 'accent-active'), cool.accent);
  assert.equal(instrumentColor(current, 'scope', 'ch1'), '#335599');
  assert.equal(resolveAppearance({ ...restored, activeThemeId: 'copy' }).background, '#f8fafc');
  assert.equal(resolveAppearance({ ...restored, theme: 'light' }).background, '#f8fafc');
  assert.equal(restoreAppearanceSettings(restored), restored);
});
