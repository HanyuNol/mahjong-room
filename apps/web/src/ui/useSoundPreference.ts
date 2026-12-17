import { useCallback, useState } from 'react';
import { isSoundEnabled, playSound, setSoundEnabled, type SoundKind } from './sound';

export interface SoundPreference {
  soundEnabled: boolean;
  toggleSound: () => void;
  playSound: (kind: SoundKind) => void;
}

export function useSoundPreference(): SoundPreference {
  const [soundEnabled, setEnabled] = useState<boolean>(() => isSoundEnabled());

  const toggleSound = useCallback((): void => {
    setEnabled((previous) => {
      const next = !previous;
      setSoundEnabled(next);
      playSound('click', next);
      return next;
    });
  }, []);

  const play = useCallback(
    (kind: SoundKind): void => {
      playSound(kind, soundEnabled);
    },
    [soundEnabled],
  );

  return { soundEnabled, toggleSound, playSound: play };
}
