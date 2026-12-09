import { useEffect } from 'react';
import type { MainTabId } from '../core/types';
import { useI18n } from '../i18n/useI18n';
import { GlobalSettingsDrawer } from './components/GlobalSettingsDrawer';
import { DesktopNavigationRail, MobileBottomTabBar } from './components/NavigationChrome';
import { TopGlobalBar } from './components/TopGlobalBar';
import { useGlobalShortcuts } from './hooks/useGlobalShortcuts';
import { usePwaStatus } from './hooks/usePwaStatus';
import { useWakeLock } from './hooks/useWakeLock';
import { MetronomePanel } from './panels/MetronomePanel';
import { MidiPanel } from './panels/MidiPanel';
import { PlayerPanel } from './panels/PlayerPanel';
import { TunerPanel } from './panels/TunerPanel';
import { useAppStore } from './stores/useAppStore';

const ALL_TABS: readonly MainTabId[] = ['player', 'tuner', 'metronome', 'midi'];

function renderPanel(tab: MainTabId) {
  switch (tab) {
    case 'player':
      return <PlayerPanel />;
    case 'tuner':
      return <TunerPanel />;
    case 'metronome':
      return <MetronomePanel />;
    case 'midi':
      return <MidiPanel />;
  }
}

export function App() {
  const { locale, t } = useI18n();
  const activeTab = useAppStore((s) => s.activeTab);
  const desktopDualColumn = useAppStore((s) => s.desktopDualColumn);
  const desktopRightPanel = useAppStore((s) => s.desktopRightPanel);
  const setDesktopRightPanel = useAppStore((s) => s.setDesktopRightPanel);
  const keepScreenAwake = useAppStore((s) => s.keepScreenAwake);

  useGlobalShortcuts();
  usePwaStatus();
  useWakeLock(keepScreenAwake);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = t.app.title;
  }, [locale, t.app.title]);

  // Avoid duplicating the exact same panel in both columns on desktop split view
  const effectiveRightPanel: MainTabId =
    desktopRightPanel === activeTab
      ? activeTab === 'tuner'
        ? 'player'
        : 'tuner'
      : desktopRightPanel;

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-zinc-950 text-zinc-100">
      <TopGlobalBar />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <DesktopNavigationRail />

        <main className="flex min-h-0 flex-1 overflow-hidden">
          {/* Primary Panel */}
          <section className="min-w-0 flex-1 overflow-hidden">
            {renderPanel(activeTab)}
          </section>

          {/* Desktop Split View Secondary Panel (>= 1024px) */}
          {desktopDualColumn && (
            <section className="hidden lg:flex min-w-0 w-[44%] max-w-[540px] flex-col border-l border-zinc-800/80 bg-zinc-950/60 overflow-hidden">
              <div className="flex shrink-0 items-center justify-between border-b border-zinc-800/80 px-3 py-1.5 bg-zinc-900/40">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  {t.nav.rightPaneLabel}
                </span>
                <select
                  aria-label={t.nav.rightPaneLabel}
                  value={effectiveRightPanel}
                  onChange={(e) => setDesktopRightPanel(e.target.value as MainTabId)}
                  className="min-h-[32px] rounded-lg border border-zinc-800 bg-zinc-900 px-2 text-xs text-zinc-200 focus:border-emerald-500 focus:outline-none"
                >
                  {ALL_TABS.filter((id) => id !== activeTab).map((id) => (
                    <option key={id} value={id}>
                      {t.nav[id]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="min-h-0 flex-1 overflow-hidden">
                {renderPanel(effectiveRightPanel)}
              </div>
            </section>
          )}
        </main>
      </div>

      <MobileBottomTabBar />
      <GlobalSettingsDrawer />
    </div>
  );
}
