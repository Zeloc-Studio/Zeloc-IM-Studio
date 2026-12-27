import chains from './catalogChains.json';
import cautions from './catalogCautions.json';
import type { CatalogProfile } from './catalog';
import { physicalCommandKind } from './terminalScriptModel';
import { commandKey, hasUnresolvedTemplate } from './terminalSyntax';

const chainLines: Record<'reference' | 'mit', Record<string, number[]>> = chains;

export function referenceStatus(value: string, profile?: CatalogProfile, line?: number) {
  if (profile?.model && cautions.some(item => item.file === profile.file && item.models.includes(profile.model!)
    && commandKey(value) === commandKey(item.command))) return 'review';
  if (hasUnresolvedTemplate(value)) return 'template';
  // 保守处理整行，避免把相对路径、前置设置或等待后的单个片段当作独立指令。
  if (line && profile && (profile.source === 'reference' || profile.source === 'mit') &&
    chainLines[profile.source][profile.id.replace(/^reference:/, '')]?.includes(line)) return 'chain';
  if (!physicalCommandKind(value) || /^this command\b/i.test(value)) return 'review';
  if ((profile?.referenceSource === 'tc' || profile?.source === 'mit') &&
    (/^(?:tx(?:rx)?\d*|holdingL?)\??(?:\s|$)/i.test(value) ||
      profile.connection.driver?.some(name => /^modbus/i.test(name)))) return 'review';
  return 'reference';
}
