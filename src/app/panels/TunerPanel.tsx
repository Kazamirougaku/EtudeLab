import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Mic,
  MicOff,
  Minus,
  Play,
  Plus,
  Square,
  Volume2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { buildChromaticPadItems } from '../../core/notation';
import {
  INSTRUMENT_PRESET_IDS,
  formatPitchClass,
  type InstrumentPresetId,
  type PitchDisplayMode,
} from '../../core/types';
import { droneEngine, type DroneTimbre } from '../../engines/droneEngine';
import { tunerEngine } from '../../engines/tunerEngine';
import { useI18n } from '../../i18n/useI18n';
import { JianpuNote } from '../components/JianpuNote';
import { TunerTrajectoryCanvas } from '../components/TunerTrajectoryCanvas';
import { useAppStore } from '../stores/useAppStore';

const PITCH_CLASSES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as const;

export function TunerPanel() {
  const { t } = useI18n();

  // Global Zustand settings
  const temperament = useAppStore((s) => s.temperament);
  const a4Hz = useAppStore((s) => s.a4Hz);
  const globalKey = useAppStore((s) => s.globalKey);
  const setGlobalKey = useAppStore((s) => s.setGlobalKey);
  const displayMode = useAppStore((s) => s.displayMode);
  const setDisplayMode = useAppStore((s) => s.setDisplayMode);
  const octaveShift = useAppStore((s) => s.octaveShift);
  const accidentalPref = useAppStore((s) => s.accidentalPref);

  // Engine low-frequency status subscriptions (never fired at 60fps)
  const tunerStatus = useSyncExternalStore(
    tunerEngine.subscribe,
    tunerEngine.getSnapshot,
    tunerEngine.getSnapshot,
  );
  const droneState = useSyncExternalStore(
    droneEngine.subscribe,
    droneEngine.getSnapshot,
    droneEngine.getSnapshot,
  );

  // Local UI state for collapsible drone bar & octave selection
  const [droneExpanded, setDroneExpanded] = useState(false);
  const [droneOctave, setDroneOctave] = useState(4);

  // Low-frequency detected note state (only updates when MIDI note or valid state changes)
  const [activeNote, setActiveNote] = useState<{ midi: number; isValid: boolean }>({
    midi: 69,
    isValid: false,
  });

  // Direct DOM refs for 60fps numeric readouts (zero React re-renders)
  const freqRef = useRef<HTMLSpanElement | null>(null);
  const targetHzRef = useRef<HTMLSpanElement | null>(null);
  const centsRef = useRef<HTMLSpanElement | null>(null);
  const statusPillRef = useRef<HTMLSpanElement | null>(null);

  // Sync global tuning config to both DroneEngine & TunerEngine
  useEffect(() => {
    const config = { temperament, a4Hz, tonicPitchClass: globalKey };
    droneEngine.setTuningConfig(config);
    tunerEngine.setTuningConfig(config);
  }, [temperament, a4Hz, globalKey]);

  // 60fps DOM readout synchronization loop (only updates React state if nearestMidi changes)
  useEffect(() => {
    let rafId = 0;
    let lastValid = false;
    let lastMidi = 69;
    let lastValidTime = 0;

    const updateReadout = () => {
      const frame = tunerEngine.getLatestFrame();
      const now = performance.now();

      if (frame.isValid) {
        lastValidTime = now;
        if (!lastValid || lastMidi !== frame.nearestMidi) {
          lastValid = true;
          lastMidi = frame.nearestMidi;
          setActiveNote({ midi: frame.nearestMidi, isValid: true });
        }

        if (freqRef.current) {
          freqRef.current.textContent = `${frame.frequencyHz.toFixed(1)} Hz`;
        }
        if (targetHzRef.current) {
          targetHzRef.current.textContent = `${frame.targetHz.toFixed(1)} Hz`;
        }
        if (centsRef.current) {
          const sign = frame.centsOffset >= 0 ? '+' : '';
          centsRef.current.textContent = `${sign}${frame.centsOffset.toFixed(1)} c`;
          const abs = Math.abs(frame.centsOffset);
          centsRef.current.className =
            abs <= 10
              ? 'font-mono text-lg font-bold text-emerald-400'
              : abs <= 25
                ? 'font-mono text-lg font-bold text-amber-400'
                : 'font-mono text-lg font-bold text-rose-400';
        }
        if (statusPillRef.current) {
          const abs = Math.abs(frame.centsOffset);
          if (abs <= 10) {
            statusPillRef.current.textContent = t.tuner.inTune;
            statusPillRef.current.className =
              'rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-400';
          } else if (frame.centsOffset > 0) {
            statusPillRef.current.textContent = t.tuner.sharp;
            statusPillRef.current.className =
              'rounded-full bg-rose-500/15 px-2.5 py-0.5 text-xs font-semibold text-rose-400';
          } else {
            statusPillRef.current.textContent = t.tuner.flat;
            statusPillRef.current.className =
              'rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-400';
          }
        }
      } else if (lastValid && now - lastValidTime > 450) {
        lastValid = false;
        setActiveNote((prev) => (prev.isValid ? { ...prev, isValid: false } : prev));
        if (freqRef.current) freqRef.current.textContent = '--- Hz';
        if (targetHzRef.current) targetHzRef.current.textContent = `A4 = ${a4Hz} Hz`;
        if (centsRef.current) {
          centsRef.current.textContent = '0.0 c';
          centsRef.current.className = 'font-mono text-lg font-bold text-zinc-500';
        }
        if (statusPillRef.current) {
          statusPillRef.current.textContent = tunerStatus.isRunning
            ? t.tuner.listening
            : t.tuner.micIdle;
          statusPillRef.current.className = 'text-xs text-zinc-500';
        }
      }

      rafId = window.requestAnimationFrame(updateReadout);
    };

    rafId = window.requestAnimationFrame(updateReadout);
    return () => window.cancelAnimationFrame(rafId);
  }, [a4Hz, t.tuner.flat, t.tuner.inTune, t.tuner.listening, t.tuner.micIdle, t.tuner.sharp, tunerStatus.isRunning]);

  // 12-semitone chromatic pad items for Drone (respecting Letter vs Jianpu/Dual ordering)
  const dronePadItems = useMemo(
    () =>
      buildChromaticPadItems(
        droneOctave,
        { jianpuKey: globalKey, octaveShift, accidentalPref },
        displayMode !== 'letter',
      ),
    [accidentalPref, displayMode, droneOctave, globalKey, octaveShift],
  );

  const handleDronePadClick = (midi: number) => {
    if (droneState.isPlaying && droneState.midi === midi) {
      droneEngine.stop();
    } else {
      void droneEngine.start(midi);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Top Scenario B Quick Bar: Preset + Display Mode + 1=X */}
      <div className="shrink-0 flex flex-wrap items-center gap-2 border-b border-zinc-800/80 px-3 py-2.5 sm:px-4">
        <select
          aria-label={t.tuner.presetLabel}
          value={tunerStatus.presetId}
          onChange={(e) => tunerEngine.setPreset(e.target.value as InstrumentPresetId)}
          className="min-h-[44px] rounded-xl border border-zinc-800 bg-zinc-900 px-3 text-xs font-medium text-zinc-200 focus:border-emerald-500 focus:outline-none"
        >
          {INSTRUMENT_PRESET_IDS.map((id) => (
            <option key={id} value={id}>
              {t.presets[id]}
            </option>
          ))}
        </select>

        {/* Display Mode Quick Switch */}
        <div className="flex rounded-xl bg-zinc-900 p-1">
          {(['letter', 'jianpu', 'dual'] as readonly PitchDisplayMode[]).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setDisplayMode(mode)}
              className={`min-h-[36px] rounded-lg px-2.5 text-xs font-medium transition ${
                displayMode === mode
                  ? 'bg-zinc-800 text-emerald-400'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {t.settings.displayMode[mode].split(' ')[0]}
            </button>
          ))}
        </div>

        {/* 1=X Quick Key Selector */}
        <select
          aria-label={t.tuner.quickKeyLabel}
          value={globalKey}
          onChange={(e) => setGlobalKey(Number(e.target.value))}
          className="min-h-[44px] rounded-xl border border-zinc-800 bg-zinc-900 px-2.5 font-mono text-xs font-semibold text-zinc-100 focus:border-emerald-500 focus:outline-none"
        >
          {PITCH_CLASSES.map((pc) => (
            <option key={pc} value={pc}>
              1={formatPitchClass(pc, accidentalPref)}
            </option>
          ))}
        </select>
      </div>

      {/* Main Tuner 2 Pitch Detection Zone */}
      <div className="flex-1 overflow-y-auto px-3 py-3 sm:px-4 space-y-3">
        {/* Error Banner */}
        {tunerStatus.errorCode && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{t.tuner.errors[tunerStatus.errorCode]}</span>
          </div>
        )}

        {/* Primary Pitch Readout Card */}
        <div className="rounded-2xl border border-zinc-800/90 bg-zinc-900/50 px-4 py-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-zinc-400">
              <span className="font-mono text-emerald-400">
                {t.temperamentsShort[temperament]}
              </span>
              {displayMode !== 'letter' && (
                <>
                  <span className="text-zinc-600">·</span>
                  <span className="font-mono text-zinc-300">
                    1={formatPitchClass(globalKey, accidentalPref)}
                  </span>
                </>
              )}
              <span className="text-zinc-600">·</span>
              <span className="font-mono text-zinc-400">A4={a4Hz}</span>
            </div>
            <span ref={statusPillRef} className="text-xs text-zinc-500">
              {tunerStatus.isRunning ? t.tuner.listening : t.tuner.micIdle}
            </span>
          </div>

          <div className="mt-2 flex items-center justify-between gap-4">
            {/* Large Anti-Breakage Pitch Display */}
            <div className="flex min-h-[96px] min-w-[96px] items-center justify-center">
              {activeNote.isValid ? (
                <JianpuNote
                  midi={activeNote.midi}
                  displayMode={displayMode}
                  jianpuKey={globalKey}
                  octaveShift={octaveShift}
                  accidentalPref={accidentalPref}
                  size="xl"
                  className="text-zinc-100"
                />
              ) : (
                <span className="font-mono text-5xl font-bold text-zinc-700">--</span>
              )}
            </div>

            {/* Live Frequency & Cents Metrics (60fps ref-updated) */}
            <div className="flex flex-col items-end gap-1.5 text-right">
              <span ref={centsRef} className="font-mono text-lg font-bold text-zinc-500">
                0.0 c
              </span>
              <span ref={freqRef} className="font-mono text-sm font-medium text-zinc-200">
                --- Hz
              </span>
              <span className="font-mono text-[11px] text-zinc-500">
                {t.tuner.targetLabel}:{' '}
                <span ref={targetHzRef} className="text-zinc-400">
                  A4 = {a4Hz} Hz
                </span>
              </span>
            </div>
          </div>
        </div>

        {/* 60fps Dynamic Intonation Meter + Soundcorset Scrolling Trajectory Canvas */}
        <div className="rounded-2xl border border-zinc-800/90 bg-zinc-900/40 pt-1 pb-2">
          <TunerTrajectoryCanvas
            isRunning={tunerStatus.isRunning}
            displayMode={displayMode}
            jianpuKey={globalKey}
            octaveShift={octaveShift}
            accidentalPref={accidentalPref}
          />
        </div>

        {/* Microphone Start / Stop Button */}
        <div className="flex justify-center pt-1">
          <button
            type="button"
            onClick={() => void tunerEngine.toggle()}
            className={`flex min-h-[48px] items-center gap-2 rounded-full px-6 text-sm font-semibold transition active:scale-[0.98] ${
              tunerStatus.isRunning
                ? 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-500/50 hover:bg-rose-500/30'
                : 'bg-emerald-500 text-zinc-950 hover:bg-emerald-400 shadow-lg shadow-emerald-500/15'
            }`}
          >
            {tunerStatus.isRunning ? (
              <>
                <MicOff className="h-4 w-4" />
                <span>{t.tuner.micStop}</span>
              </>
            ) : (
              <>
                <Mic className="h-4 w-4" />
                <span>{t.tuner.micStart}</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Bottom Collapsible Tuner 1 Continuous Drone Panel */}
      <div className="shrink-0 border-t border-zinc-800 bg-zinc-900/95">
        {/* Collapsed Single-Line Mini Bar */}
        <div className="flex min-h-[52px] items-center gap-2 px-3">
          <button
            type="button"
            onClick={() => void droneEngine.toggle()}
            aria-label={droneState.isPlaying ? 'Stop Drone' : 'Play Drone'}
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition active:scale-95 ${
              droneState.isPlaying
                ? 'bg-emerald-500 text-zinc-950 shadow-md shadow-emerald-500/25'
                : 'border border-zinc-700 bg-zinc-800 text-emerald-400 hover:bg-zinc-700'
            }`}
          >
            {droneState.isPlaying ? (
              <Square className="h-4 w-4 fill-current" />
            ) : (
              <Play className="h-4 w-4 fill-current ml-0.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setDroneExpanded(!droneExpanded)}
            className="flex min-h-[44px] flex-1 items-center justify-between gap-2 rounded-lg px-2 text-xs font-medium text-zinc-200 transition hover:bg-zinc-800/60"
          >
            <span className="flex items-center gap-2 min-w-0">
              <span className="font-semibold text-zinc-100">{t.tuner.droneCollapsedLabel}</span>
              <span className="text-zinc-600">|</span>
              <span className="text-zinc-400">
                {droneState.timbre === 'flute'
                  ? t.tuner.droneTimbreFlute
                  : t.tuner.droneTimbreSine}
              </span>
              <span className="text-zinc-600">|</span>
              <JianpuNote
                midi={droneState.midi}
                displayMode={displayMode}
                jianpuKey={globalKey}
                octaveShift={octaveShift}
                accidentalPref={accidentalPref}
                size="xs"
                dualLayout="inline"
                className="text-emerald-300"
              />
              <span className="hidden sm:inline font-mono text-[11px] text-zinc-500">
                ({droneState.frequencyHz.toFixed(1)} Hz)
              </span>
            </span>
            {droneExpanded ? (
              <ChevronDown className="h-4 w-4 shrink-0 text-zinc-400" />
            ) : (
              <ChevronUp className="h-4 w-4 shrink-0 text-zinc-400" />
            )}
          </button>
        </div>

        {/* Expanded Drone Control Panel: Timbre + Octave + Volume + Full 12-Semitone Pad */}
        {droneExpanded && (
          <div className="border-t border-zinc-800 px-3 py-3 space-y-3 bg-zinc-950/70">
            {/* Timbre, Octave, Volume Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              {/* Timbre Toggle */}
              <div className="flex rounded-xl bg-zinc-900 p-1">
                {(['flute', 'sine'] as readonly DroneTimbre[]).map((timbre) => (
                  <button
                    key={timbre}
                    type="button"
                    onClick={() => droneEngine.setTimbre(timbre)}
                    className={`min-h-[36px] rounded-lg px-3 text-xs font-medium transition ${
                      droneState.timbre === timbre
                        ? 'bg-zinc-800 text-emerald-400'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {timbre === 'flute'
                      ? t.tuner.droneTimbreFlute
                      : t.tuner.droneTimbreSine}
                  </button>
                ))}
              </div>

              {/* Octave Stepper (2 ~ 6) */}
              <div className="flex items-center gap-1 rounded-xl border border-zinc-800 bg-zinc-900 px-1.5 py-1">
                <button
                  type="button"
                  onClick={() => setDroneOctave((o) => Math.max(2, o - 1))}
                  aria-label="Octave Down"
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-300 hover:bg-zinc-800"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <span className="min-w-[44px] text-center font-mono text-xs font-semibold text-zinc-200">
                  {t.tuner.droneOctave} {droneOctave}
                </span>
                <button
                  type="button"
                  onClick={() => setDroneOctave((o) => Math.min(6, o + 1))}
                  aria-label="Octave Up"
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-300 hover:bg-zinc-800"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Volume Slider */}
              <div className="flex flex-1 min-w-[130px] items-center gap-2">
                <Volume2 className="h-4 w-4 shrink-0 text-zinc-400" />
                <input
                  type="range"
                  aria-label={t.tuner.droneVolume}
                  min={0}
                  max={1}
                  step={0.02}
                  value={droneState.volume}
                  onChange={(e) => droneEngine.setVolume(Number(e.target.value))}
                  className="w-full accent-emerald-500 touch-none"
                />
              </div>
            </div>

            {/* Subtle Vibrato Slider for Flute Timbre */}
            {droneState.timbre === 'flute' && (
              <div className="flex items-center gap-3 text-xs text-zinc-400">
                <span className="shrink-0">{t.tuner.droneVibrato}</span>
                <input
                  type="range"
                  aria-label={t.tuner.droneVibrato}
                  min={0}
                  max={12}
                  step={0.5}
                  value={droneState.vibratoDepthCents}
                  onChange={(e) => droneEngine.setVibratoDepthCents(Number(e.target.value))}
                  className="flex-1 accent-emerald-500 touch-none"
                />
                <span className="w-10 text-right font-mono text-[11px] text-zinc-400">
                  ±{droneState.vibratoDepthCents.toFixed(1)}c
                </span>
              </div>
            )}

            {/* Complete 12-Semitone Pitch Pad */}
            <div className="grid grid-cols-6 gap-1.5">
              {dronePadItems.map((item) => {
                const isSelected = droneState.midi === item.midi;
                const isActive = isSelected && droneState.isPlaying;
                return (
                  <button
                    key={item.midi}
                    type="button"
                    onClick={() => handleDronePadClick(item.midi)}
                    className={`flex min-h-[50px] flex-col items-center justify-center rounded-xl border px-1 py-1 transition active:scale-95 ${
                      isActive
                        ? 'border-emerald-400 bg-emerald-500/25 text-emerald-200 ring-1 ring-emerald-400/50'
                        : isSelected
                          ? 'border-emerald-500/50 bg-zinc-800 text-emerald-300'
                          : item.isDiatonic
                            ? 'border-zinc-800 bg-zinc-900 text-zinc-100 hover:border-zinc-700'
                            : 'border-zinc-800/70 bg-zinc-950 text-zinc-400 hover:border-zinc-700'
                    }`}
                  >
                    <JianpuNote
                      midi={item.midi}
                      displayMode={displayMode}
                      jianpuKey={globalKey}
                      octaveShift={octaveShift}
                      accidentalPref={accidentalPref}
                      jianpuOverride={item.jianpu}
                      size="xs"
                    />
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
