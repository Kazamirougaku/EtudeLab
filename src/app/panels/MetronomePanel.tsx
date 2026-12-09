import {
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  Minus,
  Play,
  Plus,
  RotateCcw,
  Square,
  Trash2,
  TrendingUp,
  Volume2,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  METRONOME_BPM_MAX,
  METRONOME_BPM_MIN,
  PRESET_TIME_SIGNATURES,
  RHYTHM_TEMPLATES,
  canAddBlock,
  getMeasureTotalBeats,
  getUsedBeats,
} from '../../core/rhythm';
import type { DrumTimbre } from '../../core/types';
import { metronomeEngine } from '../../engines/metronomeEngine';
import { useI18n } from '../../i18n/useI18n';
import { useAppStore } from '../stores/useAppStore';

type EditMode = 'timbre' | 'accent' | 'restDelete';

const DRUM_SHORT_CODE: Record<DrumTimbre, string> = {
  kick: 'K',
  snare: 'S',
  hihat: 'H',
  tom: 'T',
  rimshot: 'R',
  rest: '·',
};

const DRUM_BADGE_STYLE: Record<DrumTimbre, string> = {
  kick: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
  snare: 'bg-sky-500/20 text-sky-300 border-sky-500/40',
  hihat: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
  tom: 'bg-purple-500/20 text-purple-300 border-purple-500/40',
  rimshot: 'bg-zinc-700/60 text-zinc-100 border-zinc-600',
  rest: 'bg-zinc-950 text-zinc-600 border-zinc-800/80',
};

export function MetronomePanel() {
  const { t } = useI18n();
  const activeTab = useAppStore((s) => s.activeTab);

  const state = useSyncExternalStore(
    metronomeEngine.subscribe,
    metronomeEngine.getSnapshot,
    metronomeEngine.getSnapshot,
  );

  const [editMode, setEditMode] = useState<EditMode>('timbre');
  const [configOpen, setConfigOpen] = useState(false);
  const [insertIndex, setInsertIndex] = useState<number | null>(null);
  const [patternModalOpen, setPatternModalOpen] = useState(false);
  const [patternCode, setPatternCode] = useState('');
  const [patternError, setPatternError] = useState(false);
  const [copied, setCopied] = useState(false);

  // Local string drafts for Tempo Ramp inputs so mobile Backspace works freely (SPEC v1.1.1 §3)
  const [rampDrafts, setRampDrafts] = useState({
    startBpm: String(state.tempoRamp.startBpm),
    targetBpm: String(state.tempoRamp.targetBpm),
    everyNMeasures: String(state.tempoRamp.everyNMeasures),
    stepBpm: String(state.tempoRamp.stepBpm),
  });

  const handleRampDraftChange = (
    field: 'startBpm' | 'targetBpm' | 'everyNMeasures' | 'stepBpm',
    raw: string,
  ) => {
    // Allow empty string or digits only while typing
    const cleaned = raw.replace(/[^0-9]/g, '');
    setRampDrafts((prev) => ({ ...prev, [field]: cleaned }));
    // Auto-disable Tempo Ramp while editing to prevent erratic tempo jumps mid-edit
    if (state.tempoRamp.enabled) {
      metronomeEngine.setTempoRamp({ enabled: false });
    }
  };

  const commitRampDrafts = (overrideEnable?: boolean) => {
    const startBpm = Math.max(
      METRONOME_BPM_MIN,
      Math.min(METRONOME_BPM_MAX, Number(rampDrafts.startBpm) || state.tempoRamp.startBpm),
    );
    const targetBpm = Math.max(
      METRONOME_BPM_MIN,
      Math.min(METRONOME_BPM_MAX, Number(rampDrafts.targetBpm) || state.tempoRamp.targetBpm),
    );
    const everyNMeasures = Math.max(
      1,
      Math.min(64, Number(rampDrafts.everyNMeasures) || state.tempoRamp.everyNMeasures),
    );
    const stepBpm = Math.max(
      1,
      Math.min(100, Number(rampDrafts.stepBpm) || state.tempoRamp.stepBpm),
    );

    metronomeEngine.setTempoRamp({
      startBpm,
      targetBpm,
      everyNMeasures,
      stepBpm,
      ...(overrideEnable !== undefined ? { enabled: overrideEnable } : {}),
    });

    setRampDrafts({
      startBpm: String(startBpm),
      targetBpm: String(targetBpm),
      everyNMeasures: String(everyNMeasures),
      stepBpm: String(stepBpm),
    });
  };

  // Direct DOM refs for 60fps audio-locked beat LEDs & subdivision glow (zero React re-renders)
  const ledRefs = useRef<(HTMLDivElement | null)[]>([]);
  const cellRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const totalBeats = getMeasureTotalBeats(state.timeSignature);
  const usedBeats = getUsedBeats(state.blocks);
  const remainingBeats = Math.max(0, Math.round((totalBeats - usedBeats) * 1000) / 1000);

  // 60fps visual beat highlight synchronized to audioContext.currentTime
  useEffect(() => {
    let rafId = 0;
    let lastCellKey: string | null = null;
    let lastBeatIdx = -1;

    const tick = () => {
      const cue = metronomeEngine.pollVisualCue();
      const beatIdx = cue && state.isPlaying ? cue.beatIndex : -1;
      const cellKey =
        cue && state.isPlaying && cue.blockId !== '__pad__'
          ? `${cue.blockId}:${cue.subIndex}`
          : null;

      if (beatIdx !== lastBeatIdx) {
        for (let i = 0; i < ledRefs.current.length; i++) {
          const el = ledRefs.current[i];
          if (!el) continue;
          if (i === beatIdx) {
            el.dataset.active = 'true';
          } else {
            delete el.dataset.active;
          }
        }
        lastBeatIdx = beatIdx;
      }

      if (cellKey !== lastCellKey) {
        if (lastCellKey) {
          const prevEl = cellRefs.current.get(lastCellKey);
          if (prevEl) delete prevEl.dataset.playing;
        }
        if (cellKey) {
          const nextEl = cellRefs.current.get(cellKey);
          if (nextEl) nextEl.dataset.playing = 'true';
        }
        lastCellKey = cellKey;
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      for (const el of ledRefs.current) {
        if (el) delete el.dataset.active;
      }
      for (const el of cellRefs.current.values()) {
        delete el.dataset.playing;
      }
    };
  }, [state.isPlaying]);

  // Desktop Space shortcut when MetronomePanel is active
  useEffect(() => {
    if (activeTab !== 'metronome') return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        void metronomeEngine.toggle();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab]);

  const handleNoteClick = (blockId: string, subIndex: number) => {
    if (editMode === 'timbre') {
      metronomeEngine.cycleNoteTimbre(blockId, subIndex);
    } else if (editMode === 'accent') {
      metronomeEngine.toggleNoteAccent(blockId, subIndex);
    } else {
      metronomeEngine.toggleNoteRest(blockId, subIndex);
    }
  };

  const handleTemplateClick = (templateId: string) => {
    if (insertIndex !== null) {
      metronomeEngine.insertTemplateAt(insertIndex, templateId);
      setInsertIndex(null);
    } else {
      metronomeEngine.appendTemplate(templateId);
    }
  };

  const openPatternModal = () => {
    setPatternCode(metronomeEngine.exportPatternText());
    setPatternError(false);
    setCopied(false);
    setPatternModalOpen(true);
  };

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(patternCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore if clipboard blocked
    }
  };

  const handleImportCode = () => {
    const ok = metronomeEngine.importPatternText(patternCode);
    if (ok) {
      setPatternError(false);
      setPatternModalOpen(false);
    } else {
      setPatternError(true);
    }
  };

  const getTemplateLabel = (templateId: string): string => {
    const map = t.rhythm.template as Record<string, string>;
    return map[templateId] ?? templateId;
  };

  const displayedBpm = state.isPlaying && state.tempoRamp.enabled ? state.activeBpm : state.bpm;

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Top Main Control Area */}
      <div className="shrink-0 space-y-3 border-b border-zinc-800/80 px-3 py-3 sm:px-4">
        {/* Top Row: Time Sig & Ramp Capsule + Beat Flash LEDs */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setConfigOpen(!configOpen)}
            className={`flex min-h-[40px] items-center gap-2 rounded-full border px-3 text-xs font-semibold transition ${
              configOpen || state.tempoRamp.enabled
                ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                : 'border-zinc-800 bg-zinc-900 text-zinc-200 hover:border-zinc-700'
            }`}
          >
            <span className="font-mono">
              {state.timeSignature.numerator}/{state.timeSignature.denominator}
            </span>
            <span className="text-zinc-600">·</span>
            <TrendingUp className="h-3.5 w-3.5" />
            <span>
              {state.tempoRamp.enabled
                ? `${state.tempoRamp.startBpm}→${state.tempoRamp.targetBpm}`
                : t.metronome.tempoRamp}
            </span>
            {configOpen ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>

          {/* Visual Beat Indicator LEDs */}
          <div className="flex items-center gap-1.5 flex-wrap">
            {Array.from({ length: totalBeats }, (_, i) => (
              <div
                key={i}
                ref={(el) => {
                  ledRefs.current[i] = el;
                }}
                className={`h-3 w-3 rounded-full border transition-transform duration-75 ${
                  i === 0
                    ? 'border-emerald-500/50 bg-zinc-900 data-[active=true]:scale-125 data-[active=true]:bg-emerald-400 data-[active=true]:shadow-[0_0_10px_#34d399]'
                    : 'border-zinc-700 bg-zinc-900 data-[active=true]:scale-125 data-[active=true]:bg-sky-400 data-[active=true]:shadow-[0_0_8px_#38bdf8]'
                }`}
              />
            ))}
            {state.isPlaying && (
              <span className="ml-1 font-mono text-[11px] text-zinc-400">
                {t.metronome.measureCounter} #{state.currentMeasureIndex + 1}
              </span>
            )}
          </div>
        </div>

        {/* Collapsible Time Signature & Tempo Ramp Drawer */}
        {configOpen && (
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-3 space-y-3">
            {/* Time Signature Presets */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                {t.metronome.timeSignature}
              </div>
              <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5">
                {PRESET_TIME_SIGNATURES.map((sig) => {
                  const selected =
                    sig.numerator === state.timeSignature.numerator &&
                    sig.denominator === state.timeSignature.denominator;
                  return (
                    <button
                      key={`${sig.numerator}/${sig.denominator}`}
                      type="button"
                      onClick={() => metronomeEngine.setTimeSignature(sig)}
                      className={`min-h-[38px] rounded-lg border font-mono text-xs font-semibold transition ${
                        selected
                          ? 'border-emerald-500 bg-emerald-500/20 text-emerald-300'
                          : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-700'
                      }`}
                    >
                      {sig.numerator}/{sig.denominator}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Tempo Ramp Settings (SPEC v1.1.1 §3: inputs always visible; editing auto-unchecks ramp) */}
            <div className="space-y-2 border-t border-zinc-800 pt-2.5">
              <label className="flex min-h-[38px] cursor-pointer items-center justify-between text-xs font-semibold text-zinc-200">
                <span>{t.metronome.ramp.enable}</span>
                <input
                  type="checkbox"
                  checked={state.tempoRamp.enabled}
                  onChange={(e) => commitRampDrafts(e.target.checked)}
                  className="h-4 w-4 accent-emerald-500"
                />
              </label>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <label className="space-y-1 text-[11px] text-zinc-400">
                  <span>{t.metronome.ramp.startBpm}</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={rampDrafts.startBpm}
                    onChange={(e) => handleRampDraftChange('startBpm', e.target.value)}
                    onBlur={() => commitRampDrafts()}
                    className="min-h-[40px] w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2 font-mono text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none"
                  />
                </label>
                <label className="space-y-1 text-[11px] text-zinc-400">
                  <span>{t.metronome.ramp.targetBpm}</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={rampDrafts.targetBpm}
                    onChange={(e) => handleRampDraftChange('targetBpm', e.target.value)}
                    onBlur={() => commitRampDrafts()}
                    className="min-h-[40px] w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2 font-mono text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none"
                  />
                </label>
                <label className="space-y-1 text-[11px] text-zinc-400">
                  <span>{t.metronome.ramp.everyNMeasures}</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={rampDrafts.everyNMeasures}
                    onChange={(e) => handleRampDraftChange('everyNMeasures', e.target.value)}
                    onBlur={() => commitRampDrafts()}
                    className="min-h-[40px] w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2 font-mono text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none"
                  />
                </label>
                <label className="space-y-1 text-[11px] text-zinc-400">
                  <span>{t.metronome.ramp.stepBpm}</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={rampDrafts.stepBpm}
                    onChange={(e) => handleRampDraftChange('stepBpm', e.target.value)}
                    onBlur={() => commitRampDrafts()}
                    className="min-h-[40px] w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2 font-mono text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none"
                  />
                </label>
              </div>
            </div>
          </div>
        )}

        {/* BPM Display + Steppers + Slider (20 ~ 400 BPM) */}
        <div className="flex items-center justify-center gap-2 sm:gap-3">
          <button
            type="button"
            onClick={() => metronomeEngine.setBpm(state.bpm - 5)}
            className="min-h-[44px] min-w-[44px] rounded-xl border border-zinc-800 bg-zinc-900 font-mono text-xs font-semibold text-zinc-300 hover:bg-zinc-800 active:scale-95"
          >
            -5
          </button>
          <button
            type="button"
            onClick={() => metronomeEngine.setBpm(state.bpm - 1)}
            aria-label="Decrease BPM by 1"
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-zinc-800 bg-zinc-900 text-zinc-100 hover:bg-zinc-800 active:scale-95"
          >
            <Minus className="h-4 w-4" />
          </button>

          <div className="min-w-[100px] text-center">
            <div className="font-mono text-4xl sm:text-5xl font-bold leading-none text-zinc-100">
              {displayedBpm}
            </div>
            <div className="mt-1 text-[10px] font-semibold uppercase tracking-widest text-zinc-500">
              BPM
            </div>
          </div>

          <button
            type="button"
            onClick={() => metronomeEngine.setBpm(state.bpm + 1)}
            aria-label="Increase BPM by 1"
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-zinc-800 bg-zinc-900 text-zinc-100 hover:bg-zinc-800 active:scale-95"
          >
            <Plus className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => metronomeEngine.setBpm(state.bpm + 5)}
            className="min-h-[44px] min-w-[44px] rounded-xl border border-zinc-800 bg-zinc-900 font-mono text-xs font-semibold text-zinc-300 hover:bg-zinc-800 active:scale-95"
          >
            +5
          </button>
        </div>

        <input
          type="range"
          min={METRONOME_BPM_MIN}
          max={METRONOME_BPM_MAX}
          step={1}
          value={state.bpm}
          onChange={(e) => metronomeEngine.setBpm(Number(e.target.value))}
          aria-label="BPM Slider"
          className="w-full accent-emerald-500 touch-none"
        />

        {/* Transport & Tap Tempo & Volume */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => metronomeEngine.tapTempo()}
            className="min-h-[44px] rounded-xl border border-zinc-700 bg-zinc-900 px-4 text-xs font-semibold text-zinc-100 transition hover:bg-zinc-800 active:scale-95 active:border-emerald-500"
          >
            {t.metronome.tapTempo}
          </button>

          <button
            type="button"
            onClick={() => void metronomeEngine.toggle()}
            aria-label={state.isPlaying ? 'Stop Metronome' : 'Start Metronome'}
            className={`flex h-12 w-16 items-center justify-center rounded-full font-semibold transition active:scale-95 ${
              state.isPlaying
                ? 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-500/50 hover:bg-rose-500/30'
                : 'bg-emerald-500 text-zinc-950 shadow-lg shadow-emerald-500/20 hover:bg-emerald-400'
            }`}
          >
            {state.isPlaying ? (
              <Square className="h-5 w-5 fill-current" />
            ) : (
              <Play className="h-5 w-5 fill-current ml-0.5" />
            )}
          </button>

          <div className="flex items-center gap-2 min-w-[100px] max-w-[140px] flex-1">
            <Volume2 className="h-4 w-4 shrink-0 text-zinc-400" />
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={state.volume}
              onChange={(e) => metronomeEngine.setVolume(Number(e.target.value))}
              aria-label={t.metronome.volume}
              className="w-full accent-emerald-500 touch-none"
            />
          </div>
        </div>
      </div>

      {/* Bottom Rhythm Block Builder */}
      <div className="flex-1 overflow-y-auto px-3 py-3 sm:px-4 space-y-3">
        {/* Capacity Bar + Utility Buttons */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1 font-mono text-xs font-semibold text-emerald-400">
              {usedBeats} / {totalBeats} {t.metronome.beatsUsed}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => metronomeEngine.resetDefaultMeasure()}
              className="flex min-h-[38px] items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 text-xs text-zinc-300 hover:bg-zinc-800"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{t.metronome.resetMeasure}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                metronomeEngine.clearMeasure();
                setInsertIndex(null);
              }}
              className="flex min-h-[38px] items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 text-xs text-zinc-300 hover:bg-zinc-800 hover:text-rose-300"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{t.metronome.clearMeasure}</span>
            </button>
            <button
              type="button"
              onClick={openPatternModal}
              className="flex min-h-[38px] items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 text-xs text-zinc-300 hover:bg-zinc-800"
            >
              <Code2 className="h-3.5 w-3.5" />
              <span>{t.metronome.importExport}</span>
            </button>
          </div>
        </div>

        {/* 3 Explicit Edit Mode Buttons (Resolution #7a) */}
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-zinc-900 p-1">
          {(['timbre', 'accent', 'restDelete'] as readonly EditMode[]).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setEditMode(mode)}
              className={`min-h-[42px] rounded-lg px-2 text-xs font-semibold transition ${
                editMode === mode
                  ? mode === 'restDelete'
                    ? 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-500/40'
                    : 'bg-zinc-800 text-emerald-400'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {t.metronome.editModes[mode]}
            </button>
          ))}
        </div>

        {/* Drum Color Legend */}
        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
          {(['kick', 'snare', 'hihat', 'tom', 'rimshot', 'rest'] as readonly DrumTimbre[]).map(
            (d) => (
              <span
                key={d}
                className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-medium ${DRUM_BADGE_STYLE[d]}`}
              >
                <span className="font-mono font-bold">{DRUM_SHORT_CODE[d]}</span>
                <span>{t.metronome.drums[d]}</span>
              </span>
            ),
          )}
        </div>

        {/* Interactive Measure Block Timeline */}
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-2.5 space-y-2">
          <div className="flex flex-wrap items-stretch gap-1.5">
            {state.blocks.map((block, bIdx) => (
              <div
                key={block.id}
                className="flex items-stretch gap-1"
                style={{ flexGrow: block.beatsDuration, flexBasis: `${block.beatsDuration * 64}px` }}
              >
                {/* Optional Insert Slot before block */}
                <button
                  type="button"
                  onClick={() => setInsertIndex(insertIndex === bIdx ? null : bIdx)}
                  title="Insert before this block"
                  className={`flex w-5 shrink-0 items-center justify-center rounded-lg border text-[10px] font-bold transition ${
                    insertIndex === bIdx
                      ? 'border-sky-400 bg-sky-500/25 text-sky-300'
                      : 'border-dashed border-zinc-800 text-zinc-600 hover:border-zinc-600 hover:text-zinc-300'
                  }`}
                >
                  +
                </button>

                {/* Rhythm Block Card */}
                <div className="relative flex flex-1 flex-col rounded-xl border border-zinc-800 bg-zinc-950/90 p-1.5">
                  <div className="mb-1 flex items-center justify-between gap-1 px-0.5 text-[10px] text-zinc-500">
                    <span className="font-mono">
                      {block.beatsDuration}
                      {t.metronome.beatsUnit} · ÷{block.subdivisions.length}
                    </span>
                    {editMode === 'restDelete' && (
                      <button
                        type="button"
                        onClick={() => metronomeEngine.deleteBlock(block.id)}
                        aria-label="Delete block"
                        className="flex h-5 w-5 items-center justify-center rounded bg-rose-500/20 text-rose-300 hover:bg-rose-500/40"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>

                  {/* Subdivision Note Cells */}
                  <div
                    className="grid gap-1 flex-1"
                    style={{
                      gridTemplateColumns: `repeat(${block.subdivisions.length}, minmax(0, 1fr))`,
                    }}
                  >
                    {block.subdivisions.map((timbre, sIdx) => {
                      const isAccented = block.accents[sIdx] && timbre !== 'rest';
                      const key = `${block.id}:${sIdx}`;
                      return (
                        <button
                          key={sIdx}
                          ref={(el) => {
                            if (el) cellRefs.current.set(key, el);
                            else cellRefs.current.delete(key);
                          }}
                          type="button"
                          onClick={() => handleNoteClick(block.id, sIdx)}
                          className={`relative flex min-h-[44px] flex-col items-center justify-center rounded-lg border font-mono text-xs font-bold transition active:scale-95 data-[playing=true]:ring-2 data-[playing=true]:ring-white data-[playing=true]:scale-105 ${DRUM_BADGE_STYLE[timbre]}`}
                        >
                          {/* Accent top bar */}
                          <span
                            className={`mb-1 h-1 w-3.5 rounded-full ${
                              isAccented ? 'bg-amber-400 shadow-[0_0_6px_#fbbf24]' : 'bg-transparent'
                            }`}
                          />
                          <span>{DRUM_SHORT_CODE[timbre]}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            ))}

            {/* Trailing Auto-Pad Rest Indicator if Measure isn't Full */}
            {remainingBeats > 0 && (
              <div
                className="flex min-h-[68px] flex-col items-center justify-center rounded-xl border border-dashed border-zinc-800 bg-zinc-950/40 px-3 text-center text-[11px] text-zinc-500"
                style={{ flexGrow: remainingBeats, flexBasis: `${remainingBeats * 64}px` }}
              >
                <span className="font-mono text-zinc-400">
                  +{remainingBeats} {t.metronome.beatsUsed}
                </span>
                <span className="text-[10px]">{t.metronome.remainingPadRest}</span>
              </div>
            )}
          </div>

          <div className="text-[11px] text-zinc-500">
            {insertIndex !== null ? (
              <button
                type="button"
                onClick={() => setInsertIndex(null)}
                className="text-sky-400 underline"
              >
                {t.metronome.insertModeHint.replace('{n}', String(insertIndex + 1))}
              </button>
            ) : (
              <span>{t.metronome.appendModeHint}</span>
            )}
          </div>
        </div>

        {/* Flexible Rhythm Template Clipboard */}
        <div className="space-y-2 pb-2">
          <div className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
            {t.metronome.templateClipboard}
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {RHYTHM_TEMPLATES.map((tpl) => {
              const fits = canAddBlock(state.blocks, tpl.beatsDuration, totalBeats);
              return (
                <button
                  key={tpl.templateId}
                  type="button"
                  disabled={!fits}
                  onClick={() => handleTemplateClick(tpl.templateId)}
                  className="flex min-h-[52px] flex-col items-start justify-between rounded-xl border border-zinc-800 bg-zinc-900/70 px-2.5 py-2 text-left transition hover:border-emerald-500/50 hover:bg-zinc-800 active:scale-95 disabled:opacity-35 disabled:pointer-events-none"
                >
                  <span className="text-xs font-semibold text-zinc-100 leading-tight">
                    {getTemplateLabel(tpl.templateId)}
                  </span>
                  <span className="mt-1 font-mono text-[10px] text-zinc-400">
                    {tpl.beatsDuration}
                    {t.metronome.beatsUnit} · [{tpl.subdivisions.map((s) => DRUM_SHORT_CODE[s]).join('')}]
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Pattern Import / Export Modal */}
      {patternModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end lg:items-center justify-center bg-black/70 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          onClick={() => setPatternModalOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-t-2xl lg:rounded-2xl border border-zinc-800 bg-zinc-950 p-4 space-y-3 shadow-2xl pb-safe"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-zinc-800 pb-2.5">
              <h2 className="text-sm font-semibold text-zinc-100">
                {t.metronome.patternModal.title}
              </h2>
              <button
                type="button"
                onClick={() => setPatternModalOpen(false)}
                className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <textarea
              rows={4}
              value={patternCode}
              onChange={(e) => {
                setPatternCode(e.target.value);
                setPatternError(false);
              }}
              placeholder={t.metronome.patternModal.placeholder}
              className="w-full rounded-xl border border-zinc-800 bg-zinc-900 p-3 font-mono text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none"
            />

            {patternError && (
              <div className="text-xs text-rose-400">
                {t.metronome.patternModal.invalidError}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => void handleCopyCode()}
                className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 text-xs font-semibold text-zinc-100 hover:bg-zinc-800"
              >
                {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
                <span>
                  {copied ? t.metronome.patternModal.copied : t.metronome.patternModal.copyBtn}
                </span>
              </button>
              <button
                type="button"
                onClick={handleImportCode}
                className="min-h-[44px] rounded-xl bg-emerald-500 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
              >
                {t.metronome.patternModal.applyBtn}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
