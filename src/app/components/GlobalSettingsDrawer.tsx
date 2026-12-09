import { Info, Minus, Plus, RotateCcw, X } from 'lucide-react';
import {
  A4_DEFAULT_HZ,
  A4_MAX_HZ,
  A4_MIN_HZ,
  FIXED_C_TEMPERAMENTS,
  TONIC_DEPENDENT_TEMPERAMENTS,
  formatPitchClass,
  type AccidentalPref,
  type PitchDisplayMode,
  type TemperamentId,
} from '../../core/types';
import { useI18n } from '../../i18n/useI18n';
import { useAppStore } from '../stores/useAppStore';

const PRIMARY_TEMPERAMENTS: readonly TemperamentId[] = [
  '12-tet',
  'just-intonation',
  'pythagorean',
  'meantone-quarter',
];

const BAROQUE_TEMPERAMENTS: readonly TemperamentId[] = [
  'werckmeister-3',
  'vallotti',
  'kirnberger-3',
];

const PITCH_CLASSES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as const;

export function GlobalSettingsDrawer() {
  const { t } = useI18n();

  const isOpen = useAppStore((s) => s.isSettingsOpen);
  const setOpen = useAppStore((s) => s.setSettingsOpen);
  const temperament = useAppStore((s) => s.temperament);
  const setTemperament = useAppStore((s) => s.setTemperament);
  const a4Hz = useAppStore((s) => s.a4Hz);
  const setA4Hz = useAppStore((s) => s.setA4Hz);
  const globalKey = useAppStore((s) => s.globalKey);
  const setGlobalKey = useAppStore((s) => s.setGlobalKey);
  const displayMode = useAppStore((s) => s.displayMode);
  const setDisplayMode = useAppStore((s) => s.setDisplayMode);
  const octaveShift = useAppStore((s) => s.octaveShift);
  const setOctaveShift = useAppStore((s) => s.setOctaveShift);
  const accidentalPref = useAppStore((s) => s.accidentalPref);
  const setAccidentalPref = useAppStore((s) => s.setAccidentalPref);
  const instrumentKey = useAppStore((s) => s.instrumentKey);
  const setInstrumentKey = useAppStore((s) => s.setInstrumentKey);
  const keepScreenAwake = useAppStore((s) => s.keepScreenAwake);
  const setKeepScreenAwake = useAppStore((s) => s.setKeepScreenAwake);

  const wakeLockSupported =
    typeof navigator !== 'undefined' &&
    typeof (navigator as Navigator & { wakeLock?: { request?: unknown } }).wakeLock?.request ===
      'function';

  if (!isOpen) return null;

  const isFixedCTemperament = FIXED_C_TEMPERAMENTS.has(temperament);
  const isTonicDependent = TONIC_DEPENDENT_TEMPERAMENTS.has(temperament);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end lg:items-center justify-center bg-black/70 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={t.settings.title}
      onClick={() => setOpen(false)}
    >
      <div
        className="flex max-h-[88dvh] w-full max-w-xl flex-col rounded-t-2xl lg:rounded-2xl border border-zinc-800 bg-zinc-950 shadow-2xl pb-safe"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
          <h2 className="text-base font-semibold text-zinc-100">{t.settings.title}</h2>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label={t.settings.close}
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Settings Body */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-6">
          {/* 1. Temperament */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              {t.settings.temperamentSection}
            </h3>
            <div className="grid grid-cols-2 gap-2">
              {PRIMARY_TEMPERAMENTS.map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTemperament(id)}
                  className={`min-h-[44px] rounded-xl border px-3 py-2 text-left text-sm font-medium transition ${
                    temperament === id
                      ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                      : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700'
                  }`}
                >
                  {t.temperaments[id]}
                </button>
              ))}
            </div>

            <div className="space-y-1.5 pt-1">
              <div className="text-xs text-zinc-500">{t.settings.temperamentGroupBaroque}</div>
              <div className="grid grid-cols-3 gap-2">
                {BAROQUE_TEMPERAMENTS.map((id) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setTemperament(id)}
                    className={`min-h-[44px] rounded-xl border px-2 py-2 text-center text-xs font-medium transition ${
                      temperament === id
                        ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                        : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700'
                    }`}
                  >
                    {t.temperaments[id]}
                  </button>
                ))}
              </div>
            </div>

            {(isFixedCTemperament || isTonicDependent) && (
              <div className="flex items-start gap-2 rounded-xl border border-zinc-800 bg-zinc-900/70 p-2.5 text-xs text-zinc-400">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                <span>
                  {isFixedCTemperament
                    ? t.settings.fixedCTemperamentHint
                    : t.settings.tonicLinkedHint}
                </span>
              </div>
            )}
          </section>

          {/* 2. A4 Reference Pitch */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                {t.settings.a4Section}
              </h3>
              <button
                type="button"
                onClick={() => setA4Hz(A4_DEFAULT_HZ)}
                className="flex min-h-[36px] items-center gap-1 rounded-lg px-2 text-xs text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-200"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {t.settings.a4Reset}
              </button>
            </div>
            <div className="flex items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-900 p-3">
              <button
                type="button"
                onClick={() => setA4Hz(a4Hz - 1)}
                aria-label="Decrease A4 by 1 Hz"
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-zinc-700 bg-zinc-800 text-zinc-200 transition hover:bg-zinc-700 active:scale-95"
              >
                <Minus className="h-4 w-4" />
              </button>
              <div className="flex-1 space-y-1.5">
                <div className="text-center font-mono text-lg font-bold text-emerald-400">
                  {a4Hz.toFixed(Number.isInteger(a4Hz) ? 0 : 1)} Hz
                </div>
                <input
                  type="range"
                  min={A4_MIN_HZ}
                  max={A4_MAX_HZ}
                  step={0.5}
                  value={a4Hz}
                  onChange={(e) => setA4Hz(Number(e.target.value))}
                  className="w-full accent-emerald-500 touch-none"
                />
                <div className="flex justify-between font-mono text-[10px] text-zinc-500">
                  <span>{A4_MIN_HZ}Hz</span>
                  <span>440Hz</span>
                  <span>{A4_MAX_HZ}Hz</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setA4Hz(a4Hz + 1)}
                aria-label="Increase A4 by 1 Hz"
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-zinc-700 bg-zinc-800 text-zinc-200 transition hover:bg-zinc-700 active:scale-95"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
          </section>

          {/* 3. Global Key (1=X / Tonic) */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              {t.settings.globalKeySection}
            </h3>
            <div className="grid grid-cols-6 gap-1.5">
              {PITCH_CLASSES.map((pc) => (
                <button
                  key={pc}
                  type="button"
                  onClick={() => setGlobalKey(pc)}
                  className={`min-h-[44px] rounded-xl border font-mono text-sm font-semibold transition ${
                    globalKey === pc
                      ? 'border-emerald-500 bg-emerald-500/20 text-emerald-300'
                      : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700'
                  }`}
                >
                  {formatPitchClass(pc, accidentalPref)}
                </button>
              ))}
            </div>
          </section>

          {/* 4. Display Mode */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              {t.settings.displayModeSection}
            </h3>
            <div className="grid grid-cols-3 gap-2">
              {(['letter', 'jianpu', 'dual'] as readonly PitchDisplayMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setDisplayMode(mode)}
                  className={`min-h-[44px] rounded-xl border px-2 text-xs sm:text-sm font-medium transition ${
                    displayMode === mode
                      ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                      : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700'
                  }`}
                >
                  {t.settings.displayMode[mode]}
                </button>
              ))}
            </div>
          </section>

          {/* 5. Octave Shift & Accidental Preference */}
          <section className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                {t.settings.octaveShiftSection}
              </h3>
              <div className="grid grid-cols-3 gap-1.5">
                {([-1, 0, 1] as const).map((shift) => {
                  const label =
                    shift === -1
                      ? t.settings.octaveShift.low
                      : shift === 0
                        ? t.settings.octaveShift.normal
                        : t.settings.octaveShift.high;
                  return (
                    <button
                      key={shift}
                      type="button"
                      onClick={() => setOctaveShift(shift)}
                      className={`min-h-[44px] rounded-xl border px-1.5 text-[11px] font-medium transition ${
                        octaveShift === shift
                          ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                          : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                {t.settings.accidentalSection}
              </h3>
              <div className="grid grid-cols-2 gap-1.5">
                {(['sharp', 'flat'] as readonly AccidentalPref[]).map((pref) => (
                  <button
                    key={pref}
                    type="button"
                    onClick={() => setAccidentalPref(pref)}
                    className={`min-h-[44px] rounded-xl border px-2 text-xs font-medium transition ${
                      accidentalPref === pref
                        ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                        : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700'
                    }`}
                  >
                    {t.settings.accidental[pref]}
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* 6. Instrument Home Key */}
          <section className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              {t.settings.instrumentKeySection}
            </h3>
            <p className="text-xs text-zinc-500">{t.settings.instrumentKeyHint}</p>
            <div className="grid grid-cols-6 gap-1.5">
              {PITCH_CLASSES.map((pc) => (
                <button
                  key={pc}
                  type="button"
                  onClick={() => setInstrumentKey(pc)}
                  className={`min-h-[44px] rounded-xl border font-mono text-sm font-semibold transition ${
                    instrumentKey === pc
                      ? 'border-sky-500 bg-sky-500/20 text-sky-300'
                      : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700'
                  }`}
                >
                  {formatPitchClass(pc, accidentalPref)}
                </button>
              ))}
            </div>
          </section>

          {/* 7. Screen Wake Lock (SPEC v1.1.1 §5) */}
          <section className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              {t.settings.wakeLockSection}
            </h3>
            <label className="flex min-h-[52px] cursor-pointer items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 py-2.5">
              <div>
                <div className="text-sm font-medium text-zinc-100">
                  {t.settings.wakeLockLabel}
                </div>
                <div className="text-[11px] text-zinc-400">
                  {wakeLockSupported
                    ? t.settings.wakeLockHint
                    : t.settings.wakeLockUnsupported}
                </div>
              </div>
              <input
                type="checkbox"
                checked={keepScreenAwake}
                onChange={(e) => setKeepScreenAwake(e.target.checked)}
                className="h-4 w-4 shrink-0 accent-emerald-500"
              />
            </label>
          </section>
        </div>

        {/* Footer */}
        <div className="border-t border-zinc-800 px-4 py-3">
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="min-h-[44px] w-full rounded-xl bg-emerald-500 font-semibold text-zinc-950 transition hover:bg-emerald-400 active:scale-[0.99]"
          >
            {t.settings.close}
          </button>
        </div>
      </div>
    </div>
  );
}
