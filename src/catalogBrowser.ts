import { brandSearch, modelTitle } from './brandNames';
import { catalog, catalogModelKey, catalogModels, catalogSourceGroup, catalogVendorKey, normalizeModel, type CatalogProfile } from './catalog';
import { bundledCommandReferences, isBundledCommandCopy, type LocalCatalogProfile } from './localCatalog';
import { bundledReferences, isBundledReference } from './modelReferences';
import { reviewedProfiles, reviewedInfo, reviewedRow } from './reviewedCatalog';
import { compareCommands } from './catalogEvidence';

const referenceNames = {
  tc: 'TestController',
  dmm: 'DMM PC-TOOL',
  scopehal: 'scopehal',
};
export function referenceName(profile: CatalogProfile) {
  const info = reviewedInfo(profile);
  if (info) return info.source;
  if (isBundledReference(profile)) return profile.documentation.source;
  if (profile.referenceSource) return referenceNames[profile.referenceSource];
  return profile.source === 'mit' ? 'TC-Drivers (MIT)' : undefined;
}
const bundledListings = new Map(bundledReferences.map((profile) =>
  [profile.documentation.url + '\n' + profile.name, profile]));

function isBundledListingCopy(profile: LocalCatalogProfile) {
  if (profile.referenceSource !== 'scopehal' || profile.commands.length || profile.aliases.length) return false;
  const bundled = bundledListings.get(profile.file + '\n' + profile.name);
  if (!bundled || bundled.kind !== profile.kind || bundled.vendor !== profile.vendor || bundled.model !== profile.model) return false;
  const metadata = { ...bundled.connection, listing: [bundled.documentation.listing] };
  return JSON.stringify(Object.entries(metadata).sort()) === JSON.stringify(Object.entries(profile.connection).sort());
}

const licensedProfiles = new Map(catalog.filter(({ source }) => source === 'mit').map((profile) => [profile.id, profile]));
const bundledCommands = bundledCommandReferences.filter((reference) => {
  const licensed = licensedProfiles.get(reference.id.slice('reference:'.length));
  return !licensed || licensed.kind !== reference.kind
    || licensed.name !== reference.name || JSON.stringify(licensed.aliases) !== JSON.stringify(reference.aliases)
    || JSON.stringify(licensed.connection) !== JSON.stringify(reference.connection)
    || licensed.commands.length !== reference.commands.length
    || licensed.commands.some(([command, label], index) =>
      command !== reference.commands[index][0] || label !== reference.commands[index][1]);
});
export type ModelChoice = { id: string; name: string; title: string; profile: CatalogProfile; alias: number; searchable: string; vendorKey: string; modelKey: string; modelSearch: string };

function choicesFor(profile: CatalogProfile): ModelChoice[] {
  const models = catalogModels([profile]);
  const reference = referenceName(profile);
  const choices = profile.aliases.flatMap(([name, identity], alias) => name.trim()
    ? [{ id: profile.id + '/' + alias, name, title: modelTitle(name, models[alias].vendor), profile, alias,
        searchable: [name, identity, brandSearch(models[alias].vendor), models[alias].model, profile.name, profile.file, reference].join(' ').normalize('NFKC').toLowerCase(),
        vendorKey: catalogVendorKey(models[alias].vendor), modelKey: catalogModelKey(models[alias]), modelSearch: normalizeModel(models[alias].model) }]
    : []);
  if (choices.length) return choices;
  return [{ id: profile.id + '/-1', name: profile.name, title: modelTitle(profile.name, models[0]?.vendor), profile, alias: -1,
    searchable: [profile.name, brandSearch(models[0]?.vendor), profile.categoryName, reviewedInfo(profile)?.subtype, profile.file, profile.model, reference].join(' ').normalize('NFKC').toLowerCase(),
    vendorKey: catalogVendorKey(models[0]?.vendor ?? ''), modelKey: models[0] ? catalogModelKey(models[0]) : '',
    modelSearch: normalizeModel(models[0]?.model ?? '') }];
}

export function listingKind(profile: CatalogProfile) {
  if (reviewedInfo(profile)) return profile.connection.listing[0];
  if (isBundledReference(profile)) return profile.documentation.listing;
  if (referenceName(profile) === 'scopehal') return profile.connection.listing?.[0];
}

export function browserProfiles(definitions: CatalogProfile[], local: LocalCatalogProfile[]) {
  return [...definitions, ...bundledCommands, ...bundledReferences, ...reviewedProfiles,
    ...local.filter(p => !isBundledCommandCopy(p) && !isBundledListingCopy(p))];
}

export type Listing = ModelChoice & { profiles: Set<CatalogProfile> };

// 仅将精确匹配的内置资料合并。不同插件和用户定义有独立的编辑、模拟及绑定语义。
export function modelChoices(profiles: CatalogProfile[], target?: string) {
  const map = new Map<string, Listing>();
  for (const profile of profiles) {
    const entries = choicesFor(profile);
    const exact = target && entries.find(entry => entry.modelKey === target);
    for (const item of exact ? [exact] : entries) {
      const merge = catalogSourceGroup(profile.source) === 'builtin' && listingKind(profile) !== 'series'
        && item.modelKey.split(':').length === 3 && item.modelKey.split(':').every(Boolean);
      const key = merge ? 'model/' + item.modelKey : item.id;
      const found = map.get(key);
      if (!found) map.set(key, { ...item, profiles: new Set([profile]) });
      else {
        found.profiles.add(profile);
        found.searchable += ' ' + item.searchable;
      }
    }
  }
  return [...map.values()];
}

const searchCache = new WeakMap<CatalogProfile['commands'], string[]>();
export function hasCommand(item: Listing, text: string) {
  if (!text) return true;
  for (const profile of item.profiles) {
    const commands = profile.commands;
    let index = searchCache.get(commands);
    if (!index) {
      index = commands.map(([command, label], i) => {
        const { parameters, response } = reviewedRow(profile, i);
        return [command, label, parameters, response].join(' ').toLowerCase();
      });
      searchCache.set(commands, index);
    }
    if (index.some(row => row.includes(text))) return true;
  }
  return false;
}

export function browseCommands(item: Listing) {
  return compareCommands(item.profile, item.profiles, true);
}
