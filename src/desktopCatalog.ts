import { z } from 'zod';
import { catalog, catalogModelKey, catalogVendorKey, normalizeModel } from './catalog';
import { browserProfiles, modelChoices, browseCommands, listingKind, referenceName, hasCommand } from './catalogBrowser';
import type { Device } from './model';
import sdk from './vendorSdk.generated.json';

const field = z.string().trim().min(1).max(256).optional();
export const catalogRequest = z.strictObject({
  type: z.literal('catalog'), action: z.enum(['models', 'commands', 'libraries', 'parse']),
  deviceId: field, vendor: field, model: field, listingId: field, query: field, command: field,
  kind: z.enum(['dmm', 'scope', 'generator', 'supply', 'generic']).optional(),
  offset: z.number().int().min(0).max(100000).optional(),
  limit: z.number().int().min(1).max(40).optional(), text: z.string().min(1).max(4096).optional(),
});
type Request = z.infer<typeof catalogRequest>;
let listings: ReturnType<typeof modelChoices> | undefined;

// 只返回内置资料，避免把本地导入文件、用户自建应答或实机地址带入返回值。
export function readCatalog(input: Request, devices: Device[], parse: (text: string) => Promise<unknown>) {
  const { action, offset = 0, limit = 12 } = input;
  const page = <T,>(items: T[]) => ({
    ok: true, total: items.length, offset, items: items.slice(offset, offset + limit),
  });
  if (action === 'parse') return input.text ? parse(input.text) : { ok: false, code: 'text_required' };
  const search = input.query?.toLowerCase() ?? '';
  if (action === 'libraries') {
    return page(sdk.packages.filter(p => [p.name, p.vendor, p.category, p.models, p.license].join(' ').toLowerCase().includes(search)));
  }
  const device = input.deviceId ? devices.find(d => d.id === input.deviceId) : undefined;
  if (input.deviceId && !device) return { ok: false, code: 'unknown_device' };
  const key = device && catalogModelKey(device);
  const command = input.command?.toLowerCase() ?? '';
  listings ??= modelChoices(browserProfiles(catalog, []));
  const matches = listings.filter(item =>
    (!input.listingId || item.id === input.listingId)
    && (!key || item.modelKey === key && listingKind(item.profile) !== 'series')
    && (!input.kind || item.profile.kind === input.kind)
    && (!input.vendor || item.vendorKey === catalogVendorKey(input.vendor))
    && (!input.model || item.modelSearch === normalizeModel(input.model))
    && (action !== 'models' || item.searchable.includes(search))
    && hasCommand(item, command));
  const describe = (item: typeof matches[number]) => ({
    listingId: item.id, name: item.name, kind: item.profile.kind, series: listingKind(item.profile) === 'series',
    sources: [...new Set([...item.profiles].map(p => referenceName(p) ?? p.source))],
  });
  if (action === 'models') return { ...page(matches.map(describe)), referenceOnly: true };
  if (matches.length !== 1) return { ok: false, code: matches.length ? 'select_model' : 'no_match',
    total: matches.length, choices: matches.slice(offset, offset + limit).map(describe) };
  const rows = browseCommands(matches[0]).filter(row => {
    const full = row.rows.flatMap(r => [r.command, r.label, r.parameters, r.response]).join(' ').toLowerCase();
    return full.includes(search) && full.includes(command);
  });
  const result = page(rows);
  return { ...result, ...describe(matches[0]), referenceOnly: true, items: result.items.map(row => ({
    command: row.command, query: row.isQuery, status: row.status, formatsDiffer: row.formatsDiffer,
    repliesDiffer: row.repliesDiffer, evidence: row.rows.map(r => ({
      source: referenceName(r.profile) ?? r.profile.source, file: r.profile.file, line: r.line,
      syntax: r.command, label: r.label, parameters: r.parameters, response: r.response,
    })),
  })) };
}
