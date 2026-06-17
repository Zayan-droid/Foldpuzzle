import { useCallback, useEffect, useState } from 'react';
import { AudioManager } from './AudioManager';

// A single shared AudioManager (one AudioContext) across the whole app.
let singleton: AudioManager | null = null;
function getManager(): AudioManager {
  if (!singleton) singleton = new AudioManager();
  return singleton;
}

const STORE_KEY = 'collapse.muted';

function readMuted(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(STORE_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * React access to the shared AudioManager plus a persisted mute toggle. The
 * manager itself is logic-free feedback — this hook only owns the mute UI state.
 */
export function useAudio() {
  const audio = getManager();
  const [muted, setMutedState] = useState<boolean>(readMuted);

  // Apply the persisted/initial mute to the (shared) manager on mount.
  useEffect(() => {
    audio.setMuted(muted);
    // Only on mount — later changes go through setMuted below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setMuted = useCallback(
    (m: boolean) => {
      audio.setMuted(m);
      setMutedState(m);
      try {
        localStorage.setItem(STORE_KEY, m ? '1' : '0');
      } catch {
        /* ignore storage errors */
      }
    },
    [audio],
  );

  const toggleMute = useCallback(() => setMuted(!muted), [muted, setMuted]);

  return { audio, muted, setMuted, toggleMute };
}
