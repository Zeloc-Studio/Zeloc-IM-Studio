import { readFile, stat, writeFile } from 'node:fs/promises';

// 仓库入口和独立工具包共享命令实现，校验规则由应用模块提供。
export async function runPluginCli(api) {
  const { extensionExample, extensionKinds, extensionContributions, analysisExample, readExtension,
    pluginDiff, pluginScope, tryAlgorithm, planPlugin } = api;

  function checked(data) {
    const result = readExtension(data);
    if (!result.manifest) throw new Error('清单错误 · ' + result.path);
    return result.manifest;
  }

  async function load(file) {
    if (!file || (await stat(file)).size > 1024 * 1024) throw new Error('请提供不超过 1 MiB 的 JSON 文件');
    return checked(JSON.parse((await readFile(file,'utf8')).replace(/^\uFEFF/,'')));
  }

  async function run(action, first, second, third) {
    if (action === 'create') {
      if (![...extensionKinds, 'analysis'].includes(first)) throw new Error('请选择 widget、workflow、panel、instrument 或 analysis');
      const manifest = checked(first === 'analysis' ? analysisExample : JSON.parse(extensionExample(first)));
      if (!second) return manifest;
      await writeFile(second,JSON.stringify(manifest,null,2) + '\n',{flag:'wx'});
      return {created:second};
    }
    if (action === 'check') {
      const m = await load(first);
      return {id:m.id, version:m.version, valid:true, contributions:extensionContributions(m).map(x=>({
        id:x.id, type:x.contribution.type, scope:pluginScope(x),
      }))};
    }
    if (action === 'diff') {
      const before = await load(first), after = await load(second);
      if (before.id !== after.id) throw new Error('插件 ID 不同');
      const plan = planPlugin([{manifest:before, enabled:true}],after);
      if (plan.error) throw new Error(plan.error);
      return pluginDiff(after,before).map(({item,status,previous})=>({
        id:item.id, status, previous:previous && pluginScope(previous), scope:status==='removed'?undefined:pluginScope(item),
      }));
    }
    if (action === 'test') {
      const m = await load(first);
      const item = extensionContributions(m).find(item => item.id === second || item.id === m.id + ':' + second);
      if (!item) throw new Error('未找到算法');
      const samples = JSON.parse(third);
      if (!Array.isArray(samples)) throw new Error('请传入数值数组');
      const result = tryAlgorithm(item, samples);
      if (!result) throw new Error('仅支持标量或序列数学节点');
      return {id:item.id, samples, result};
    }
    throw new Error('用法 node sdk/plugin.mjs create 类型 [新文件] | check 文件 | diff 旧文件 新文件 | test 文件 算法ID "[1,2,3]"');
  }

  try {
    console.log(JSON.stringify(await run(...process.argv.slice(2)), null, 2));
  } catch (error) {
    console.error(JSON.stringify({ valid:false, error:error.message }));
    process.exitCode = 1;
  }
}
