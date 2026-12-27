import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const result = await build({
  entryPoints: ['src/scopeCursorMath.ts'], bundle: true, write: false, platform: 'node', format: 'esm',
});
const { centerPair, cursorFraction, measureCursors, visibleChannel } = await import(
  'data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64')
);
const samples = Float64Array.of(0, 0.001, -0.003, 0.004, 0.002);
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-12, actual + ' ≠ ' + expected);

test('Y 游标按该通道的垂直档位和实机偏移计算，交叉后保留电压差方向', () => {
  const result = measureCursors(samples, [0.25, 0.75], [0.75, 0.25], false, 10, 0.002, 0.001);
  close(result.points[0].volts, 0.003);
  close(result.points[1].volts, -0.005);
  close(result.dv, -0.008);
  close(result.dt, 0.05);
});

test('自动 XY 两个交点均取自实际采样点，切换历史或通道后可按新波形重算', () => {
  const result = measureCursors(samples, [0.68, 0.23], [0, 1], true, 10, 0.002, 0.001);
  close(result.points[0].fraction, 0.75);
  close(result.points[0].level, 0.8125);
  close(result.points[0].volts, 0.004);
  close(result.points[1].seconds, -0.025);
  close(result.dt, -0.05);
  close(result.dv, -0.003);
  const replay = measureCursors(Float64Array.of(-1, 0, 1), [0, 1], [0, 1], true, 0.000001, 1, 0);
  close(replay.dt, 1e-8);
  assert.equal(replay.dv, 2);
  assert.equal(measureCursors(new Float64Array(), [0, 1], [0, 1], true, 1, 1, 0), undefined);
  assert.equal(visibleChannel([true, true], 1), 1);
  assert.equal(visibleChannel([true, false], 1), 0);
  assert.equal(visibleChannel([false, false], 1), -1);
});

test('缩放视窗中拖动 X 受可见区限制，Y 独立按屏幕上下边界定位', () => {
  const view = { start: 0.375, span: 0.25 };
  assert.deepEqual(centerPair(view), [0.4375, 0.5625]);
  assert.equal(cursorFraction('x', -1, view), view.start);
  assert.equal(cursorFraction('x', 1.1, view), view.start + view.span);
  assert.equal(cursorFraction('y', 0.25, view), 0.75);
  assert.equal(cursorFraction('y', 2, view), 0);
  const edge = measureCursors(samples, [0.33, 0.67], [0, 1], true, 1, 1, 0, { start: 0.33, span: 0.34 });
  assert.equal(edge.points[0].fraction, 0.5);
  assert.equal(edge.points[1].fraction, 0.5);
});
