import { build } from 'esbuild';
import { mkdir, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const base = new URL('../', import.meta.url);
const { outputFiles } = await build({
  stdin: { contents: `
    export { physicalCommandKind } from './src/terminalScriptModel.ts';
    export { hasUnresolvedTemplate, replyKey } from './src/terminalSyntax.ts';
    export { instrumentIdentityDetails } from './src/instrumentIdentity.ts';
    export { generatorReadback } from './src/physicalSignals.ts';
    export { readConfiguredMeter } from './src/physicalMeterControls.ts';
    export { simulateQuery } from './src/engine.ts';
    export * from './src/catalog.ts';
    export * from './src/catalogEvidence.ts';
    export { referenceStatus } from './src/commandReview.ts';
    export * from './src/localCatalog.ts';
    export * from './src/modelReferences.ts';
  `, resolveDir: fileURLToPath(base) },
  bundle: true, platform: 'node', format: 'esm', write: false, loader: { '.png': 'dataurl' },
});
export const api = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
const { catalog, bundledCommandReferences, bundledReferences, catalogModels, catalogModelKey, profileRows, referenceStatus } = api;
export const profiles = [...catalog, ...bundledCommandReferences, ...bundledReferences];

export async function audit() {
  const summary = { profiles: profiles.length, withCommands: 0, raw: 0, template: 0, chain: 0, review: 0, reference: 0,
    expanded: 0, unscoped: 0, distinct: 0, repeated: 0, crossProfile: 0, differentLabels: 0, differentReplies: 0 };
  const expanded = [];
  const groups = new Map();
  for (const profile of profiles) {
    const rows = profileRows(profile);
    if (rows.length) summary.withCommands++;
    summary.raw += rows.length;
    for (const row of rows) summary[referenceStatus(row.command, profile, row.line)]++;
    const scopes = new Set();
    for (const { kind, vendor, model } of catalogModels([profile])) {
      const scope = catalogModelKey({ kind, vendor, model });
      if (scopes.has(scope)) continue;
      scopes.add(scope);
      const known = scope.split(':').every(Boolean);
      if (!known) summary.unscoped += rows.length;
      for (const { key, command, label, line, responses } of rows) {
        const id = JSON.stringify([known ? scope : [profile.id, scope], key]);
        if (!groups.has(id)) groups.set(id, []);
        groups.get(id).push(expanded.length);
        expanded.push({ kind, vendor, model, profileId: profile.id, file: profile.file, line, command, label, responses,
          status: referenceStatus(command, profile, line) });
      }
    }
  }
  const duplicates = [];
  summary.expanded = expanded.length;
  summary.distinct = groups.size;
  for (const indexes of groups.values()) {
    if (indexes.length < 2) continue;
    const rows = indexes.map(i => expanded[i]);
    summary.repeated++;
    if (new Set(rows.map(r => r.profileId)).size > 1) summary.crossProfile++;
    if (new Set(rows.map(r => r.label).filter(Boolean)).size > 1) summary.differentLabels++;
    if (new Set(rows.flatMap(r => r.responses)).size > 1) summary.differentReplies++;
    duplicates.push(indexes);
  }
  await mkdir(new URL('.labdeck-ai/', base), { recursive: true });
  await writeFile(new URL('.labdeck-ai/catalog-rows.json', base), JSON.stringify(expanded));
  // 归档仅存来源行号和判定，不重复分发第三方描述或应答。
  const rows = expanded.map(({ label, responses, ...row }) => ({ ...row, replies: responses.length }));
  await writeFile(new URL('docs/命令库审查-内置明细.json.gz', base), gzipSync(JSON.stringify({ summary, rows, duplicates })));
  console.log(summary);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await audit();
