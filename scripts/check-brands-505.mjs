import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const { outputFiles } = await build({
  stdin: { contents: ['brandNames', 'catalog', 'catalogBrowser'].map(module =>
    "export * from './src/" + module + ".ts';").join('\n'), resolveDir: fileURLToPath(new URL('../', import.meta.url)) },
  bundle: true, platform: 'node', format: 'esm', write: false, loader: { '.png': 'dataurl' },
});
const { brandLabel, brandSearch, resolveBrandInput, modelTitle, catalog, browserProfiles, modelChoices, catalogModelKey } =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

test('遵循原品牌名，显示中文和英文，保留无明确译名及已双语的品牌', () => {
  for (const [vendor, second] of [
    ['AGILENT TECHNOLOGIES', '安捷伦'], ['Keysight', '是德科技'], ['HP', '惠普'], ['R&S', '罗德与施瓦茨'],
    ['GW-INSTEK', '固纬'], ['UNI_T', '优利德'], ['青智', 'Qingzhi'], ['联讯仪器', 'Semight'],
  ]) {
    assert.equal(brandLabel(vendor), vendor + ' · ' + second);
    assert.ok(brandSearch(vendor).includes(second));
    assert.equal(brandLabel(brandLabel(vendor)), brandLabel(vendor));
  }
  for (const vendor of ['斯坦福(SRS)', 'Aim-TTi', '自定义 HP', 'ACME', '']) assert.equal(brandLabel(vendor), vendor);
  assert.equal(modelTitle('鼎阳科技 SIGLENT SDG1022X', 'Siglent'), '鼎阳科技 SIGLENT SDG1022X');
});

test('唯一译名映射回当前列表的原始选项，重名、输入片段和未知品牌不强制改写', () => {
  const options = ['Agilent', 'HP', 'Keysight', 'Rohde & Schwarz', '联讯仪器', 'ANBAI', 'Applent'];
  assert.equal(resolveBrandInput('安捷伦', options), 'Agilent');
  assert.equal(resolveBrandInput('Rohde & Schwarz · 罗德与施瓦茨', options), 'Rohde & Schwarz');
  assert.equal(resolveBrandInput('Semight', options), '联讯仪器');
  for (const input of ['安', '安柏', '自定义', 'Keysight', '']) assert.equal(resolveBrandInput(input, options), input);
});

test('命令库中英文可查，原名称、型号主键和跨品牌筛选相互独立', () => {
  const listings = modelChoices(browserProfiles(catalog, []));
  for (const [vendor, model, kind, name] of [
    ['Agilent', '34401A', 'dmm', '安捷伦'], ['Keithley', 'DMM6500', 'dmm', '吉时利'],
    ['SIGLENT', 'SDG1024X Plus', 'generator', '鼎阳科技'],
  ]) {
    const match = listings.find(item => item.name === vendor + ' ' + model);
    assert.ok(match, vendor);
    assert.equal(match.title, match.name + ' · ' + name);
    assert.ok(match.searchable.includes(vendor.toLowerCase()) && match.searchable.includes(name));
    assert.equal(match.modelKey, catalogModelKey({ vendor, model, kind }));
  }
  const examples = modelChoices(['青智', 'Aim-TTi'].map(vendor => ({
    id: 'user:' + vendor, source: 'user', vendor, model: 'Demo', name: vendor + ' Demo',
    kind: 'dmm', aliases: [], commands: [], connection: {},
  })));
  assert.ok(examples.some(item => item.title.includes('青智') && item.searchable.includes('qingzhi')));
  assert.ok(examples.some(item => item.title === item.name && item.name.includes('Aim-TTi')));
});
