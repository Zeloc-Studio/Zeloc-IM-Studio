import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (name, encoding = 'utf8') => readFileSync(new URL('../' + name, import.meta.url), encoding);
const maple = 'src/assets/fonts/MapleMono-NF-CN-Bold.woff2';
const main = read('src/main.tsx');

test('默认主题使用本地内置的 Maple Mono NF CN，方角缺少系统中文字体时也可回退', () => {
  const { fontsByCorner } = JSON.parse(read('src/defaultTheme.json')).palette;
  for (const key of ['chineseFont', 'latinFont', 'monoFont']) {
    assert.equal(fontsByCorner.rounded[key], 'Maple Mono NF CN');
  }
  assert.ok(main.includes('./bundledFonts.css'));
  const css = read('src/bundledFonts.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /font-family:\s*['"]Maple Mono NF CN['"]/);
  assert.ok(css.includes(maple.slice(4)));
  assert.doesNotMatch(css, /local\(|https?:|YaHei/i);
  assert.match(read('src/theme.css'), /--cjk-fonts:[^;]*Microsoft YaHei UI[^;]*Maple Mono NF CN/);
  const font = read(maple, null);
  assert.equal(font.toString('ascii', 0, 4), 'wOF2');
  assert.equal(font.readUInt32BE(8), font.length);
  // 更新字体时同步复核来源、许可与版本，避免把 Git LFS 指针或错误字形带入离线包。
  assert.equal(createHash('sha256').update(font).digest('hex'),
    '7b19494252f02e21bf289750ec834bc484aeb24ca4b905222c0de8f756b32718');
});

test('方角主题的拉丁和等宽字体离线导入，内置字体均保留完整许可', () => {
  for (const source of ['@fontsource-variable/inter', '@fontsource/ibm-plex-mono/400.css', '@fontsource/ibm-plex-mono/500.css']) {
    assert.ok(main.includes(source), source);
  }
  const notices = read('THIRD_PARTY_NOTICES.txt').replaceAll('\r\n', '\n');
  for (const name of ['Maple-Mono', 'Inter', 'IBM-Plex-Mono']) {
    const license = read('src/licenses/' + name + '.txt');
    assert.match(license, /Copyright/i);
    assert.match(license, /SIL OPEN FONT LICENSE Version 1\.1/i);
    assert.match(license, /DISCLAIMER/);
    assert.ok(notices.includes(license.trim().replace(/[ \t]*\r?\n/g, '\n')), name);
  }
});

// 由发布检查显式指定生产 HTML，普通单元测试不依赖工作区是否已构建。
if (process.env.ZELOC_FONT_CHECK_HTML) {
  test('单文件发行包内嵌默认中英文字体及等宽字体', () => {
    const html = readFileSync(process.env.ZELOC_FONT_CHECK_HTML, 'utf8');
    for (const path of [maple, 'node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2',
      ...[400, 500].map(weight => 'node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-' + weight + '-normal.woff2')]) {
      assert.ok(html.includes(read(path, null).toString('base64')), path);
    }
  });
}
