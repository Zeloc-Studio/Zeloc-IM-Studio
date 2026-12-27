import scopehalModels from '../docs/scopehal-models-0.3.json';
import benchmeshConnections from './benchmesh.connections.json';
import benchmeshModels from './benchmesh.models.json';
import benchmeshCommands from './benchmesh.commands.json';
import { catalogModelKey, catalogModels } from './catalog';
import type { CatalogProfile, CommandEntry } from './catalog';
import type { Device, Kind } from './model';

type ModelReference = {
  vendor: string;
  model: string;
  kind: Kind;
  source: string;
  listing: 'exact' | 'series';
  note?: string;
};

export type ReferenceProfile = CatalogProfile & {
  source: 'reference';
  vendor: string;
  model: string;
  documentation: { source: string; url: string; listing: ModelReference['listing'] };
};

const scopehalReferences = (scopehalModels as ModelReference[]).map((item): ReferenceProfile => ({
  id: 'reference:scopehal:' + encodeURIComponent(item.vendor + '/' + item.model),
  source: 'reference',
  name: item.vendor + ' ' + item.model,
  vendor: item.vendor,
  model: item.model,
  kind: item.kind,
  documentation: { source: 'scopehal', url: item.source, listing: item.listing },
  aliases: [],
  connection: item.note ? { notes: [item.note] } : {},
  commands: [],
}));

type BenchMeshModel = Pick<ModelReference, 'vendor' | 'model' | 'kind'>;
type BenchMeshListing = BenchMeshModel & { url: string };
type BenchMeshDefinition = BenchMeshModel & { id: string; file: string; commands: CommandEntry[] };

const benchmeshSource = 'https://github.com/BenchMesh/benchmesh/blob/8261cb84f96b29165c24b21abdc5e6b30c24a427/';
const benchmeshListings = new Map((benchmeshModels as BenchMeshListing[]).map((item) =>
  [benchmeshFamilyKey(item, item.url.split('/').at(-2)!), item]));
const benchmeshDefinitions = benchmeshCommands as unknown as BenchMeshDefinition[];
const connections: Record<string, CatalogProfile['connection']> = benchmeshConnections;
const benchmeshReferences = new Map<string, ReferenceProfile>();

function benchmeshFamilyKey(model: BenchMeshModel, family: string) {
  return [family, model.kind, model.model].join(':');
}

function addBenchMeshReference({ vendor, model, kind }: BenchMeshModel, url: string, definition?: BenchMeshDefinition) {
  const key = catalogModelKey({ vendor, model, kind });
  benchmeshReferences.set(key, {
    id: 'reference:benchmesh:' + encodeURIComponent(key),
    source: 'reference',
    name: vendor + ' ' + model,
    vendor, model, kind,
    documentation: { source: 'BenchMesh', url, listing: 'exact' },
    file: definition?.file,
    aliases: [],
    connection: definition ? connections[definition.id] ?? {} : {},
    commands: definition?.commands ?? [],
  });
}
for (const definition of benchmeshDefinitions) {
  const family = definition.file.split('/').at(-1)!.replace(/\.yaml$/, '');
  const key = benchmeshFamilyKey(definition, family);
  const listing = benchmeshListings.get(key);
  addBenchMeshReference(listing ?? definition, listing?.url ?? benchmeshSource + definition.file, definition);
  benchmeshListings.delete(key);
}
for (const listing of benchmeshListings.values()) addBenchMeshReference(listing, listing.url);

export const bundledReferences = [...scopehalReferences, ...benchmeshReferences.values()];
const exactModelReferences = bundledReferences.filter(({ documentation }) => documentation.listing === 'exact');
export const exactReferenceByModel = new Map<string, ReferenceProfile>();
for (const reference of exactModelReferences) {
  const key = catalogModelKey(reference);
  if (!exactReferenceByModel.has(key)) exactReferenceByModel.set(key, reference);
}
export const referenceModelSuggestions = catalogModels(Array.from(exactReferenceByModel.values()));

export function benchmeshReferenceFor(device: Pick<Device, 'vendor' | 'model' | 'kind'>) {
  return benchmeshReferences.get(catalogModelKey(device));
}

export function isBundledReference(profile: CatalogProfile): profile is ReferenceProfile {
  return profile.source === 'reference' && 'documentation' in profile;
}
