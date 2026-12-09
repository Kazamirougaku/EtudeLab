import { ChevronDown, Columns2, Square, Volume2 } from 'lucide-react';
import { formatPitchClass } from '../../core/types';
import { useI18n } from '../../i18n/useI18n';
import { useAudioSession } from '../hooks/useAudioSession';
import { useAppStore } from '../stores/useAppStore';

export function TopGlobalBar() {
  const { t, toggleLocale } = useI18n();
  const { activeSources, stopAll } = useAudioSession();

  const temperament = useAppStore((s) => s.temperament);
  const a4Hz = useAppStore((s) => s.a4Hz);
  const globalKey = useAppStore((s) => s.globalKey);
  const displayMode = useAppStore((s) => s.displayMode);
  const accidentalPref = useAppStore((s) => s.accidentalPref);
  const desktopDualColumn = useAppStore((s) => s.desktopDualColumn);
  const setDesktopDualColumn = useAppStore((s) => s.setDesktopDualColumn);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);

  const keyLabel = formatPitchClass(globalKey, accidentalPref);
  const formattedKey = displayMode === 'letter' ? keyLabel : `1=${keyLabel}`;
  const formattedA4 = Number.isInteger(a4Hz) ? `A${a4Hz}` : `A${a4Hz.toFixed(1)}`;
  const hasActiveAudio = activeSources.length > 0;

  return (
    <header className="pt-safe shrink-0 border-b border-zinc-800/80 bg-zinc-950/95 backdrop-blur-md z-30">
      <div className="flex h-12 items-center justify-between gap-2 px-3 sm:px-4">
        {/* Global Quick Settings Capsule */}
        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          aria-label={t.topBar.globalSettings}
          className="flex min-h-[44px] items-center gap-1.5 rounded-full border border-zinc-800 bg-zinc-900/90 px-3 py-1.5 text-xs sm:text-sm font-medium text-zinc-100 transition hover:border-zinc-700 hover:bg-zinc-800 active:scale-[0.98]"
        >
          <span className="truncate max-w-[110px] sm:max-w-none text-emerald-400">
            {t.temperamentsShort[temperament]}
          </span>
          <span className="text-zinc-600">·</span>
          <span className="font-mono text-zinc-100">{formattedKey}</span>
          <span className="text-zinc-600">·</span>
          <span className="font-mono text-zinc-300">{formattedA4}</span>
          <ChevronDown className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
        </button>

        {/* Right Utility Controls */}
        <div className="flex items-center gap-1.5">
          {/* Background Audio Active Indicator + One-Tap Stop */}
          {hasActiveAudio && (
            <button
              type="button"
              onClick={stopAll}
              title={t.topBar.activeAudioIndicator}
              aria-label={t.topBar.stopAllAudio}
              className="flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 text-xs font-medium text-emerald-300 transition hover:bg-emerald-500/25 active:scale-95"
            >
              <span className="relative flex h-2.5 w-2.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-400" />
              </span>
              <Volume2 className="hidden sm:block h-3.5 w-3.5" />
              <Square className="h-3 w-3 fill-current" />
            </button>
          )}

          {/* Desktop Dual-Column Toggle (>= 1024px) */}
          <button
            type="button"
            onClick={() => setDesktopDualColumn(!desktopDualColumn)}
            aria-pressed={desktopDualColumn}
            className={`hidden lg:flex min-h-[44px] items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition ${
              desktopDualColumn
                ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700 hover:text-zinc-100'
            }`}
          >
            <Columns2 className="h-4 w-4" />
            <span>{desktopDualColumn ? t.nav.dualColumn : t.nav.singleColumn}</span>
          </button>

          {/* Language Toggle [中 / EN] */}
          <button
            type="button"
            onClick={toggleLocale}
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 text-xs font-semibold tracking-wide text-zinc-200 transition hover:border-zinc-700 hover:bg-zinc-800 active:scale-95"
          >
            {t.topBar.languageToggle}
          </button>
        </div>
      </div>
    </header>
  );
}
