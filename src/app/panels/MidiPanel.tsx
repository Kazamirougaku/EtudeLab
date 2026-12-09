import {
  Minus,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { formatTimeMMSS } from '../../core/audio-utils';
import { MIDI_SPEED_MAX, MIDI_SPEED_MIN, getActiveKeyMarker } from '../../core/midi';
import { formatPitchClass, normalizePitchClass } from '../../core/types';
import {
  midiPlayerEngine,
  type ActiveMidiNoteInfo,
  type MidiTimbre,
} from '../../engines/midiPlayerEngine';
import { useI18n } from '../../i18n/useI18n';
import { JianpuNote } from '../components/JianpuNote';
import { TransposeHelperCard } from '../components/TransposeHelperCard';
import { useAppStore } from '../stores/useAppStore';

const PITCH_CLASSES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as const;

export function MidiPanel() {
  const { t } = useI18n();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const progressBarRef = useRef<HTMLInputElement | null>(null);
  const timeTextRef = useRef<HTMLSpanElement | null>(null);

  const state = useSyncExternalStore(
    midiPlayerEngine.subscribe,
    midiPlayerEngine.getSnapshot,
    midiPlayerEngine.getSnapshot,
  );

  const temperament = useAppStore((s) => s.temperament);
  const a4Hz = useAppStore((s) => s.a4Hz);
  const globalKey = useAppStore((s) => s.globalKey);
  const displayMode = useAppStore((s) => s.displayMode);
  const octaveShift = useAppStore((s) => s.octaveShift);
  const accidentalPref = useAppStore((s) => s.accidentalPref);
  const activeTab = useAppStore((s) => s.activeTab);

  // Low-frequency live highlight state (only updates when active note actually changes)
  const [liveNote, setLiveNote] = useState<ActiveMidiNoteInfo | null>(null);

  // Add modulation marker form state
  const [newMarkerBar, setNewMarkerBar] = useState(2);
  const [newMarkerTonic, setNewMarkerTonic] = useState(0);
  const [newMarkerMode, setNewMarkerMode] = useState<'major' | 'minor'>('major');

  // Sync global tuning config to MidiPlayerEngine
  useEffect(() => {
    midiPlayerEngine.setTuningConfig({ temperament, a4Hz, tonicPitchClass: globalKey });
  }, [temperament, a4Hz, globalKey]);

  // 60fps progress bar + low-frequency active note sync (holds last note across short articulation gaps to prevent jumping)
  useEffect(() => {
    let rafId = 0;
    let lastNoteKey = '';

    const tick = () => {
      const pos = midiPlayerEngine.getPlaybackTimeSec();
      const dur = state.durationSec;

      if (progressBarRef.current && dur > 0) {
        progressBarRef.current.value = String(pos);
      }
      if (timeTextRef.current) {
        timeTextRef.current.textContent = `${formatTimeMMSS(pos, true)} / ${formatTimeMMSS(dur, true)}`;
      }

      const active = midiPlayerEngine.getActiveTopNote();
      if (active) {
        const key = `${active.note.startSec}:${active.soundingMidi}:${active.tuning.temperament}:${active.tuning.tonicPitchClass}`;
        if (key !== lastNoteKey) {
          lastNoteKey = key;
          setLiveNote(active);
        }
      } else if (!state.isPlaying && lastNoteKey !== '') {
        lastNoteKey = '';
        setLiveNote(null);
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [state.durationSec, state.isPlaying]);

  // Desktop keyboard shortcuts when MidiPanel is active
  useEffect(() => {
    if (activeTab !== 'midi') return;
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
      if (!state.sequence) return;

      if (e.code === 'Space') {
        e.preventDefault();
        void midiPlayerEngine.togglePlay();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        midiPlayerEngine.setSemitones(state.semitones + 1);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        midiPlayerEngine.setSemitones(state.semitones - 1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        midiPlayerEngine.seek(midiPlayerEngine.getPlaybackTimeSec() - 2);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        midiPlayerEngine.seek(midiPlayerEngine.getPlaybackTimeSec() + 2);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab, state.semitones, state.sequence]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void midiPlayerEngine.loadMidiFile(file);
    }
    e.target.value = '';
  };

  const seq = state.sequence;
  const scaledBpm = seq ? Math.round(seq.bpm * state.speed) : 0;
  const isGlobalJustIntonation = temperament === 'just-intonation';
  const effectiveDynamicJi = isGlobalJustIntonation && state.dynamicJustIntonation;

  const activeMarkerLabel = (() => {
    if (!liveNote || !seq) return '';
    if (!effectiveDynamicJi) {
      return t.temperamentsShort[temperament];
    }
    const marker = getActiveKeyMarker(
      seq.keyMarkers,
      liveNote.note.measureIndex,
      state.semitones,
    );
    const keyName = formatPitchClass(marker.tonicPitchClass, accidentalPref);
    const modeName = marker.mode === 'major' ? t.midi.major : t.midi.minor;
    return `${t.midi.activeTuningDynamic} · ${keyName} ${modeName}`;
  })();

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <input
        ref={fileInputRef}
        type="file"
        accept=".mid,.midi,audio/midi,audio/x-midi"
        onChange={handleFileChange}
        className="hidden"
      />

      {/* Top Area: Import + Track + Timbre + Transport + Live Note Highlight Bar */}
      <div className="shrink-0 space-y-2.5 border-b border-zinc-800/80 px-3 py-3 sm:px-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-sm font-semibold text-zinc-100">
              {seq ? seq.name : t.midi.title}
            </h1>
            {!seq && <p className="truncate text-xs text-zinc-500">{t.midi.noFileLoaded}</p>}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => midiPlayerEngine.loadDemoSequence()}
              className="flex min-h-[42px] items-center gap-1 rounded-xl border border-zinc-800 bg-zinc-900 px-2.5 text-xs font-medium text-sky-300 hover:bg-zinc-800 active:scale-95"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{t.midi.loadDemoBtn}</span>
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex min-h-[42px] items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 px-3 text-xs font-medium text-zinc-100 hover:bg-zinc-800 active:scale-95"
            >
              <Upload className="h-4 w-4 text-emerald-400" />
              <span>{t.midi.importBtn}</span>
            </button>
          </div>
        </div>

        {state.errorMessage && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-300">
            {state.errorMessage}
          </div>
        )}

        {/* Track Selector + Flute/Piano + Transport */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {/* Timbre Switch */}
            <div className="flex rounded-xl bg-zinc-900 p-1">
              {(['flute', 'piano'] as readonly MidiTimbre[]).map((timbre) => (
                <button
                  key={timbre}
                  type="button"
                  onClick={() => midiPlayerEngine.setTimbre(timbre)}
                  className={`min-h-[36px] rounded-lg px-3 text-xs font-medium transition ${
                    state.timbre === timbre
                      ? 'bg-zinc-800 text-emerald-400'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {timbre === 'flute' ? t.midi.timbreFlute : t.midi.timbrePiano}
                </button>
              ))}
            </div>

            {/* Multi-Track Selector */}
            {seq && seq.tracks.length > 0 && (
              <select
                aria-label={t.midi.trackLabel}
                value={seq.selectedTrackIndex}
                onChange={(e) => midiPlayerEngine.selectTrack(Number(e.target.value))}
                className="min-h-[40px] max-w-[200px] rounded-xl border border-zinc-800 bg-zinc-900 px-2.5 text-xs text-zinc-200 focus:border-emerald-500 focus:outline-none"
              >
                {seq.tracks.map((tr) => (
                  <option key={tr.index} value={tr.index} disabled={tr.noteCount === 0}>
                    #{tr.index + 1} {tr.name} ({tr.noteCount} {t.midi.notesCount})
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Transport + Volume */}
          <div className="flex items-center gap-2">
            <div className="hidden sm:flex items-center gap-1.5 w-24">
              <Volume2 className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={state.volume}
                onChange={(e) => midiPlayerEngine.setVolume(Number(e.target.value))}
                aria-label={t.midi.volumeLabel}
                className="w-full accent-emerald-500 touch-none"
              />
            </div>

            <button
              type="button"
              disabled={!seq}
              onClick={() => midiPlayerEngine.stop()}
              aria-label="Stop MIDI"
              className="flex h-10 w-10 items-center justify-center rounded-full border border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-800 disabled:opacity-40"
            >
              <Square className="h-4 w-4 fill-current" />
            </button>
            <button
              type="button"
              disabled={!seq}
              onClick={() => void midiPlayerEngine.togglePlay()}
              aria-label={state.isPlaying ? 'Pause MIDI' : 'Play MIDI'}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-emerald-500 text-zinc-950 shadow-lg shadow-emerald-500/20 hover:bg-emerald-400 active:scale-95 disabled:opacity-40"
            >
              {state.isPlaying ? (
                <Pause className="h-5 w-5 fill-current" />
              ) : (
                <Play className="h-5 w-5 fill-current ml-0.5" />
              )}
            </button>
          </div>
        </div>

        {/* Seekable Progress Bar */}
        {seq && (
          <div className="space-y-1">
            <input
              ref={progressBarRef}
              type="range"
              min={0}
              max={Math.max(0.1, state.durationSec)}
              step={0.05}
              defaultValue={0}
              onChange={(e) => midiPlayerEngine.seek(Number(e.target.value))}
              aria-label="MIDI Seek"
              className="w-full accent-emerald-500 touch-none"
            />
            <div className="flex items-center justify-between font-mono text-[11px] text-zinc-400">
              <span ref={timeTextRef}>00:00.0 / {formatTimeMMSS(state.durationSec, true)}</span>
              <span>{scaledBpm} BPM ({Math.round(state.speed * 100)}%)</span>
            </div>
          </div>
        )}

        {/* Live Playing Note Highlight Bar (Fixed height h-[116px] prevents vertical jumping in dual mode) */}
        <div className="flex h-[116px] shrink-0 items-center justify-between gap-3 overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/60 px-4">
          {liveNote ? (
            <>
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex h-[100px] w-[72px] shrink-0 items-center justify-center">
                  <JianpuNote
                    midi={liveNote.soundingMidi}
                    displayMode={displayMode}
                    jianpuKey={globalKey}
                    octaveShift={octaveShift}
                    accidentalPref={accidentalPref}
                    size="lg"
                    className="text-emerald-400"
                  />
                </div>
                <div className="space-y-0.5 min-w-0">
                  <div className="font-mono text-sm font-semibold text-zinc-100">
                    {liveNote.frequencyHz.toFixed(1)} Hz
                  </div>
                  <div className="text-[11px] text-zinc-400">
                    {t.midi.measurePrefix} {liveNote.note.measureIndex + 1} {t.midi.measureSuffix}
                  </div>
                </div>
              </div>
              <div className="text-right shrink-0">
                <span className="inline-block rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 font-mono text-[11px] font-semibold text-emerald-300">
                  {activeMarkerLabel}
                </span>
              </div>
            </>
          ) : (
            <div className="w-full text-center text-xs text-zinc-500">
              {t.midi.liveHighlightIdle}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Scrollable Area: Speed/Transpose + Scenario A Helper + Dynamic JI Key Markers */}
      <div className="flex-1 overflow-y-auto px-3 py-3 sm:px-4 space-y-3">
        {/* Speed (50% ~ 300%) + Transpose (±12 st) + Fine Cents (±50c) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {/* Speed */}
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-3 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-zinc-300">{t.midi.speedLabel}</span>
              <span className="font-mono font-bold text-emerald-400">
                {Math.round(state.speed * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={MIDI_SPEED_MIN}
              max={MIDI_SPEED_MAX}
              step={0.05}
              value={state.speed}
              onChange={(e) => midiPlayerEngine.setSpeed(Number(e.target.value))}
              className="w-full accent-emerald-500 touch-none"
            />
          </div>

          {/* Transpose & Fine Cents */}
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-3 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-zinc-300">{t.midi.transposeLabel}</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => midiPlayerEngine.setSemitones(state.semitones - 1)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950 text-zinc-200 hover:bg-zinc-800"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <span className="min-w-[46px] text-center font-mono font-bold text-emerald-400">
                  {state.semitones > 0 ? `+${state.semitones}` : state.semitones} st
                </span>
                <button
                  type="button"
                  onClick={() => midiPlayerEngine.setSemitones(state.semitones + 1)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950 text-zinc-200 hover:bg-zinc-800"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <div className="flex items-center gap-2 text-[11px] text-zinc-400">
              <span className="shrink-0">{t.midi.fineCentsLabel}</span>
              <input
                type="range"
                min={-50}
                max={50}
                step={1}
                value={state.fineCents}
                onChange={(e) => midiPlayerEngine.setFineCents(Number(e.target.value))}
                className="flex-1 accent-emerald-500 touch-none"
              />
              <span className="w-10 text-right font-mono text-zinc-200">
                {state.fineCents > 0 ? `+${state.fineCents}` : state.fineCents}c
              </span>
            </div>
          </div>
        </div>

        {/* Scenario A Instrument Transpose Helper */}
        <TransposeHelperCard
          scoreKey={state.scoreKey}
          onScoreKeyChange={(key) => midiPlayerEngine.setScoreKey(key)}
          onApplyTranspose={(st) => midiPlayerEngine.setSemitones(st)}
        />

        {/* Dynamic Adaptive Just Intonation Toggle & Key Markers List (SPEC v1.1.1 §4) */}
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-3 space-y-3">
          <label
            className={`flex min-h-[44px] items-start justify-between gap-3 ${
              isGlobalJustIntonation ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'
            }`}
          >
            <div>
              <div className="text-xs font-semibold text-zinc-100">
                {t.midi.dynamicJustIntonation}
              </div>
              <div className="text-[11px] text-zinc-400 mt-0.5">
                {isGlobalJustIntonation ? t.midi.dynamicJiHint : t.midi.dynamicJiDisabledHint}
              </div>
            </div>
            <input
              type="checkbox"
              disabled={!isGlobalJustIntonation}
              checked={effectiveDynamicJi}
              onChange={(e) => midiPlayerEngine.setDynamicJustIntonation(e.target.checked)}
              className="mt-1 h-4 w-4 shrink-0 accent-emerald-500 disabled:opacity-50"
            />
          </label>

          {seq && (
            <div className="border-t border-zinc-800 pt-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-zinc-300">
                  {t.midi.keyMarkersTitle}
                </span>
                <button
                  type="button"
                  onClick={() => midiPlayerEngine.rescanKeyMarkers()}
                  className="flex min-h-[34px] items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 text-[11px] text-zinc-300 hover:bg-zinc-800"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>{t.midi.rescanBtn}</span>
                </button>
              </div>

              {/* Markers Rows */}
              <div className="space-y-1.5">
                {seq.keyMarkers.map((marker, idx) => {
                  const shiftedTonic = normalizePitchClass(
                    marker.tonicPitchClass + state.semitones,
                  );
                  return (
                    <div
                      key={`${marker.measureIndex}-${idx}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-950/70 px-2.5 py-2 text-xs"
                    >
                      <span className="font-mono font-semibold text-emerald-400 min-w-[74px]">
                        {t.midi.measurePrefix} {marker.measureIndex + 1} {t.midi.measureSuffix}
                      </span>

                      <div className="flex items-center gap-1.5">
                        <select
                          value={marker.tonicPitchClass}
                          onChange={(e) =>
                            midiPlayerEngine.updateKeyMarker(idx, {
                              tonicPitchClass: Number(e.target.value),
                            })
                          }
                          className="min-h-[36px] rounded-lg border border-zinc-800 bg-zinc-900 px-2 font-mono text-xs text-zinc-100"
                        >
                          {PITCH_CLASSES.map((pc) => (
                            <option key={pc} value={pc}>
                              {formatPitchClass(pc, accidentalPref)}
                            </option>
                          ))}
                        </select>

                        <button
                          type="button"
                          onClick={() =>
                            midiPlayerEngine.updateKeyMarker(idx, {
                              mode: marker.mode === 'major' ? 'minor' : 'major',
                            })
                          }
                          className="min-h-[36px] rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 text-xs text-zinc-200 hover:bg-zinc-800"
                        >
                          {marker.mode === 'major' ? t.midi.major : t.midi.minor}
                        </button>

                        {state.semitones !== 0 && (
                          <span className="font-mono text-[11px] text-sky-300">
                            → {t.midi.soundingKeyPrefix}{' '}
                            {formatPitchClass(shiftedTonic, accidentalPref)}
                          </span>
                        )}

                        {idx > 0 && (
                          <button
                            type="button"
                            onClick={() => midiPlayerEngine.removeKeyMarker(idx)}
                            aria-label="Remove key marker"
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-800 hover:text-rose-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Add Modulation Marker Form */}
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <input
                  type="number"
                  min={1}
                  max={Math.max(1, state.totalMeasures)}
                  value={newMarkerBar}
                  onChange={(e) => setNewMarkerBar(Math.max(1, Number(e.target.value)))}
                  aria-label="Measure number"
                  className="min-h-[38px] w-16 rounded-lg border border-zinc-800 bg-zinc-950 px-2 font-mono text-xs text-zinc-100"
                />
                <select
                  value={newMarkerTonic}
                  onChange={(e) => setNewMarkerTonic(Number(e.target.value))}
                  className="min-h-[38px] rounded-lg border border-zinc-800 bg-zinc-950 px-2 font-mono text-xs text-zinc-100"
                >
                  {PITCH_CLASSES.map((pc) => (
                    <option key={pc} value={pc}>
                      {formatPitchClass(pc, accidentalPref)}
                    </option>
                  ))}
                </select>
                <select
                  value={newMarkerMode}
                  onChange={(e) => setNewMarkerMode(e.target.value as 'major' | 'minor')}
                  className="min-h-[38px] rounded-lg border border-zinc-800 bg-zinc-950 px-2 text-xs text-zinc-100"
                >
                  <option value="major">{t.midi.major}</option>
                  <option value="minor">{t.midi.minor}</option>
                </select>
                <button
                  type="button"
                  onClick={() =>
                    midiPlayerEngine.addKeyMarker(
                      newMarkerBar - 1,
                      newMarkerTonic,
                      newMarkerMode,
                    )
                  }
                  className="min-h-[38px] rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25"
                >
                  + {t.midi.addMarkerBtn}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
