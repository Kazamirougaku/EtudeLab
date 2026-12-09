import { useEffect } from 'react';
import type { MainTabId } from '../../core/types';
import { useAppStore } from '../stores/useAppStore';

const TAB_KEYS: Record<string, MainTabId> = {
  '1': 'player',
  '2': 'tuner',
  '3': 'metronome',
  '4': 'midi',
};

/**
 * Registers global desktop keyboard shortcuts (SPEC §6.2).
 * Ignores events while typing in form controls.
 */
export function useGlobalShortcuts() {
  const isSettingsOpen = useAppStore((s) => s.isSettingsOpen);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);
  const setActiveTab = useAppStore((s) => s.setActiveTab);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (event.key === 'Escape' && isSettingsOpen) {
        event.preventDefault();
        setSettingsOpen(false);
        return;
      }

      if (!event.metaKey && !event.ctrlKey && !event.altKey) {
        const mappedTab = TAB_KEYS[event.key];
        if (mappedTab) {
          setActiveTab(mappedTab);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isSettingsOpen, setActiveTab, setSettingsOpen]);
}
