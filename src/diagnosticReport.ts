import { isTauri } from '@tauri-apps/api/core';
import { eventLogChannel, shareableEvent } from './eventLog';
import type { BenchEvent } from './model';
import type { Language } from './i18n';

declare const __APP_VERSION__: string;

export const reportEventLimit = 300;

export function diagnosticReport(events: BenchEvent[], description: string, simulation: boolean, language: Language, now = Date.now()) {
  const system = navigator.userAgent;
  const platform = /Windows/.test(system) ? 'Windows' : /Android/.test(system) ? 'Android'
    : /iPhone|iPad|iPod/.test(system) ? 'iOS' : /Macintosh/.test(system) ? 'macOS' : /Linux/.test(system) ? 'Linux' : 'other';
  const channels = { app: 0, instrument: 0, ui: 0, workflow: 0 };
  for (const event of events) channels[eventLogChannel(event)] += 1;
  return JSON.stringify({
    format: 'zeloc.diagnostic-report',
    version: 2,
    appVersion: __APP_VERSION__,
    generatedAt: new Date(now).toISOString(),
    environment: { platform, application: isTauri() ? 'desktop' : 'browser', simulation, language },
    description: description.trim(),
    included: Math.min(events.length, reportEventLimit),
    matched: events.length,
    channels,
    events: events.slice(0, reportEventLimit).map((event) => {
      const { time, ...safe } = shareableEvent(event);
      return { time: new Date(time).toISOString(), ...safe };
    }),
  }, null, 2);
}
