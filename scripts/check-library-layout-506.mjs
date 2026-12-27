import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import test from 'node:test';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

test('管理与插件列表宽度不再独立限制为 1120px', async () => {
  const css = (await Promise.all(['styles.css', 'tools419.css'].map(file =>
    readFile(new URL('../src/' + file, import.meta.url), 'utf8')))).join('\n');
  assert.doesNotMatch(css, /\.(?:device-library|device-kind-tabs|hub-discover|installed-extensions|extension-manager-heading|extension-layout|extension-page)[^{]*\{[^}]*max-width:\s*1120px/);
  assert.doesNotMatch(css, /\.device-library > \.library-card\s*\{[^}]*width:\s*min\(100%, 360px\)/);
});

// 需明确指定已构建的单文件页面。独立配置目录，避免读写日常使用中的客户端或浏览器配置。
if (process.env.ZELOC_LAYOUT_CHECK_HTML) test('离线中英文管理与插件页面可随窗口重排', {timeout: 45000}, async () => {
  await mkdir('.labdeck-ai', { recursive: true });
  const profile = await mkdtemp(resolve('.labdeck-ai/library-width-'));
  const item = pathToFileURL(resolve(process.env.ZELOC_LAYOUT_CHECK_HTML)).href;
  const edge = spawn(process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', [
    '--headless', '--disable-gpu', '--no-first-run', '--disable-background-networking',
    '--remote-debugging-port=0', '--user-data-dir=' + profile, item,
  ], { windowsHide: true, stdio: 'ignore' });
  let socket;
  try {
    let port;
    for (let index = 0; index < 80 && !port; index++) {
      const info = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => null);
      if (info) port = info.trim().split(/\r?\n/)[0];
      else await delay(100);
    }
    assert.ok(port);
    const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    const page = targets.find(({ url, type }) => url.startsWith('file:') && type === 'page');
    assert.ok(page);
    socket = new WebSocket(page.webSocketDebuggerUrl);
    await once(socket, 'open');
    const requests = new Map();
    let requestId = 0;
    socket.addEventListener('message', ({ data }) => {
      const reply = JSON.parse(data);
      const pending = requests.get(reply.id);
      if (pending) {
        requests.delete(reply.id);
        reply.error ? pending.reject(reply.error) : pending.resolve(reply.result);
      }
    });
    function send(method, params) {
      return new Promise((resolve, reject) => {
        const id = ++requestId;
        requests.set(id, { resolve, reject });
        socket.send(JSON.stringify({ id, method, params }));
      });
    }
    async function evaluate(expression) {
      const reply = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      assert.equal(reply.exceptionDetails, undefined, reply.exceptionDetails?.exception?.description);
      return reply.result.value;
    }
    async function click(selector, text) {
      const found = await evaluate("(() => { const button = Array.from(document.querySelectorAll(" + JSON.stringify(selector) +
        ")).find(button => button.textContent.trim() === " + JSON.stringify(text) + "); button?.click(); return !!button; })()");
      assert.ok(found, text);
      await delay(100);
    }

    const tap = async selector => {
      await evaluate('document.querySelector(' + JSON.stringify(selector) + ').click()');
      await delay(100);
    };
    const resize = async width => {
      await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
      await delay(80);
    };
    const selectors = [
      '.library-page', '.page-heading', '.hub-nav', '.device-kind-tabs', '.library-card', '.library-connection',
      '.heading-actions', '.hub-discover', '.hub-discover .tool-fields', '.extension-layout', '.extension-details',
      '.extension-categories', '.extension-categories button', '.installed-extension', '.installed-extension-actions',
    ].join(',');
    const inspect = async (panel, card) => {
      for (const width of [1829, 1366, 1024, 768, 480, 360]) {
        await resize(width);
        const overflows = await evaluate("Array.from(document.querySelectorAll(" + JSON.stringify(selectors) +
          ")).filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>e.className)");
        assert.deepEqual(overflows, [], panel + ' @ ' + width);
        const box = selector => evaluate("document.querySelector(" + JSON.stringify(selector) + ").clientWidth");
        assert.ok(Math.abs(await box('.page-heading') - await box(panel)) <= 2, panel + ' 应与标题对齐');
        if (card) {
          const rows = await evaluate('Array.from(document.querySelectorAll(' + JSON.stringify(card) + '), e=>e.offsetTop)');
          assert.ok(rows.length >= 2);
          if (width === 1829) assert.equal(new Set(rows).size, 1);
          if (width <= 480) assert.equal(new Set(rows).size, rows.length);
        }
      }
    };
    for (let i = 0; i < 80 && !await evaluate("!!document.querySelector('.navigation')"); ++i) await delay(100);
    for (const english of [false, true]) {
      if (english) {
        await click('.navigation button', '设置');
        await click('.settings-pages button', '常规设置');
        await evaluate("(()=>{const s=document.querySelector('.appearance-language select');s.value='en';s.dispatchEvent(new Event('change',{bubbles:true}))})()");
        await tap('.settings-actions .button');
      }
      await click('.navigation button', english ? 'Manage' : '管理');
      await inspect('.device-library', '.device-library > article');
      await resize(1829);
      await tap('.device-kind-tabs:not(.hub-nav) button:nth-child(3)');
      assert.ok(await evaluate("document.querySelector('.library-card').clientWidth < 500"), '单台设备不应撑满页面');
      await tap('.hub-nav button:nth-child(2)');
      await inspect('.hub-discover');
      await click('.navigation button', english ? 'Plugins' : '插件');
      await inspect('.extension-layout', '.installed-extension');
    }
    await send('Browser.close').catch(() => {});
  } finally {
    socket?.close();
    edge.kill();
  }
});
