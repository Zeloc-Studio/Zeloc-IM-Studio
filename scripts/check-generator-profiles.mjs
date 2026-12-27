import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: ['src/generatorProfiles.ts'], bundle: true, write: false, platform: 'node', format: 'esm',
});
const { identifyGenerator } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

test('SDG1000X Plus 档案与实机型号不一致时，按实机识别并标出差异', () => {
  const identity = 'Siglent Technologies,SDG1062X Plus,SERIAL,V1P.1.1.1.43R8';
  for (const model of ['SDG1022X Plus', 'SDG1032X Plus', 'SDG1024X Plus', 'SDG1062X']) {
    assert.deepEqual(identifyGenerator(model, identity, 'SIGLENT'), { model: 'SDG1062X Plus', mismatch: true });
  }
  assert.deepEqual(identifyGenerator('sdg1062xPLUS', identity, '鼎阳科技'), { model: 'SDG1062X Plus', mismatch: false });
  assert.deepEqual(identifyGenerator('SDG1024X Plus', 'SIGLENT, sdg1024x  plus ,SN,\r\n', '鼎阳'),
    { model: 'SDG1024X Plus', mismatch: false });
});

test('内置的 SDG 具体型号和 SDG6000X 的 -E 别名均可识别，固件字段可缺省', async () => {
  const models = JSON.parse(await readFile('src/benchmesh.models.json', 'utf8'))
    .filter(entry => entry.kind === 'generator' && entry.model.startsWith('SDG')).map(entry => entry.model);
  assert.ok(models.includes('SDG1062X Plus') && models.includes('SDG2122X') && models.includes('SDG6052X'));
  for (const model of models) {
    assert.deepEqual(identifyGenerator(model, ' Siglent Technologies , ' + model + ',SN'),
      { model, mismatch: false });
    if (model.startsWith('SDG6')) {
      assert.deepEqual(identifyGenerator(model, 'Siglent Technologies,' + model + '-E,SN'),
        { model: model + '-E', mismatch: true });
    }
  }
});

test('不从未知品牌、缺失身份、系列占位名、跨系列或相似前缀推断读数能力', () => {
  const model = 'SDG1022X Plus';
  const id = 'Siglent Technologies,SDG1062X Plus,SERIAL,1.0';
  for (const identity of [undefined, '', 'Siglent Technologies,', 'Other,SDG1062X Plus,SN,1.0',
    'SIGLENT Other,SDG1062X Plus,SN', 'Siglent Technologies,SDG1000X Plus,SN', 'Siglent Technologies,SDG1062X Plus Pro,SN',
    'SIGLENT,SDG2122X,SN', 'SIGLENT,SDG6022X,SN', 'SIGLENT,SDS1204X HD,SN', 'SIGLENT,SDG1999X Plus,SN']) {
    assert.equal(identifyGenerator(model, identity, 'Siglent'), undefined);
  }
  assert.equal(identifyGenerator(model, id, 'RIGOL'), undefined);
  assert.equal(identifyGenerator('Unknown', id, 'Siglent'), undefined);
  assert.equal(identifyGenerator('SDG6052X', 'SIGLENT,SDG2042X,SN'), undefined);
});
