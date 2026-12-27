// 本地单帧解码，不连续拼接两次采集。start、end 都是原始显示点索引。
export const protocols = ['UART', 'I²C', 'SPI', 'Modbus RTU', 'CAN', '1-Wire'] as const;
export type Decoder = typeof protocols[number];
export type Packet = { start: number; end: number; field: string; text: string; status: string };
export type DecodeSettings = {
  protocol: Decoder; threshold: number; invert: boolean; baud: number; mode: number;
  parity: 'N' | 'E' | 'O'; stop: number; lsb: boolean; bits: number;
};
export const decodeDefaults: DecodeSettings = {
  protocol: 'UART', threshold: 1.4, invert: false, baud: 9600, mode: 0,
  parity: 'N', stop: 1, lsb: false, bits: 8,
};
const hex = (value: number, digits = 2) => '0x' + value.toString(16).padStart(digits, '0').toUpperCase();
const pack = (bits: number[]) => bits.reduce((n, bit) => n * 2 + bit, 0);

type Byte = Packet & { byte: number };
function uart(bits: number[], width: number, s: DecodeSettings) {
  const rows: Byte[] = [];
  const at = (i: number) => bits[Math.round(i)];
  const parity = Number(s.parity !== 'N');
  for (let i = 1; i < bits.length; i++) {
    if (!bits[i - 1] || bits[i] || at(i + width / 2)) continue;
    const center = (n: number) => at(i + width * (n + 0.5));
    const end = Math.round(i + (9 + parity + s.stop) * width) - 1;
    if (end >= bits.length) break;
    const byte = pack(Array.from({ length: 8 }, (_, k) => center(8 - k)));
    const mismatch = parity && Array.from({ length: 9 }, (_, j) => center(j + 1))
      .reduce((a, b) => a ^ b, 0) !== Number(s.parity === 'O');
    const framing = !center(9 + parity) || (s.stop === 2 && !center(10 + parity));
    rows.push({ start: i, end, byte, field: 'DATA', text: hex(byte) + (byte >= 32 && byte < 127 ? ' · ' + String.fromCharCode(byte) : ''),
      status: framing ? 'FRAME!' : mismatch ? 'PARITY!' : 'OK' });
    i = end - 1;
  }
  return rows;
}

function i2c(data: number[], clk: number[]) {
  const packets: Packet[] = [];
  let recording = false, address = false, value = 0, count = 0, start = 0;
  for (let i = 1; i < data.length; i++) {
    if (clk[i] && clk[i - 1] && data[i] !== data[i - 1]) {
      if (data[i] && !recording) continue;
      packets.push({ start: i, end: i, field: data[i] ? 'STOP' : recording ? 'RESTART' : 'START', text: '', status: '' });
      recording = !data[i];
      address = true;
      value = count = 0;
      continue;
    }
    if (!recording || !clk[i] || clk[i - 1]) continue;
    if (!count) start = i;
    if (count++ < 8) { value = value * 2 + data[i]; continue; }
    packets.push({ start, end: i, field: address ? 'ADDR' : 'DATA',
      text: address ? hex(value >> 1) + (value & 1 ? ' R' : ' W') : hex(value), status: data[i] ? 'NACK' : 'ACK' });
    address = false;
    count = value = 0;
  }
  return packets;
}

function spi(data: number[], clk: number[], select: number[] | undefined, s: DecodeSettings) {
  const packets: Packet[] = [];
  const rising = s.mode === 0 || s.mode === 3;
  let start = 0;
  const word: number[] = [];
  for (let i = 1; i < data.length; i++) {
    if (select?.[i]) { word.length = 0; continue; }
    if (clk[i] === clk[i - 1] || !!clk[i] !== rising) continue;
    if (!word.length) start = i;
    word.push(data[i]);
    if (word.length !== s.bits) continue;
    packets.push({ start, end: i, field: 'DATA', text: hex(pack(s.lsb ? word.reverse() : word), Math.ceil(s.bits / 4)),
      status: select ? '/CS' : 'CLK' });
    word.length = 0;
  }
  return packets;
}

function rtu(bytes: Byte[], rate: number, s: DecodeSettings) {
  const rows: Packet[] = [];
  const charTime = (9 + Number(s.parity !== 'N') + s.stop) / s.baud;
  const gap = rate * (s.baud > 19200 ? 0.00175 : 3.5 * charTime);
  let start = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (i + 1 < bytes.length && bytes[i + 1].start - bytes[i].end - 1 < gap - 0.5) continue;
    const group = bytes.slice(start, i + 1);
    start = i + 1;
    if (group.length < 4) continue;
    let crc = 0xffff;
    for (const { byte } of group) {
      crc ^= byte;
      for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xa001 : 0);
    }
    rows.push({ start: group[0].start, end: group.at(-1)!.end, field: hex(group[0].byte) + ' · FC ' + hex(group[1].byte),
      text: group.slice(2, -2).map(b => hex(b.byte)).join(' '),
      status: group.some(b => b.status !== 'OK') ? 'UART!' : crc || group.length > 256 ? 'CRC!' : 'CRC OK' });
  }
  return rows;
}

// CAN 经典数据帧。采样点取每位的 70%，SOF 至 CRC 序列按位去填充。
function can(data: number[], width: number) {
  const packets: Packet[] = [];
  for (let start = 1; start < data.length - 45 * width; start++) {
    if (!data[start - 1] || data[start]) continue;
    const at = (n: number) => data[Math.floor(start + (n + 0.7) * width)];
    const bits: number[] = [];
    let last = -1, run = 0, n = 0, end = 0, header = 0, dlc = 0;
    for (; n < 164 && at(n) !== undefined; n++) {
      const value = at(n);
      run = value === last ? run + 1 : 1;
      last = value;
      if (run > 5) break;
      bits.push(value);
      if (run === 5) {
        if (at(n + 1) === value || at(n + 1) === undefined) break;
        last = at(++n);
        run = 1;
      }
      if (bits.length === 14) header = bits[13] ? 39 : 19;
      if (bits.length === header) {
        dlc = pack(bits.slice(-4));
        if (dlc > 8 || bits[0] || bits[header - 5] || bits[header === 39 ? 32 : 12]) break;
        end = header + dlc * 8 + 15;
      }
      if (bits.length !== end) continue;
      if (!at(n + 1) || !at(n + 3) || !Array.from({ length: 7 }, (_, j) => at(n + 4 + j)).every(Boolean)) break;
      let crc = 0;
      for (const bit of bits) {
        const feedback = (crc >> 14) ^ bit;
        crc = (crc << 1) & 0x7fff;
        if (feedback) crc ^= 0x4599;
      }
      const id = header === 39 ? [...bits.slice(1, 12), ...bits.slice(14, 32)] : bits.slice(1, 12);
      const finish = Math.min(data.length - 1, Math.floor(start + (n + 11) * width) - 1);
      packets.push({ start, end: finish, field: 'ID ' + hex(pack(id), header === 39 ? 8 : 3),
        text: Array.from({ length: dlc }, (_, i) => hex(pack(bits.slice(header + i * 8, header + (i + 1) * 8)))).join(' '),
        status: crc ? 'CRC!' : at(n + 2) ? 'CRC OK · NACK' : 'CRC OK · ACK' });
      start = finish;
      break;
    }
  }
  return packets;
}

function oneWire(bits: number[], rate: number) {
  const rows: Packet[] = [];
  const us = rate / 1e6;
  let reset = -Infinity, ready = false, first = 0, slot = -Infinity;
  const word: number[] = [];
  for (let i = 1; i < bits.length; i++) {
    if (bits[i] || !bits[i - 1]) continue;
    const start = i;
    while (i < bits.length && !bits[i]) i++;
    if (i === bits.length) break;
    const duration = (i - start) / us;
    if (duration >= 480) {
      word.length = 0;
      ready = false;
      reset = i;
      rows.push({ start, end: i, field: 'RESET', text: Math.round(duration) + ' µs', status: '' });
    } else if (!ready && (start - reset) / us <= 65 && duration >= 55 && duration <= 245) {
      rows.push({ start, end: i, field: 'PRESENCE', text: Math.round(duration) + ' µs', status: '' });
      ready = true;
    } else if (ready && (start - slot) / us >= 55) {
      slot = start;
      if (!word.length) first = start;
      word.push(bits[Math.round(start + 15 * us)]);
      if (word.length === 8 && i + 1 < bits.length && word.every(n => n !== undefined)) {
        rows.push({ start: first, end: i, field: 'DATA', text: hex(pack(word.reverse())), status: '' });
        word.length = 0;
      }
    }
  }
  return rows;
}

export function decodeWave(samples: Float64Array[], rate: number, s: DecodeSettings): Packet[] {
  const [source, clock, cs] = samples;
  if (!source?.length || !Number.isFinite(rate) || rate <= 0 || !Number.isFinite(s.threshold)
    || samples.some(data => data.length !== source.length || !data.every(Number.isFinite))) return [];
  const bits = (values: Float64Array) => Array.from(values, n => Number(n >= s.threshold));
  const data = bits(source).map(bit => s.invert ? 1 - bit : bit);
  if (s.protocol === 'SPI' || s.protocol === 'I²C') {
    if (!clock) return [];
    if (s.protocol === 'SPI' && (![8, 16, 24, 32].includes(s.bits) || ![0, 1, 2, 3].includes(s.mode))) return [];
    return s.protocol === 'I²C' ? i2c(data, bits(clock)) : spi(data, bits(clock), cs && bits(cs), s);
  }
  if (s.protocol === '1-Wire') return rate >= 2e6 ? oneWire(data, rate) : [];
  if (!Number.isFinite(s.baud) || s.baud <= 0 || rate / s.baud < 4) return [];
  if (s.protocol === 'CAN') return can(data, rate / s.baud);
  if (![1, 2].includes(s.stop)) return [];
  const bytes = uart(data, rate / s.baud, s);
  return s.protocol === 'Modbus RTU' ? rtu(bytes, rate, s) : bytes;
}
