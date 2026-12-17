import {
  SOUND_STORAGE_KEY,
  readStorageFlagOff,
  resolveUiStorage,
  writeStorageValue,
  type UiStorageLike,
} from './preferences';

export type SoundKind = 'click' | 'select' | 'discard' | 'claim' | 'win' | 'settle';

interface Tone {
  frequency: number;
  duration: number;
  delay: number;
  gain: number;
  type: OscillatorType;
}

const SOUND_PATTERNS: Record<SoundKind, readonly Tone[]> = {
  click: [{ frequency: 520, duration: 0.05, delay: 0, gain: 0.045, type: 'triangle' }],
  select: [{ frequency: 660, duration: 0.05, delay: 0, gain: 0.04, type: 'sine' }],
  discard: [{ frequency: 300, duration: 0.08, delay: 0, gain: 0.06, type: 'triangle' }],
  claim: [
    { frequency: 520, duration: 0.07, delay: 0, gain: 0.05, type: 'triangle' },
    { frequency: 700, duration: 0.08, delay: 0.06, gain: 0.05, type: 'triangle' },
  ],
  win: [
    { frequency: 523.25, duration: 0.11, delay: 0, gain: 0.05, type: 'sine' },
    { frequency: 659.25, duration: 0.11, delay: 0.1, gain: 0.05, type: 'sine' },
    { frequency: 783.99, duration: 0.11, delay: 0.2, gain: 0.05, type: 'sine' },
    { frequency: 1046.5, duration: 0.18, delay: 0.3, gain: 0.055, type: 'sine' },
  ],
  settle: [
    { frequency: 440, duration: 0.13, delay: 0, gain: 0.045, type: 'sine' },
    { frequency: 329.63, duration: 0.18, delay: 0.12, gain: 0.045, type: 'sine' },
  ],
};

let sharedContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    typeof AudioContext !== 'undefined'
      ? AudioContext
      : (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (typeof Ctor !== 'function') return null;
  try {
    if (sharedContext === null) {
      sharedContext = new Ctor();
    }
    if (sharedContext.state === 'suspended') {
      void sharedContext.resume().catch(() => {});
    }
    return sharedContext;
  } catch {
    return null;
  }
}

export function isSoundEnabled(storage?: UiStorageLike | null): boolean {
  return !readStorageFlagOff(resolveUiStorage(storage), SOUND_STORAGE_KEY);
}

export function setSoundEnabled(enabled: boolean, storage?: UiStorageLike | null): void {
  writeStorageValue(resolveUiStorage(storage), SOUND_STORAGE_KEY, enabled ? 'on' : 'off');
}

export function playSound(kind: SoundKind, enabled = true): void {
  if (!enabled) return;
  try {
    const context = getAudioContext();
    if (context === null) return;
    const now = context.currentTime;
    for (const tone of SOUND_PATTERNS[kind]) {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const start = now + tone.delay;
      const end = start + tone.duration;
      oscillator.type = tone.type;
      oscillator.frequency.setValueAtTime(tone.frequency, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, tone.gain), start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, end);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(start);
      oscillator.stop(end + 0.02);
      oscillator.onended = () => {
        oscillator.disconnect();
        gain.disconnect();
      };
    }
  } catch {
    // 音频上下文不可用或被浏览器策略阻止时静默降级
  }
}
