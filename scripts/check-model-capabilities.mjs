import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

// 使用实际打包的型号资料执行回归，不连接仪器。
const bundle = await build({
  stdin: {
    contents: `
      export * from './src/modelCapabilities';
      export { catalog } from './src/catalog';
      export { bundledReferences } from './src/modelReferences';
      export { bundledCommandReferences } from './src/localCatalog';
    `,
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true, write: false, platform: 'node', format: 'esm',
});
const { indexModelCapabilities, capabilitiesFor, catalog, bundledReferences, bundledCommandReferences } =
  await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const index = indexModelCapabilities([...catalog, ...bundledReferences, ...bundledCommandReferences]);
const info = (kind, vendor, model) => capabilitiesFor(index, { kind, vendor, model });

test('实测链路只标注在对应型号，中文厂商名、空格和全角字符可以匹配', () => {
  const sds = info('scope', '鼎阳', 'SDS1204X HD');
  assert.equal(sds, info('scope', 'Siglent Technologies', 'SDS１２０４XHD'));
  assert.deepEqual(new Set(sds.interfaces), new Set(['LAN', 'USB']));
  assert.deepEqual(new Set(sds.protocols), new Set(['SCPI', 'USBTMC', 'TCP Socket', 'VXI-11']));
  assert.deepEqual(sds.ports, [5025]);
  assert.ok(sds.count >= 131);
  assert.equal(info('generator', 'SIGLENT', 'SDG1062X Plus').verified, 'USB · USBTMC · VISA');
  assert.equal(info('generator', 'SIGLENT', 'SDG1022X Plus').verified, undefined);
  assert.equal(sds.verified, 'LAN · VXI-11 · VISA');
  assert.equal(info('dmm', '吉时利', 'ＤＭＭ－６５００').verified, 'USB · USBTMC · VISA');
  assert.equal(info('scope', 'SIGLENT', 'SDS1204X-E').verified, undefined);
  assert.equal(info('supply', 'SIGLENT', 'SDS1204X HD'), undefined);
  assert.equal(info('scope', '未知厂商', 'SDS1204X HD'), undefined);
});

test('每份带源文件的 BenchMesh 定义都有连接资料，选件和仅供查阅的协议单独标记', () => {
  const definitions = bundledReferences.filter(p => p.documentation.source === 'BenchMesh' && p.file);
  assert.ok(definitions.length >= 333);
  for (const p of definitions) assert.ok(Object.keys(p.connection).length > 0, p.name);
  assert.deepEqual(info('scope', 'Keysight', 'EDUX1002A').interfaces, ['USB']);
  assert.deepEqual(info('supply', 'Rigol', 'DP832').optional, ['LAN', 'COM']);
  const riden = info('supply', 'Riden', 'RD6006');
  assert.equal(riden.count, 0);
  assert.deepEqual(riden.protocols, []);
  assert.deepEqual(riden.referenceOnly, ['Modbus RTU']);
});

test('合并自定义与扩展命令并去重，系列资料、异名厂商和当前用户所选接口不影响结果', () => {
  const model = { kind: 'scope', vendor: 'Example', model: 'ABC123' };
  const profile = { ...model, aliases: [], connection: {}, commands: [[':READ?', '读数']], source: 'user' };
  const extension = { ...profile, source: 'extension', connection: { port: ['COM GPIB 5025'], driver: ['SCPIx'] },
    commands: [['read?', '读取'], ['TEST?', '测试']] };
  const series = { ...profile, source: 'reference', documentation: { listing: 'series' }, commands: [['OTHER?', '其他']] };
  const result = indexModelCapabilities([profile, extension, series, { ...series, documentation: {}, vendor: 'Other' }]);
  const summary = capabilitiesFor(result, { ...model, transport: 'USB' });
  assert.equal(summary.count, 2);
  assert.deepEqual(summary.interfaces, ['COM', 'GPIB', 'LAN']);
  assert.deepEqual(summary.protocols, ['SCPI', 'TCP Socket']);
  assert.deepEqual(capabilitiesFor(indexModelCapabilities([profile]), model).interfaces, []);
  assert.equal(indexModelCapabilities([series]).size, 0);
});
