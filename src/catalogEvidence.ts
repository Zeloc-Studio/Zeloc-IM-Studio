import { reviewedInfo, reviewedRow } from './reviewedCatalog';
import { referenceStatus } from './commandReview';
import { catalogModelKey, catalogModels, type CatalogProfile } from './catalog';
import { isBundledReference } from './modelReferences';
import { commandKey, isReadCommand, replyKey } from './terminalSyntax';

// 仅比较同型号的资料，不通过这个索引生成快捷指令、连接设置或面板控制。
export function evidenceIndex(profiles: CatalogProfile[]) {
  const groups = new Map<string, Set<CatalogProfile>>();
  for (const profile of profiles) {
    if (profile.connection.listing?.[0] === 'series' ||
      (isBundledReference(profile) && profile.documentation.listing === 'series')) continue;
    for (const entry of catalogModels([profile])) {
      const key = catalogModelKey(entry);
      if (key.split(':').some(part => !part)) continue;
      let group = groups.get(key);
      if (!group) groups.set(key, group = new Set());
      group.add(profile);
    }
  }
  return groups;
}

export function profileRows(profile: CatalogProfile) {
  const responses = new Map<string, Set<string>>();
  for (const reply of profile.replies ?? []) {
    const id = replyKey(reply.command);
    if (!responses.has(id)) responses.set(id, new Set());
    responses.get(id)!.add(reply.response);
  }
  return profile.commands.map(([text, label, line], index) => {
    const command = text.trim();
    return { ...reviewedRow(profile, index), profile, command, label: label.trim(), line, key: commandKey(command),
      responses: [...(responses.get(replyKey(command)) ?? [])] };
  });
}

// 保留所选定义的原始指令和参数，其他来源仅作为旁证，不引入别的写操作。
export function compareCommands(selected: CatalogProfile, peers?: Set<CatalogProfile>, browse = false) {
  const groups = new Map<string, ReturnType<typeof profileRows>>();
  for (const row of profileRows(selected)) {
    if (!row.key) continue;
    if (!groups.has(row.key)) groups.set(row.key, []);
    groups.get(row.key)!.push(row);
  }
  for (const other of peers ?? []) {
    if (other === selected) continue;
    for (const row of profileRows(other)) {
      // 仅在浏览模式下取并集，既有定义的对照模式仍只返回自身命令。
      if (browse && row.key && !groups.has(row.key)) groups.set(row.key, []);
      groups.get(row.key)?.push(row);
    }
  }
  return Array.from(groups, ([key, rows]) => {
    const { command, line, profile } = rows[0];
    const captions = new Set(rows.map(row => row.label).filter(Boolean));
    const responses = new Set(rows.flatMap(row => row.responses));
    return { key, command, line, rows, isQuery: isReadCommand(command) || Boolean(reviewedInfo(profile) && /^\S+\?(?:\s|$)/.test(command)),
      status: reviewedInfo(profile) && /<[^<>]+>|\{\{[^{}]+\}\}/.test(command)
        ? 'template' : referenceStatus(command, profile, line),
      formatsDiffer: ['parameters', 'response'].some(field =>
        new Set(rows.map(row => field === 'response' ? row.response : row.parameters).filter(Boolean)).size > 1),
      caption: rows.find(row => (browse || row.profile === selected) && row.label)?.label,
      descriptionsDiffer: captions.size > 1, repliesDiffer: responses.size > 1 };
  });
}
