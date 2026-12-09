import { ArrowLeftRight, Check, ChevronDown, ChevronUp, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { calculateInstrumentTranspose } from '../../core/notation';
import { formatPitchClass } from '../../core/types';
import { useI18n } from '../../i18n/useI18n';
import { useAppStore } from '../stores/useAppStore';

const PITCH_CLASSES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as const;

export interface TransposeHelperCardProps {
  scoreKey: number;
  onScoreKeyChange: (key: number) => void;
  onApplyTranspose: (semitones: number) => void;
  defaultExpanded?: boolean;
}

/**
 * Reusable Scenario A Instrument Transpose Helper (SPEC v1.1.0 §5B.4).
 * Shared by PlayerPanel (Phase 3) and MidiPanel (Phase 5).
 */
export function TransposeHelperCard({
  scoreKey,
  onScoreKeyChange,
  onApplyTranspose,
  defaultExpanded = false,
}: TransposeHelperCardProps) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [useAlternateOctave, setUseAlternateOctave] = useState(false);
  const [justApplied, setJustApplied] = useState(false);

  const instrumentKey = useAppStore((s) => s.instrumentKey);
  const setInstrumentKey = useAppStore((s) => s.setInstrumentKey);
  const setGlobalKey = useAppStore((s) => s.setGlobalKey);
  const accidentalPref = useAppStore((s) => s.accidentalPref);

  const calc = calculateInstrumentTranspose(scoreKey, instrumentKey);
  const activeSemitones = useAlternateOctave ? calc.alternateSemitones : calc.semitones;
  const formattedShift =
    activeSemitones > 0 ? `+${activeSemitones}` : String(activeSemitones);

  const handleApply = () => {
    onApplyTranspose(activeSemitones);
    // Sync global key (including Tuner Jianpu 1=X) to instrument home key
    setGlobalKey(instrumentKey);
    setJustApplied(true);
    window.setTimeout(() => setJustApplied(false), 2200);
  };

  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded(!expanded)}
        className="flex min-h-[44px] w-full items-center justify-between px-3 py-2 text-xs font-semibold text-zinc-200 hover:bg-zinc-800/50"
      >
        <span className="flex items-center gap-2">
          <Sparkles className="h-3.5 w-3.5 text-sky-400" />
          <span>{t.player.transposeHelper.title}</span>
          <span className="rounded bg-sky-500/15 px-1.5 py-0.5 font-mono text-[11px] text-sky-300">
            {formattedShift} st
          </span>
        </span>
        {expanded ? (
          <ChevronUp className="h-4 w-4 text-zinc-400" />
        ) : (
          <ChevronDown className="h-4 w-4 text-zinc-400" />
        )}
      </button>

      {expanded && (
        <div className="border-t border-zinc-800/80 p-3 space-y-3">
          <div className="grid grid-cols-2 gap-2.5">
            <label className="space-y-1">
              <span className="block text-[11px] text-zinc-400">
                {t.player.transposeHelper.scoreKey}
              </span>
              <select
                value={scoreKey}
                onChange={(e) => {
                  onScoreKeyChange(Number(e.target.value));
                  setUseAlternateOctave(false);
                }}
                className="min-h-[44px] w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 font-mono text-xs font-semibold text-zinc-100 focus:border-sky-500 focus:outline-none"
              >
                {PITCH_CLASSES.map((pc) => (
                  <option key={pc} value={pc}>
                    1={formatPitchClass(pc, accidentalPref)}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] text-zinc-400">
                {t.player.transposeHelper.instrumentKey}
              </span>
              <select
                value={instrumentKey}
                onChange={(e) => {
                  setInstrumentKey(Number(e.target.value));
                  setUseAlternateOctave(false);
                }}
                className="min-h-[44px] w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 font-mono text-xs font-semibold text-sky-300 focus:border-sky-500 focus:outline-none"
              >
                {PITCH_CLASSES.map((pc) => (
                  <option key={pc} value={pc}>
                    {formatPitchClass(pc, accidentalPref)}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800/80 bg-zinc-950/70 px-3 py-2">
            <div>
              <div className="text-[11px] text-zinc-400">
                {t.player.transposeHelper.recommendedShift}
              </div>
              <div className="font-mono text-base font-bold text-sky-300">
                {formattedShift} st
              </div>
            </div>

            <div className="flex items-center gap-2">
              {calc.semitones !== 0 && (
                <button
                  type="button"
                  onClick={() => setUseAlternateOctave(!useAlternateOctave)}
                  className="flex min-h-[40px] items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800 active:scale-95"
                >
                  <ArrowLeftRight className="h-3.5 w-3.5" />
                  <span>{t.player.transposeHelper.flipOctave}</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleApply}
                className="flex min-h-[40px] items-center gap-1.5 rounded-lg bg-sky-500 px-3 text-xs font-semibold text-zinc-950 transition hover:bg-sky-400 active:scale-95"
              >
                {justApplied ? (
                  <>
                    <Check className="h-3.5 w-3.5" />
                    <span>
                      {t.player.transposeHelper.appliedNote} 1=
                      {formatPitchClass(instrumentKey, accidentalPref)}
                    </span>
                  </>
                ) : (
                  <span>{t.player.transposeHelper.applyBtn}</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
