import { useEffect } from 'react';
import type { MessageKey } from './i18n';

export const buttonSoundOptions = {
  off: '已关闭', soft: '轻触', mechanical: '机械', electronic: '电子',
} satisfies Record<string, MessageKey>;
export type ButtonSound = keyof typeof buttonSoundOptions;
export const defaultButtonSound: ButtonSound = 'electronic';

export function restoreButtonSound(value: unknown): ButtonSound {
  return typeof value === 'string' && Object.hasOwn(buttonSoundOptions, value) ? value as ButtonSound : defaultButtonSound;
}

const tones = {
  soft: { wave: 'sine', start: 550, end: 310, duration: 0.045, level: 0.09 },
  mechanical: { wave: 'triangle', start: 1600, end: 145, duration: 0.033, level: 0.115 },
  electronic: { wave: 'sine', start: 960, end: 1420, duration: 0.058, level: 0.078 },
} as const;
let audio: AudioContext | undefined;

export async function playButtonSound(sound: ButtonSound) {
  if (sound === 'off') return;
  try {
    // Create and resume only in response to a control activation or the preview button.
    const context = audio ??= new AudioContext();
    if (context.state !== 'running') await context.resume();
    const tone = tones[sound];
    const now = context.currentTime;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = tone.wave;
    oscillator.frequency.setValueAtTime(tone.start, now);
    oscillator.frequency.exponentialRampToValueAtTime(tone.end, now + tone.duration * 0.8);
    envelope.gain.setValueAtTime(0.001, now);
    envelope.gain.linearRampToValueAtTime(tone.level, now + 0.002);
    envelope.gain.exponentialRampToValueAtTime(0.001, now + tone.duration);
    oscillator.connect(envelope).connect(context.destination);
    oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
    oscillator.start(now);
    oscillator.stop(now + tone.duration);
  } catch {
    // Audio may be unavailable or blocked in an embedded browser. The action can still complete.
  }
}

export function useButtonSounds(sound: ButtonSound) {
  useEffect(() => {
    if (sound === 'off') return;
    function activate(event: MouseEvent) {
      if (!event.isTrusted || event.button !== 0 || !(event.target instanceof Element)) return;
      const control = event.target.closest('button, summary, input:is([type=button], [type=submit], [type=checkbox], [type=radio]), [role=button]');
      if (!control || control.closest(':disabled, [aria-disabled=true], [inert], [data-preview-sound]')) return;
      void playButtonSound(sound);
    }
    document.addEventListener('click', activate, true);
    return () => document.removeEventListener('click', activate, true);
  }, [sound]);
}
