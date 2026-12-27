import type { MessageKey } from './i18n';
import type { AiRun } from './workflowData';
import type { RunStatus } from './workflowRunner';

export const defaultAiPort = 4177;
export const aiUiResponseKey = 'aiUiResponse';

export function isAiPreview() {
  return document.querySelector('meta[name="labdeck-ai"][content="simulation"]') !== null;
}

export function aiPreviewUrl(follow: boolean) {
  return 'http://127.0.0.1:' + defaultAiPort + '/#ui=' + (follow ? 'follow' : 'background');
}

export function previewUiResponse(hash: string) {
  if (hash === '#ui=follow') return true;
  if (hash === '#ui=background') return false;
  return undefined;
}

export type AiConnectionStatus = {
  mode: 'simulation';
  lastClientActivityAt: number | null;
};

export type AiRunItem = { runId: string; template?: MessageKey; started: number; status: RunStatus };
export type AiRunSnapshot = { runs: AiRunItem[]; selected?: AiRun };
