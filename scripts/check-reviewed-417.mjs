import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const {outputFiles} = await build({
  stdin: { contents: [
    'catalog', 'catalogBrowser', 'catalogTemplate', 'desktopCatalog', 'reviewedCatalog', 'terminalSyntax',
  ].map(module => "export * from './src/" + module + ".ts';").join('\n'), resolveDir: fileURLToPath(new URL('../', import.meta.url)) },
  bundle: true, platform: 'node', format: 'esm', write: false, loader: { '.png': 'dataurl' },
});
const api = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
const profiles = api.browserProfiles(api.catalog, []);
const original = profiles.filter(p => !api.reviewedInfo(p));
const listings = api.modelChoices(profiles);
const meter = { id: 'meter', kind: 'dmm', vendor: 'HP', model: '34401A' };
const generator = { id: 'gen', kind: 'generator', vendor: 'UNI-T', model: 'UTG1022X' };
const read = input => api.readCatalog({ type: 'catalog', ...input }, [meter, generator], () => assert.fail('检索不能启动解析器'));

test('内置资料按类别品牌和型号聚合，系列不进入精确匹配', () => {
  const counts = list => {
    let models = 0, series = 0, modelRows = 0, seriesRows = 0, merged = 0;
    for (const item of list) {
      const keys = new Set([...item.profiles].flatMap(profile => profile.commands.map(([cmd]) => api.commandKey(cmd))).filter(Boolean));
      if (api.listingKind(item.profile) === 'series') { series++; seriesRows += keys.size; }
      else { models++; modelRows += keys.size; }
      if (item.profiles.size > 1) merged++;
    }
    return { models, series, modelRows, seriesRows, merged };
  };
  const before = counts(api.modelChoices(original)), after = counts(listings);
  console.log('同口径聚合前后', JSON.stringify({ before, after }));
  const groups = [...new Set(api.reviewedProfiles.map(p => api.reviewedInfo(p)))];
  assert.equal(groups.length, 1118);
  for (const [source, count] of [['NSF', 43612], ['TestFlow', 26934], ['Python', 7292]]) {
    assert.equal(groups.filter(g => g.source === source).reduce((n, group) => n + JSON.parse(group.rows).length, 0), count);
  }
  assert.ok(after.models > before.models + 1000);
  assert.equal(after.series - before.series, 50);
  assert.ok(after.modelRows - before.modelRows > 90000);
  assert.equal(api.reviewedProfiles.filter(p => api.reviewedInfo(p).series).length, 50);
  assert.equal(api.reviewedFor({vendor:'Tektronix',model:'AFG3K',kind:'generator'}).some(p => api.reviewedInfo(p).series), false);
  assert.equal(api.reviewedFor({...meter,kind:'scope'}).length, 0);
  assert.equal(api.reviewedFor({...meter,vendor:'RIGOL'}).length, 0);
  assert.equal(api.reviewedFor({...meter,model:'34401A+'}).length, 0);
  assert.equal(api.catalog.some(p => api.reviewedInfo(p)), false);
});

test('同命令保留所有出处和参数，不生成模拟应答或面板快捷键', () => {
  const before = JSON.stringify(api.catalog);
  const choice = listings.find(m => m.modelKey === api.catalogModelKey(meter));
  const rows = api.browseCommands(choice);
  assert.equal(new Set(rows.map(r => r.key)).size, rows.length);
  assert.ok(rows.find(r => r.key === '*IDN?').rows.some(r => r.response && api.reviewedInfo(r.profile)?.source === 'NSF'));
  assert.ok(rows.some(r => r.status === 'template' && r.rows.some(e => e.parameters && api.reviewedInfo(e.profile)?.source === 'TestFlow')));
  assert.ok(api.hasCommand(choice, 'meas:volt:dc?'));
  const example = { ...generator, vendor: 'Rohde & Schwarz', model: 'SMW200A' };
  const rs = listings.find(m => m.modelKey === api.catalogModelKey(example));
  assert.ok(api.browseCommands(rs).some(r => r.rows.some(e => e.response && api.reviewedInfo(e.profile)?.source === 'Python')));
  assert.ok(api.hasCommand(rs, 'display:psave:state?'));
  assert.equal(before, JSON.stringify(api.catalog));
  assert.ok(api.reviewedProfiles.every(p => !p.replies && p.source === 'reference'));
  assert.ok(api.reviewedSuggestions(meter).length);
  for (const suggestion of api.reviewedSuggestions(meter)) assert.ok(api.isReadCommand(suggestion.value) && !api.hasUnresolvedTemplate(suggestion.value));
});

test('模板可预览简单值，保留引号和重复参数，不拼接复合命令', () => {
  const template = ':CHANnel<Channel>:OUTPut?';
  assert.ok(api.reviewedFor(generator).some(p => p.commands.some(([command]) => command === template)));
  assert.equal(api.fillTemplate(template, {'<Channel>':'2'}), ':CHANnel2:OUTPut?');
  assert.equal(api.fillTemplate('CONF {{val}},{{val}}', {'{{val}}':'-1.5E+2'}), 'CONF -1.5E+2,-1.5E+2');
  assert.equal(api.fillTemplate('SENS:FUNC "<Function>"', {'<Function>':'VOLT'}), 'SENS:FUNC "VOLT"');
  for (const value of ['', '1;*RST', '1,2', '1\n*RST', '<X>', '"ON"']) assert.equal(api.fillTemplate(template, {'<Channel>': value}), undefined);
});

test('桌面 AI 仅查内置资料，支持反查、精确选取、证据、分页和离线换算', async () => {
  const command = '<Channel>:OUTPut?';
  const models = read({action:'models',model:generator.model,kind:'generator',command});
  assert.ok(models.ok && models.total === 1);
  const listingId = models.items[0].listingId;
  const all = read({action:'commands',listingId,limit:3});
  assert.ok(all.referenceOnly && all.total >= 70 && all.items.length === 3);
  const byDevice = read({action:'commands',deviceId:generator.id,query:command});
  assert.ok(byDevice.items.some(row => row.query && row.status === 'template' && row.evidence.some(e => e.parameters.includes('1,2'))));
  assert.equal(read({action:'commands',deviceId:'unknown'}).code,'unknown_device');
  assert.equal(read({action:'commands'}).code,'select_model');
  assert.equal(read({action:'libraries',query:'RsInstrument'}).items.some(p => p.bundled), true);
  assert.equal(api.catalogRequest.safeParse({type:'catalog',action:'parse',path:'any'}).success,false);
  assert.equal(await api.readCatalog({action:'parse',text:'12mV'}, [], async value => value), '12mV');
});
