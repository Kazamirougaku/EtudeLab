import { useEffect, useSyncExternalStore } from 'react';
import { audioSessionManager } from '../../engines/audioSessionManager';

export function useAudioSession() {
  const snapshot = useSyncExternalStore(
    audioSessionManager.subscribe,
    audioSessionManager.getSnapshot,
    audioSessionManager.getSnapshot,
  );

  useEffect(() => {
    const cleanup = audioSessionManager.attachAutoUnlock();
    return cleanup;
  }, []);

  return {
    ...snapshot,
    unlock: () => audioSessionManager.unlock(),
    stopAll: () => audioSessionManager.stopAll(),
  };
}
