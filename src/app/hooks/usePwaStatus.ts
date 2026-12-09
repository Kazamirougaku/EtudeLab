import { useEffect, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';

export interface PwaStatus {
  isStandalone: boolean;
  isOffline: boolean;
  offlineReady: boolean;
}

/**
 * Registers the Vite PWA Service Worker (autoUpdate) and tracks standalone / offline state.
 */
export function usePwaStatus(): PwaStatus {
  const [isOffline, setIsOffline] = useState(
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );
  const [offlineReady, setOfflineReady] = useState(false);

  const isStandalone =
    typeof window !== 'undefined' &&
    (window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true);

  useEffect(() => {
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    const updateSW = registerSW({
      immediate: true,
      onOfflineReady() {
        setOfflineReady(true);
      },
    });

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      void updateSW;
    };
  }, []);

  return { isStandalone, isOffline, offlineReady };
}
