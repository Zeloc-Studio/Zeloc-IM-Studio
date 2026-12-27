#!/usr/bin/env node
// 使用应用自身的字段校验与数学解释器。只打包仓库内固定模块，插件始终按 JSON 读取。
import { runPluginCli } from './commands.mjs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../', import.meta.url));
const { outputFiles } = await build({
  stdin: { resolveDir: root, contents: "export * from './src/extensions';export * from './src/pluginLifecycle';" },
  bundle: true, platform: 'node', format: 'cjs', write: false,
});
const mod = {};
Function('module','require',outputFiles[0].text)(mod, createRequire(import.meta.url));
await runPluginCli(mod.exports);
