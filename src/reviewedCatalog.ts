import data from './reviewed.generated.json';
import { catalogModelKey, type CatalogProfile, type CommandEntry } from './catalog';
import { referenceStatus } from './commandReview';
import { isReadCommand } from './terminalSyntax';
import type { Kind } from './model';

type Model = { vendor: string; model: string; kind: Kind };
type Group = typeof data[number];
type Row = [string, string, number, string, string];
const byProfile = new WeakMap<CatalogProfile, Group>();
const exact = new Map<string, CatalogProfile[]>();
const cache = new WeakMap<Group, { commands: CommandEntry[]; rows: Row[] }>();

// 同页的多个型号共享命令表。参数与返回格式仅为资料，不填入模拟应答。
function contents(group: Group) {
  const hit = cache.get(group);
  if (hit) return hit;
  const rows: Row[] = JSON.parse(group.rows);
  const commands: CommandEntry[] = rows.map(([command, label, line]) => [command, label, line]);
  const value = { rows, commands };
  cache.set(group, value);
  return value;
}

export const reviewedModels: Model[] = [];
export const reviewedProfiles = data.flatMap((group, i) =>
  group.models.map(([vendor, model, type], j) => {
    const kind = type as Kind;
    const profile: CatalogProfile = {
      id: 'reference:reviewed:' + i + '/' + j, source: 'reference', vendor, model, kind,
      name: vendor + ' ' + model, file: group.ref, aliases: [],
      connection: { listing: [group.series ? 'series' : 'exact'] },
      get commands() { return contents(group).commands; },
    };
    byProfile.set(profile, group);
    const entry = { vendor, model, kind };
    const key = catalogModelKey(entry);
    if (!group.series && key.split(':').every(Boolean)) {
      if (!exact.has(key)) {
        reviewedModels.push(entry);
        exact.set(key, []);
      }
      exact.get(key)!.push(profile);
    }
    return profile;
  }));

export function reviewedInfo(profile: CatalogProfile) {
  return byProfile.get(profile);
}

export function reviewedRow(profile: CatalogProfile, index: number) {
  const group = reviewedInfo(profile);
  const row = group && contents(group).rows[index];
  return { parameters: row?.[3] ?? '', response: row?.[4] ?? '' };
}

export function reviewedFor(model: Model) {
  return exact.get(catalogModelKey(model)) ?? [];
}

export function reviewedSuggestions(model: Model) {
  return reviewedFor(model).flatMap(profile => profile.commands
    .filter(([command, , line]) => !/[<>{}]/.test(command) && isReadCommand(command) && referenceStatus(command, profile, line) === 'reference')
    .map(([value, description]) => ({ value, description })));
}
