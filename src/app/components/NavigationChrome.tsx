import { AudioLines, Drum, Mic, Piano } from 'lucide-react';
import type { ComponentType } from 'react';
import type { MainTabId } from '../../core/types';
import { useI18n } from '../../i18n/useI18n';
import { useAppStore } from '../stores/useAppStore';

interface NavItem {
  id: MainTabId;
  icon: ComponentType<{ className?: string }>;
}

const NAV_ITEMS: readonly NavItem[] = [
  { id: 'player', icon: AudioLines },
  { id: 'tuner', icon: Mic },
  { id: 'metronome', icon: Drum },
  { id: 'midi', icon: Piano },
];

export function DesktopNavigationRail() {
  const { t } = useI18n();
  const activeTab = useAppStore((s) => s.activeTab);
  const setActiveTab = useAppStore((s) => s.setActiveTab);

  return (
    <aside
      aria-label="Primary Navigation"
      className="hidden lg:flex w-24 shrink-0 flex-col items-center gap-2 border-r border-zinc-800/80 bg-zinc-950 py-4 pl-safe"
    >
      {NAV_ITEMS.map(({ id, icon: Icon }) => {
        const isActive = activeTab === id;
        return (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => setActiveTab(id)}
            className={`flex min-h-[60px] w-20 flex-col items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-xs font-medium transition ${
              isActive
                ? 'bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/40'
                : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200'
            }`}
          >
            <Icon className="h-5 w-5" />
            <span className="truncate max-w-full">{t.nav[id]}</span>
          </button>
        );
      })}
    </aside>
  );
}

export function MobileBottomTabBar() {
  const { t } = useI18n();
  const activeTab = useAppStore((s) => s.activeTab);
  const setActiveTab = useAppStore((s) => s.setActiveTab);

  return (
    <nav
      aria-label="Primary Navigation"
      className="lg:hidden pb-safe shrink-0 border-t border-zinc-800/80 bg-zinc-950/95 backdrop-blur-md z-30"
    >
      <div className="grid grid-cols-4 px-1.5 py-1">
        {NAV_ITEMS.map(({ id, icon: Icon }) => {
          const isActive = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveTab(id)}
              className={`flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-xl px-1 py-1.5 text-[11px] font-medium transition ${
                isActive
                  ? 'text-emerald-400 bg-emerald-500/10'
                  : 'text-zinc-400 active:bg-zinc-900'
              }`}
            >
              <Icon className="h-5 w-5" />
              <span className="truncate max-w-full">{t.nav[id]}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
