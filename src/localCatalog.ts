import { z } from 'zod';
import type { CatalogProfile } from './catalog';
import generatedCatalog from './catalog.generated.json';

export type LocalCatalogProfile = Omit<CatalogProfile, 'source' | 'replies'> & {
  source: 'local';
  referenceSource: 'tc' | 'dmm' | 'scopehal';
};
export type LocalCatalogImportResult = 'imported' | 'tooLarge' | 'invalid' | 'unreadable' | 'storage';

const storageKey = 'labdeck.v1.localCatalogReferences';
const maximumBytes = 2 * 1024 * 1024;
const printableCommand = z.string().min(1).max(512).refine((value) => value.trim().length > 0 && !/[\u0000-\u001f\u007f]/.test(value));
const caption = z.string().max(512);
const commandWithLabel = z.tuple([printableCommand, caption]);
const commandWithLine = z.tuple([printableCommand, caption, z.number().int().positive()]);
const reference = z.object({
  id: z.string().max(160).regex(/^(?:tc|dmm|scopehal):[^\u0000-\u001f\u007f]+$/),
  source: z.enum(['tc', 'dmm', 'scopehal']),
  file: caption.optional(),
  name: caption.trim().min(1),
  model: caption.optional(),
  vendor: caption.optional(),
  kind: z.enum(['dmm', 'supply', 'scope', 'generator', 'generic']),
  aliases: z.array(z.tuple([caption, caption])).max(150),
  connection: z.record(z.string().regex(/^[a-z][a-z0-9_]{0,31}$/i).refine((key) =>
    !['constructor', 'prototype'].includes(key)), z.array(caption).max(40)),
  commands: z.array(z.union([commandWithLine, commandWithLabel])).max(1200),
}).refine(({ id, source }) => id.startsWith(source + ':'));

const referenceIndex = z.array(reference).min(1).max(1000)
  .refine((items) => new Set(items.map(({ id }) => id.toLowerCase())).size === items.length);

function parseIndex(text: string) {
  return referenceIndex.safeParse(JSON.parse(text.replace(/^\uFEFF/, '')));
}

function displayReferences<Source extends 'local' | 'reference'>(items: z.infer<typeof referenceIndex>, source: Source) {
  return items.map((item) => ({
    ...item, id: source + ':' + item.id, source, referenceSource: item.source,
    aliases: item.aliases.filter(([name]) => name.trim()),
  }));
}

// 参考指令与型号提示独立于自动匹配和实机功能映射。
export const bundledCommandReferences = displayReferences(referenceIndex.parse(generatedCatalog), 'reference');
const bundledById = new Map(bundledCommandReferences.map((profile) =>
  [profile.id.slice('reference:'.length).toLowerCase(), profile]));

export function isBundledCommandCopy({ id, source: _source, ...profile }: LocalCatalogProfile) {
  const bundled = bundledById.get(id.slice('local:'.length).toLowerCase());
  if (!bundled) return false;
  const { id: _id, source: _bundledSource, ...reference } = bundled;
  return JSON.stringify(reference) === JSON.stringify(profile);
}

export function loadLocalReferences(): LocalCatalogProfile[] {
  try {
    const stored = localStorage.getItem(storageKey);
    if (!stored || stored.length > maximumBytes) return [];
    const parsed = parseIndex(stored);
    if (parsed.success) return displayReferences(parsed.data, 'local');
  } catch {
    // 资料仍可从原文件重新导入。
  }
  return [];
}

export async function readLocalReferenceFile(file: File): Promise<
  { result: 'imported'; references: LocalCatalogProfile[] } | { result: Exclude<LocalCatalogImportResult, 'imported'> }
> {
  if (file.size > maximumBytes) return { result: 'tooLarge' };

  let text: string;
  try { text = await file.text(); }
  catch { return { result: 'unreadable' }; }

  try {
    const parsed = parseIndex(text);
    if (!parsed.success) return { result: 'invalid' };
    try { localStorage.setItem(storageKey, JSON.stringify(parsed.data)); }
    catch { return { result: 'storage' }; }
    return { result: 'imported', references: displayReferences(parsed.data, 'local') };
  } catch {
    return { result: 'invalid' };
  }
}

export function removeLocalReferences() {
  try { localStorage.removeItem(storageKey); return true; }
  catch { return false; }
}
