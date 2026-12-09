import { useEffect, useRef, useState } from 'react';

export interface WakeLockState {
  supported: boolean;
  active: boolean;
}

/**
 * Keeps the device screen awake while the app is visible using the standard Screen Wake Lock API.
 * Automatically re-acquires after returning from background (`visibilitychange`) or after first
 * user gesture on stricter iOS Safari builds (SPEC v1.1.1 §5).
 */
export function useWakeLock(enabled: boolean): WakeLockState {
  const supported =
    typeof navigator !== 'undefined' &&
    'wakeLock' in navigator &&
    typeof navigator.wakeLock?.request === 'function';

  const [active, setActive] = useState(false);
  const sentinelRef = useRef<WakeLockSentinel | null>(null);

  useEffect(() => {
    if (!supported) {
      setActive(false);
      return;
    }

    let cancelled = false;

    const releaseLock = async () => {
      const sentinel = sentinelRef.current;
      sentinelRef.current = null;
      if (sentinel && !sentinel.released) {
        try {
          await sentinel.release();
        } catch {
          // Ignore release errors
        }
      }
      if (!cancelled) setActive(false);
    };

    const requestLock = async () => {
      if (cancelled || !enabled) return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      if (sentinelRef.current && !sentinelRef.current.released) return;

      try {
        const sentinel = await navigator.wakeLock.request('screen');
        if (cancelled) {
          await sentinel.release();
          return;
        }
        sentinelRef.current = sentinel;
        setActive(true);
        sentinel.addEventListener('release', () => {
          if (sentinelRef.current === sentinel) {
            sentinelRef.current = null;
          }
          if (!cancelled) setActive(false);
        });
      } catch {
        // Gracefully degrade (e.g. Low Power Mode or pre-gesture restriction on iOS)
        if (!cancelled) setActive(false);
      }
    };

    if (!enabled) {
      void releaseLock();
      return () => {
        cancelled = true;
      };
    }

    void requestLock();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void requestLock();
      }
    };

    const handleGestureRetry = () => {
      if (!sentinelRef.current || sentinelRef.current.released) {
        void requestLock();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pointerdown', handleGestureRetry, { passive: true });
    window.addEventListener('touchstart', handleGestureRetry, { passive: true });

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pointerdown', handleGestureRetry);
      window.removeEventListener('touchstart', handleGestureRetry);
      void releaseLock();
    };
  }, [enabled, supported]);

  return { supported, active };
}
