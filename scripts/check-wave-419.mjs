import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
const result = await build({
  stdin: { contents: ['wavePeaks','waveDecode','waveHistory','wavePersistence','spectrum'].map(n =>
    "export * from './src/" + n + ".ts';").join('\n'), resolveDir: fileURLToPath(new URL('../', import.meta.url)) },
  bundle:true, write:false, format:'esm', platform:'node',
});
const { spectrumPeaks, toneMetrics, amplitudeSpectrum, referencePosition, retainFrame, protectedFrame,
  decodeWave, decodeDefaults, thumbnail } = await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64'));

test('命名、标记、置顶与参考波形独立保护，参考信号按时间对齐', () => {
  let history = [{time: 1, name: 'A'}, {time: 2, markers: [{at: 0.5, label: 'test'}]}, {time: 3, reference:true}, {time:4, pinned:true}];
  for(let time=5;time<100;time++) history=retainFrame(history,{time});
  assert.equal(history.length,16);
  assert.equal(history.filter(protectedFrame).length,4);
  assert.equal(retainFrame(history,{time:99}),history);
  assert.equal(referencePosition(.5,{origin:-.01,scale:2}, 1, -.005),.5);
  assert.match(thumbnail(Float64Array.from({length:1000},(_,i)=>i===200?1:0)), / 2V22/);
});

test('FFT 带内多峰排除直流，识别谐波与估计失真，低频分辨率不足时不报数值', () => {
  for (const rate of [1024, 1e6]) {
    const points=amplitudeSpectrum(Float64Array.from({length:1024},(_,i)=> {
      const phase=2*Math.PI*32*i/1024;
      return 2+Math.sin(phase)+0.03*Math.sin(2*phase)+0.04*Math.sin(3*phase);
    }),1/rate,'rectangular',false);
    const peaks=spectrumPeaks(points);
    assert.deepEqual(peaks.map(p=>p.harmonic),[1,3,2]);
    assert.equal(peaks[0].x,rate/32);
    assert.ok(Math.abs(toneMetrics(points).thd-5)<1e-6);
    assert.equal(toneMetrics(points.slice(0,60)),undefined);
    assert.deepEqual(spectrumPeaks([]),[]);
  }
});

const wave = bits => Float64Array.from(bits,b=>b*3.3);
const word = n => Array.from({length:8},(_,i)=>(n >> i)&1);
const repeat = (v,n) => Array(n).fill(v);
const uart = bytes => wave([1,1,...bytes.flatMap(n=>[0,...word(n),1]),1].flatMap(n=>repeat(n,8)));
const decode = (protocol,signals,extra={}) => decodeWave(signals,76800,{...decodeDefaults,protocol,...extra});

test('UART 和 Modbus RTU 区分 CRC 错误、截断及采样不足', () => {
  const packet = [1,3,0,0,0,10,0xc5,0xcd];
  assert.deepEqual(decode('UART',[uart(packet)]).map(b=>b.byte),packet);
  assert.equal(decode('Modbus RTU',[uart(packet)])[0].status,'CRC OK');
  assert.equal(decode('Modbus RTU',[uart([...packet.slice(0,-1),0])])[0].status,'CRC!');
  assert.equal(decode('UART',[uart([5]).slice(0,40)]).length,0);
  assert.equal(decode('UART',[uart([0,1])],{baud:1e6}).length,0);
});

test('I²C 地址、应答与 SPI 片选按边沿解码', () => {
  const values = [...word(0xa1).reverse(),0,...word(0x35).reverse(),1];
  const data=wave([1,0,...values.flatMap(x=>[x,x,x]),0,0,1]);
  const clk=wave([1,1,...values.flatMap(()=>[0,1,0]),0,1,1]);
  const rows=decode('I²C',[data,clk]);
  assert.equal(rows[1].text,'0x50 R');assert.equal(rows[1].status,'ACK');
  assert.equal(rows[2].text,'0x35');assert.equal(rows[2].status,'NACK');
  assert.equal(decode('SPI',[data,clk])[0].text,'0xA1');
  assert.equal(decode('SPI',[data,clk,wave(repeat(1,data.length))]).length,0);
  assert.deepEqual(decode('SPI',[data,clk.slice(1)]),[]);
});

test('经典 CAN 标准数据帧去填充，校验 CRC', () => {
  const header = [0,...'00100100011'.split('').map(Number),0,0,0,0,0,0,1,...word(0xf0).reverse()];
  let crc=0;
  for (const bit of header) { crc=(crc<<1) ^ (bit<<15); if(crc & 0x8000) crc^=0xc599; }
  const bits=[];
  for(const b of [...header,...crc.toString(2).padStart(15,'0').split('').map(Number)]) {
    bits.push(b);
    if(bits.length>=5 && bits.slice(-5).every(x=>x===b))bits.push(1-b);
  }
  const frame=wave([1,1,...bits,1,0,...repeat(1,12)].flatMap(b=>repeat(b,8)));
  const [row]=decode('CAN',[frame]);
  assert.equal(row.field,'ID 0x123');
  assert.equal(row.text,'0xF0');
  assert.equal(row.status,'CRC OK · ACK');
});

test('标准 1-Wire 等待复位及存在脉冲后低位先读', () => {
  const samples = wave([1,...repeat(0,500),...repeat(1,30),...repeat(0,80),...repeat(1,420),
    ...word(0xcc).flatMap(n=>[...repeat(0,n?6:60),...repeat(1,n?64:10)])].flatMap(n=>[n,n]));
  const rows=decodeWave([samples],2e6,{...decodeDefaults,protocol:'1-Wire'});
  assert.equal(rows[0].field,'RESET');
  assert.equal(rows[1].field,'PRESENCE');
  assert.equal(rows[2].text,'0xCC');
});
