import { build } from 'esbuild';
import test from 'node:test';
import assert from 'node:assert/strict';
const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), contents: ['virtualSignal','virtualSignalSession','virtualWave','instrumentSettings',
    'generatorProfiles','scopeSettings','generatorPanel','engine'].map(f => "export * from './src/" + f + "';").join('\n') },
  write: false, bundle: true, platform: 'node', format: 'esm',
});
const api = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
const sdg = { kind:'generator', vendor:'SIGLENT', model:'SDG1062X Plus', transport:'USB' };
const utg = { ...sdg, vendor:'UNI-T', model:'UTG1022X' };
const sds = { ...sdg, kind:'scope', model:'SDS1204X HD' };
const rigol = { ...sds, vendor:'RIGOL', model:'MHO934' };
const fixture = device => {
  const channels = {};
  let scope = api.defaultScope;
  const get = (channel = 'CH1') => channels[channel] ?? { ...api.defaultSetting, channel, output:false };
  const change = v => { channels[v.channel] = v; };
  const input = { device, get, change, get scope(){ return scope; }, changeScope: s => { scope = s; } };
  return { input, run(command) {
    const result = api.signalExchange(device, command, get, scope, 100);
    if (result?.setting) change(result.setting);
    if (result?.scope) scope = result.scope;
    return result?.reply;
  } };
};
test('SDG 控制、终端与任意波共用状态，限值与接口条件沿用实机表', async () => {
  const { input, run } = fixture(sdg);
  const session = api.virtualGeneratorConnection(input);
  assert.equal(session.simulation, true);
  assert.ok(run('C2:BSWV WVTP,SQUARE,FRQ,2000Hz,AMP,4V,OFST,1V,PHSE,90,DUTY,25').supported);
  const before = await session.readGenerator(2);
  assert.equal(before.duty, 25);
  assert.equal(before.frequency, 2000);
  assert.equal((await session.readGenerator(1)).frequency, 1000);
  assert.equal(run('C2:BSWV FRQ,21000000').supported, false);
  assert.equal(input.get('CH2').frequency, 2);
  await session.writeGenerator(2, before, { kind:'output', load:50 });
  assert.match(run('C2:OUTP?').response, /LOAD,50/);
  await assert.rejects(session.writeGenerator(2, before, true), /STALE/);
  await session.generatorLibrary.apply(2, await session.readGenerator(2), { name:'TestWave',samples:Array.from({length:32},(_,i)=>i/16-1) });
  assert.equal((await session.readGenerator(2)).wave, 'ARB');
  assert.equal(api.simulateGeneratorPreview(input.get('CH2')).frame[0].samples.length,65);
  assert.equal(api.virtualGeneratorConnection(fixture({...sdg,transport:'LAN'}).input).generatorLibrary.canUpload,false);
  assert.equal(api.generatorCapabilities('SDG1024X Plus'),undefined);
});
test('UTG 按映射读写，输出关闭、方波限频和通道隔离', async () => {
  const { input, run } = fixture(utg);
  const session = api.virtualGeneratorConnection(input).mapping;
  const before = await session.read(1);
  assert.equal(before.data.frequency,1000);
  await session.write(1,'waveform','SQU');
  assert.equal(run(':CHAN1:BASE:WAV?').response,'SQU');
  assert.ok(run(':CHAN1:BASE:DUTY 21').supported);
  assert.equal((await session.read(1)).data.duty,21);
  assert.equal(run(':CHAN1:BASE:FREQ 11000000').supported,false);
  await session.write(1,'output','ON',(await session.read(1)).data);
  assert.equal(run(':CHAN1:BASE:AMPL 2').supported,false);
  assert.equal(run('C1:BSWV FRQ,10').supported,false);
  assert.equal(input.get('CH2').output,false);
});
test('示波器使用型号方言、通道与触发设置，映射不能虚构波形传输', async () => {
  const { run, input } = fixture(sds);
  assert.ok(run(':CHAN1:COUP AC').supported);
  assert.ok(run(':CHAN1:INV ON').supported);
  assert.equal(input.scope.inputs[0].invert,true);
  assert.equal(run(':CHAN1:COUP?').response,'AC');
  assert.ok(run(':TIM:SCAL 1e-3').supported);
  assert.equal(input.scope.scale,1);
  assert.equal(run(':TIM:SCAL -1').supported,false);
  assert.equal(api.simulationScope({...sds,model:'SDS1204X-E'}).waveform,false);
  const mapped = fixture(rigol);
  const session = api.virtualSignalMapping(mapped.input);
  assert.equal((await session.read(1)).data.verticalScale,.5);
  await session.write(1,'verticalScale',2);
  assert.equal(mapped.input.scope.verticalScale[0],2);
});
test('虚拟接线传递幅值、相位、偏置、反相、耦合、输出和时基', () => {
  const tone = (patch,settings={}) => api.virtualScopeFrame(20, {...api.defaultScope,...settings},
    {...api.defaultSetting,...patch})[0].samples;
  assert.equal(tone({})[0],0);
  assert.equal(tone({phase:90,offset:.5})[0],1.5);
  assert.equal(tone({phase:90},{inputs:[{invert:true}]})[0],-1);
  assert.equal(tone({phase:90},{inputs:[{impedance:'FIFTY'}]})[0],.5);
  assert.ok(tone({offset:.5,output:false}).every(x=>x===0));
  assert.ok(tone({offset:.5},{inputs:[{coupling:'GND'}]}).every(x=>x===0));
  assert.ok(Math.abs(tone({offset:1},{inputs:[{coupling:'AC'}]}).reduce((s,x)=>s+x,0))<1e-9);
});
