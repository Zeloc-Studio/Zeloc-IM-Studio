import { z } from 'zod';
import { draftSchema, templateSchema } from './aiWorkflowDraft';
import { channelNames } from './deviceChannels';
import { themeIds } from './appearance';
import { deviceConfigSchema, widgetConfigSchema, workflowConfigSchema } from './configTransfer';
import { measurements, waves } from './instrumentSettings';
import { outputLimits } from './model';
import { panelSections } from './devicePanelLayout';
import { widgetTypeKeys } from './workbench';

const id = z.string().min(1).max(256).refine((value) => !['__proto__', 'constructor', 'prototype'].includes(value));
const channel = z.enum(channelNames);
const readingSource = z.strictObject({ deviceId: id, field: z.string().min(1).max(40), channel: z.string().trim().min(1).max(256).optional() });
const name = z.string().trim().min(1).max(120);
const page = z.enum(['devices', 'workspace', 'workflow', 'instruments', 'records', 'plugins', 'settings']);
const display = z.enum(['vfd', 'matrix', 'oled', 'nixie']);
const revision = z.string().min(1).max(96).describe('Copy the revision of the affected resource from app_read.');

export const appReadSchema = z.strictObject({
  scope: z.enum(['overview', 'device', 'workbench', 'workflow', 'workflowCatalog', 'workflowDraft', 'workflowRun', 'record', 'settings']).default('overview'),
  id: id.optional().describe('Required for device, workbench, workflow and record. Optional for workflowRun to look up the stored result.'),
  draft: draftSchema.optional().describe('Only for workflowDraft. Provide a workflow, template, or read an existing ID. Edits and steps return an unsaved preview.'),
  datasetId: z.string().min(1).max(512).optional().describe('For a workflow run or record, return rows from the listed dataset with this ID.'),
  offset: z.number().int().min(0).max(10_000_000).default(0),
  limit: z.number().int().min(1).max(200).default(50),
});

export const navigateRequest = z.strictObject({ type: z.literal('navigate'), page, id: id.optional(), widgetId: id.optional(), nodeId: id.optional(), results: z.boolean().optional() });

export const appActionSchema = z.discriminatedUnion('type', [
  navigateRequest,
  z.strictObject({ type: z.literal('device.add'), profile: deviceConfigSchema }),
  z.strictObject({ type: z.literal('device.profile'), id, revision, profile: deviceConfigSchema }),
  z.strictObject({ type: z.literal('device.setting'), id, revision, channel: channel.default('CH1'),
    patch: z.strictObject({
      mode: z.enum(Object.keys(measurements) as [keyof typeof measurements, ...(keyof typeof measurements)[]]).optional(),
      range: z.union([z.number().positive(), z.literal('auto')]).optional(),
      inputImpedance: z.enum(['auto', '10M']).optional(),
      nplc: z.number().min(0.01).max(100).optional(), autoZero: z.boolean().optional(),
      voltage: z.number().min(0).max(outputLimits.supply.voltage).optional(),
      limit: z.number().min(0).max(outputLimits.supply.current).optional(), output: z.boolean().optional(),
      frequency: z.number().min(0).max(outputLimits.generator.frequency).optional().describe('Frequency in kHz.'),
      amplitude: z.number().min(0).max(outputLimits.generator.amplitude).optional(), wave: z.enum(waves).optional(),
      offset: z.number().min(-outputLimits.generator.offset).max(outputLimits.generator.offset).optional(),
      phase: z.number().min(0).max(outputLimits.generator.phase).optional(),
    }).refine((patch) => Object.keys(patch).length > 0) }),
  z.strictObject({ type: z.literal('device.scope'), id, revision,
    patch: z.strictObject({ scale: z.number().min(0.05).max(1).optional().describe('Horizontal scale in ms/div.'),
      trigger: z.enum(['AUTO', 'NORM', 'SINGLE']).optional(), triggerSource: channel.optional(), channel: channel.optional(),
      enabled: z.boolean().optional(), verticalScale: z.number().min(0.5).max(5).optional() }).refine((patch) => {
      const channelChange = patch.enabled !== undefined || patch.verticalScale !== undefined;
      return channelChange === (patch.channel !== undefined) && Object.keys(patch).length > 0;
    }) }),
  z.strictObject({ type: z.literal('device.panel'), id, revision, display: display.nullable().optional(), compact: z.boolean().optional(),
    order: z.array(z.enum(Object.keys(panelSections) as [keyof typeof panelSections, ...(keyof typeof panelSections)[]])).max(12).optional(),
    hidden: z.array(z.enum(Object.keys(panelSections) as [keyof typeof panelSections, ...(keyof typeof panelSections)[]])).max(12).optional() }),
  z.strictObject({ type: z.literal('device.command'), id, revision, command: z.string().trim().min(1).max(512) }),
  z.strictObject({ type: z.literal('workbench.add'), name: name.optional() }),
  z.strictObject({ type: z.literal('workbench.configure'), id, revision, name: name.optional(), deviceIds: z.array(id).max(500).nullable().optional() }),
  z.strictObject({ type: z.literal('widget.add'), id, revision, widgetType: z.enum(widgetTypeKeys), source: readingSource.optional() }),
  z.strictObject({ type: z.literal('widget.update'), id, revision, widgetId: id,
    patch: widgetConfigSchema.omit({ id: true, type: true }).partial().extend({
      source: readingSource.nullable().optional(),
      secondarySource: readingSource.nullable().optional(),
      commandDeviceId: id.nullable().optional(),
    }).strict() }),
  z.strictObject({ type: z.literal('widget.remove'), id, revision, widgetId: id }),
  z.strictObject({ type: z.literal('recording.start'), id, revision, recordingRevision: revision }),
  z.strictObject({ type: z.literal('recording.stop'), id, revision }),
  z.strictObject({ type: z.literal('workflow.add'), name: name.optional(), template: templateSchema.optional(), workflow: workflowConfigSchema.optional() }),
  z.strictObject({ type: z.literal('workflow.update'), id, revision, workflow: workflowConfigSchema }),
  z.strictObject({ type: z.literal('workflow.start'), id, revision, runRevision: revision, debug: z.boolean().optional() }),
  z.strictObject({ type: z.literal('workflow.control'), id, revision, control: z.enum(['stop', 'resume', 'step']) }),
  z.strictObject({ type: z.literal('settings.update'), revision,
    theme: z.enum(themeIds).optional(), themeId: id.optional(), language: z.enum(['zh-CN', 'en']).optional(),
    buttonSound: z.enum(['off', 'soft', 'mechanical', 'electronic']).optional() }),
  z.strictObject({ type: z.literal('settings.chart'), revision, key: id,
    style: z.strictObject({ render: z.enum(['vector', 'points']).optional(), sinc: z.boolean().optional(), mask: z.boolean().optional() }) }),
  z.strictObject({ type: z.literal('plugin.enable'), id, revision, enabled: z.boolean() }),
]);

export type AppRead = z.infer<typeof appReadSchema>;
export type AppAction = z.infer<typeof appActionSchema>;
export type AppRequest = { read: AppRead } | { action: AppAction };
export type AppReply = { ok: true; data: Record<string, unknown> } |
  { ok: false; code: string; message: string; currentRevision?: string; details?: Record<string, unknown> };
export type AppJob = { id: string; deadline: number; request: AppRequest };
export type AppReceipt = { id: string; reply: AppReply };
export type AppBridgeTick = { client: string; enabled: boolean; simulation: boolean; receipt?: AppReceipt };
export type AppBridgeResponse = { state: 'off' | 'ready' | 'occupied' | 'suspended'; job?: AppJob };

export function appError(code: string, message: string): Extract<AppReply, { ok: false }> {
  return { ok: false, code, message };
}
