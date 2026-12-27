// 在安装项目依赖后运行一次。发给插件作者的脚本仅需要 Node.js。
import {build} from 'esbuild';
import {readFile, mkdir, copyFile, writeFile} from 'node:fs/promises';
import {join, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const version = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version;
const out = join(root, '.packaging-cache', 'sdk-' + version);
await mkdir(out, {recursive: true});
const {metafile} = await build({
  stdin: { resolveDir:root, contents: `
    import * as extensions from './src/extensions';
    import * as lifecycle from './src/pluginLifecycle';
    import {runPluginCli} from './sdk/commands.mjs';
    await runPluginCli({...extensions, ...lifecycle});
  `},
  banner:{js:"import {createRequire} from 'node:module';const require=createRequire(import.meta.url);"},
  bundle:true, platform:'node', format:'esm', minify:true, metafile:true,
  define:{'process.env.NODE_ENV':'"production"'},
  outfile:join(out,'sdk/plugin.mjs'),
});
const licenses = {'@tauri-apps/api':['LICENSE-MIT','LICENSE-APACHE-2.0'],react:['LICENSE'],zod:['LICENSE']};
const files = ['server/zeloc-desktop.mjs','docs/desktop-skill/SKILL.md','src/driverExamples/utg1022x-sweep.json',
  'sdk/plugin-example/analysis.json','sdk/plugin-example/panel.json','docs/0.4.11-桌面通道.md',
  'docs/0.4.11-驱动包.md','docs/0.4.11-插件SDK.md','docs/0.4.7-AI与插件.md','sdk/README.md'];
const used = new Set(Object.keys(metafile.inputs).filter(k=>k.startsWith('node_modules/')).map(k=>
  k.split('/').slice(1,k.startsWith('node_modules/@') ? 3 : 2).join('/')));
for (const dep of used) {
  if (!Object.hasOwn(licenses,dep)) throw new Error('请核对依赖说明 ' + dep);
  for (const file of licenses[dep]) files.push('node_modules/'+dep+'/'+file);
}
for (const file of files) {
  const dest = join(out, file==='sdk/README.md'?'README.md':file.replace(/^node_modules\//,'licenses/'));
  await mkdir(dirname(dest),{recursive:true});
  await copyFile(join(root,file),dest);
}
await writeFile(join(out,'version.txt'),version+'\n');
console.log(out);
