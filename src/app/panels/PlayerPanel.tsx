import {
  AlertTriangle,
  Download,
  FolderOpen,
  Loader2,
  Minus,
  Pause,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  EQ_BAND_FREQUENCIES,
  PLAYER_SPEED_MAX,
  PLAYER_SPEED_MIN,
  formatTimeMMSS,
} from '../../core/audio-utils';
import type { VocalProcessMode } from '../../core/types';
import { playerEngine } from '../../engines/playerEngine';
import { useI18n } from '../../i18n/useI18n';
import { AudioExportModal } from '../components/AudioExportModal';
import { TransposeHelperCard } from '../components/TransposeHelperCard';
import { WaveformCanvas } from '../components/WaveformCanvas';
import { useAppStore } from '../stores/useAppStore';

type PlayerSubTab = 'speedPitch' | 'eq' | 'channelVocal';

const VOCAL_CYCLE: readonly VocalProcessMode[] = ['normal', 'remove', 'enhance'];
const SPEED_PRESETS = [0.5, 0.75, 0.85, 1.0, 1.25, 1.5] as const;

function formatEqFreq(hz: number): string {
  return hz >= 1000 ? `${hz / 1000}k` : `${hz}`;
}

export function PlayerPanel() {
  const { t } = useI18n();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [subTab, setSubTab] = useState<PlayerSubTab>('speedPitch');
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);

  const state = useSyncExternalStore(
    playerEngine.subscribe,
    playerEngine.getSnapshot,
    playerEngine.getSnapshot,
  );

  const temperament = useAppStore((s) => s.temperament);
  const a4Hz = useAppStore((s) => s.a4Hz);
  const globalKey = useAppStore((s) => s.globalKey);
  const activeTab = useAppStore((s) => s.activeTab);

  // Sync global tuning settings to PlayerEngine
  useEffect(() => {
    playerEngine.setTuningConfig({ temperament, a4Hz, tonicPitchClass: globalKey });
  }, [temperament, a4Hz, globalKey]);

  // Desktop keyboard shortcuts when PlayerPanel is active (SPEC §6.2)
  useEffect(() => {
    if (activeTab !== 'player') return;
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
      if (!state.trackId) return;

      if (e.code === 'Space') {
        e.preventDefault();
        void playerEngine.togglePlay();
      } else if (e.key === 'a' || e.key === 'A') {
        const pos = playerEngine.getPlaybackPositionSec();
        playerEngine.setLoopRange(pos, Math.max(pos + 0.2, state.loopB));
      } else if (e.key === 'b' || e.key === 'B') {
        const pos = playerEngine.getPlaybackPositionSec();
        playerEngine.setLoopRange(Math.min(state.loopA, Math.max(0, pos - 0.2)), pos);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        void playerEngine.seek(playerEngine.getPlaybackPositionSec() - 2);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        void playerEngine.seek(playerEngine.getPlaybackPositionSec() + 2);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        playerEngine.setSemitones(state.semitones + 1);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        playerEngine.setSemitones(state.semitones - 1);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab, state.loopA, state.loopB, state.semitones, state.trackId]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void playerEngine.loadFile(file);
    }
    e.target.value = '';
  };

  const cycleVocalMode = () => {
    const nextIdx = (VOCAL_CYCLE.indexOf(state.vocalMode) + 1) % VOCAL_CYCLE.length;
    playerEngine.setVocalMode(VOCAL_CYCLE[nextIdx]);
  };

  const hasTrack = Boolean(state.trackId && state.durationSec > 0);
  const speedPct = Math.round(state.speed * 100);

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Hidden file picker (relaxed accept for iOS Safari compatibility) */}
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*,.mp3,.wav,.m4a,.aac,.flac,.ogg"
        onChange={handleFileChange}
        className="hidden"
      />

      {/* Top Fixed Area: File Bar + Waveform + Transport */}
      <div className="shrink-0 space-y-2.5 border-b border-zinc-800/80 px-3 py-3 sm:px-4">
        {/* Track Title & Action Buttons */}
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-sm font-semibold text-zinc-100">
                {state.trackName ?? t.player.title}
              </h1>
              {state.isStreamingWav && (
                <span className="shrink-0 rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300">
                  {t.player.streamingWavBadge}
                </span>
              )}
            </div>
            {state.isLoading && (
              <div className="flex items-center gap-1.5 text-xs text-emerald-400">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>{t.player.loadingAudio}</span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setLibraryOpen(!libraryOpen)}
              className={`flex min-h-[44px] items-center gap-1 rounded-xl border px-2.5 text-xs font-medium transition ${
                libraryOpen
                  ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                  : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700'
              }`}
              title={t.player.libraryBtn}
            >
              <FolderOpen className="h-4 w-4" />
              <span className="hidden sm:inline">{t.player.libraryBtn}</span>
              {state.library.length > 0 && (
                <span className="font-mono text-[10px] text-zinc-400">
                  ({state.library.length})
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 px-3 text-xs font-medium text-zinc-100 transition hover:bg-zinc-800 active:scale-95"
            >
              <Upload className="h-4 w-4 text-emerald-400" />
              <span>{t.player.importBtn}</span>
            </button>

            <button
              type="button"
              disabled={!hasTrack}
              onClick={() => setExportOpen(true)}
              className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900 px-3 text-xs font-medium text-zinc-200 transition hover:border-zinc-700 hover:bg-zinc-800 disabled:opacity-40"
            >
              <Download className="h-4 w-4" />
              <span className="hidden sm:inline">{t.player.exportBtn}</span>
            </button>
          </div>
        </div>

        {/* Collapsible Offline Library List */}
        {libraryOpen && (
          <div className="max-h-36 overflow-y-auto rounded-xl border border-zinc-800 bg-zinc-900/90 p-2 space-y-1">
            {state.library.length === 0 ? (
              <div className="py-3 text-center text-xs text-zinc-500">
                {t.player.libraryEmpty}
              </div>
            ) : (
              state.library.map((item) => (
                <div
                  key={item.id}
                  className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs ${
                    state.trackId === item.id
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'text-zinc-300 hover:bg-zinc-800'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setLibraryOpen(false);
                      void playerEngine.loadFromLibrary(item.id);
                    }}
                    className="flex-1 truncate text-left font-medium min-h-[36px]"
                  >
                    {item.name}
                    <span className="ml-2 font-mono text-[10px] text-zinc-500">
                      {formatTimeMMSS(item.durationSec)}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void playerEngine.removeFromLibrary(item.id)}
                    aria-label="Delete track"
                    className="flex h-8 w-8 items-center justify-center rounded text-zinc-500 hover:bg-zinc-700 hover:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        )}

        {/* Long FLAC Warning or Decode Error */}
        {state.longFlacWarning && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <span>{t.player.longFlacWarning}</span>
          </div>
        )}
        {state.errorMessage && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-300">
            {state.errorMessage}
          </div>
        )}

        {/* High-Res Zoomable Waveform Canvas */}
        <WaveformCanvas
          durationSec={state.durationSec}
          loopA={state.loopA}
          loopB={state.loopB}
          loopEnabled={state.loopEnabled}
          hasTrack={hasTrack}
          onSeek={(sec) => void playerEngine.seek(sec)}
          onLoopChange={(a, b) => playerEngine.setLoopRange(a, b)}
        />

        {/* Transport & A-B Loop Control Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={!hasTrack}
              onClick={() => {
                const pos = playerEngine.getPlaybackPositionSec();
                playerEngine.setLoopRange(pos, Math.max(pos + 0.1, state.loopB));
              }}
              className="min-h-[44px] rounded-xl border border-zinc-800 bg-zinc-900 px-2.5 font-mono text-xs font-semibold text-emerald-400 hover:bg-zinc-800 disabled:opacity-40"
            >
              {t.player.setA}
            </button>
            <button
              type="button"
              disabled={!hasTrack}
              onClick={() => {
                const pos = playerEngine.getPlaybackPositionSec();
                playerEngine.setLoopRange(Math.min(state.loopA, Math.max(0, pos - 0.1)), pos);
              }}
              className="min-h-[44px] rounded-xl border border-zinc-800 bg-zinc-900 px-2.5 font-mono text-xs font-semibold text-sky-400 hover:bg-zinc-800 disabled:opacity-40"
            >
              {t.player.setB}
            </button>
            <button
              type="button"
              disabled={!hasTrack}
              onClick={() => playerEngine.setLoopEnabled(!state.loopEnabled)}
              aria-pressed={state.loopEnabled}
              className={`flex min-h-[44px] items-center gap-1 rounded-xl border px-2.5 text-xs font-semibold transition disabled:opacity-40 ${
                state.loopEnabled
                  ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-300'
                  : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Repeat className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{t.player.loopLabel}</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!hasTrack}
              onClick={() => playerEngine.stop()}
              aria-label="Stop"
              className="flex h-11 w-11 items-center justify-center rounded-full border border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-800 disabled:opacity-40"
            >
              <Square className="h-4 w-4 fill-current" />
            </button>
            <button
              type="button"
              disabled={!hasTrack}
              onClick={() => void playerEngine.togglePlay()}
              aria-label={state.isPlaying ? 'Pause' : 'Play'}
              className="flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500 text-zinc-950 shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-400 active:scale-95 disabled:opacity-40"
            >
              {state.isPlaying ? (
                <Pause className="h-5 w-5 fill-current" />
              ) : (
                <Play className="h-5 w-5 fill-current ml-0.5" />
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Bottom Area: 3 Segmented Control Sub-Groups */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-3 py-3 sm:px-4">
        <div className="grid shrink-0 grid-cols-3 gap-1 rounded-xl bg-zinc-900 p-1">
          {(['speedPitch', 'eq', 'channelVocal'] as readonly PlayerSubTab[]).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setSubTab(tab)}
              className={`min-h-[44px] rounded-lg px-2 text-xs font-medium transition ${
                subTab === tab
                  ? 'bg-zinc-800 text-emerald-400 shadow-xs'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {t.player.tabs[tab]}
            </button>
          ))}
        </div>

        <div className="mt-3 flex-1 overflow-y-auto space-y-3 pb-2">
          {/* Sub-Tab 1: Speed / Pitch + Scenario A Helper */}
          {subTab === 'speedPitch' && (
            <>
              {/* Speed Control (50% ~ 300%) */}
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-zinc-300">
                    {t.player.speedLabel}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-base font-bold text-emerald-400">
                      {speedPct}%
                    </span>
                    {speedPct !== 100 && (
                      <button
                        type="button"
                        onClick={() => playerEngine.setSpeed(1.0)}
                        className="rounded-md bg-zinc-800 px-2 py-0.5 text-[11px] text-zinc-300 hover:bg-zinc-700"
                      >
                        100%
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => playerEngine.setSpeed(state.speed - 0.05)}
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950 text-zinc-200 hover:bg-zinc-800"
                  >
                    <Minus className="h-4 w-4" />
                  </button>
                  <input
                    type="range"
                    min={PLAYER_SPEED_MIN}
                    max={PLAYER_SPEED_MAX}
                    step={0.01}
                    value={state.speed}
                    onChange={(e) => playerEngine.setSpeed(Number(e.target.value))}
                    className="flex-1 accent-emerald-500 touch-none"
                  />
                  <button
                    type="button"
                    onClick={() => playerEngine.setSpeed(state.speed + 0.05)}
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950 text-zinc-200 hover:bg-zinc-800"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>

                <div className="grid grid-cols-6 gap-1">
                  {SPEED_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => playerEngine.setSpeed(preset)}
                      className={`min-h-[34px] rounded-lg border font-mono text-[11px] font-medium transition ${
                        Math.abs(state.speed - preset) < 0.005
                          ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
                          : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {Math.round(preset * 100)}%
                    </button>
                  ))}
                </div>
              </div>

              {/* Pitch Control (±12 Semitones + ±50 Fine Cents + Temperament Toggle) */}
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-3 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-zinc-300">
                    {t.player.pitchLabel}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-base font-bold text-emerald-400">
                      {state.semitones > 0 ? `+${state.semitones}` : state.semitones} st
                    </span>
                    {(state.semitones !== 0 || state.fineCents !== 0) && (
                      <button
                        type="button"
                        onClick={() => {
                          playerEngine.setSemitones(0);
                          playerEngine.setFineCents(0);
                        }}
                        className="rounded-md bg-zinc-800 px-2 py-0.5 text-[11px] text-zinc-300 hover:bg-zinc-700"
                      >
                        {t.player.resetBtn}
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => playerEngine.setSemitones(state.semitones - 1)}
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950 text-zinc-200 hover:bg-zinc-800"
                  >
                    <Minus className="h-4 w-4" />
                  </button>
                  <input
                    type="range"
                    min={-12}
                    max={12}
                    step={1}
                    value={state.semitones}
                    onChange={(e) => playerEngine.setSemitones(Number(e.target.value))}
                    className="flex-1 accent-emerald-500 touch-none"
                  />
                  <button
                    type="button"
                    onClick={() => playerEngine.setSemitones(state.semitones + 1)}
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950 text-zinc-200 hover:bg-zinc-800"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>

                {/* Fine Cents (±50c) */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs text-zinc-400">
                    <span>{t.player.fineCentsLabel}</span>
                    <span className="font-mono text-zinc-200">
                      {state.fineCents > 0 ? `+${state.fineCents}` : state.fineCents} c
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-50}
                    max={50}
                    step={1}
                    value={state.fineCents}
                    onChange={(e) => playerEngine.setFineCents(Number(e.target.value))}
                    className="w-full accent-emerald-500 touch-none"
                  />
                </div>

                {/* Temperament Interval Toggle (Default OFF per SPEC §5C.2) */}
                <label className="flex min-h-[44px] cursor-pointer items-center justify-between rounded-lg border border-zinc-800 bg-zinc-950/70 px-3 text-xs text-zinc-300">
                  <div>
                    <div>{t.player.temperamentPitchToggle}</div>
                    <div className="font-mono text-[10px] text-zinc-500">
                      {t.player.effectiveShiftLabel}:{' '}
                      {state.effectiveTotalCents >= 0 ? '+' : ''}
                      {state.effectiveTotalCents.toFixed(1)} c (
                      {state.applyTemperamentShift
                        ? t.temperamentsShort[temperament]
                        : t.temperamentsShort['12-tet']}
                      )
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={state.applyTemperamentShift}
                    onChange={(e) => playerEngine.setApplyTemperamentShift(e.target.checked)}
                    className="h-4 w-4 accent-emerald-500"
                  />
                </label>
              </div>

              {/* Scenario A Instrument Transpose Helper */}
              <TransposeHelperCard
                scoreKey={state.scoreKey}
                onScoreKeyChange={(key) => playerEngine.setScoreKey(key)}
                onApplyTranspose={(st) => playerEngine.setSemitones(st)}
              />
            </>
          )}

          {/* Sub-Tab 2: PreAmp + 7-Band Graphic EQ */}
          {subTab === 'eq' && (
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-3 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-zinc-300">
                  {t.player.eq.preAmp}:{' '}
                  <span className="font-mono text-emerald-400">
                    {state.preAmpDb > 0 ? `+${state.preAmpDb}` : state.preAmpDb} dB
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => playerEngine.resetEqFlat()}
                  className="flex min-h-[36px] items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 text-xs text-zinc-200 hover:bg-zinc-800"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>{t.player.eq.flatReset}</span>
                </button>
              </div>

              <input
                type="range"
                min={-12}
                max={12}
                step={0.5}
                value={state.preAmpDb}
                onChange={(e) => playerEngine.setPreAmpDb(Number(e.target.value))}
                className="w-full accent-emerald-500 touch-none"
              />

              {/* 7 Vertical EQ Faders */}
              <div className="grid grid-cols-7 gap-1.5 pt-2">
                {EQ_BAND_FREQUENCIES.map((freq, idx) => {
                  const gain = state.eqGains[idx] ?? 0;
                  return (
                    <div key={freq} className="flex flex-col items-center gap-1.5">
                      <span className="font-mono text-[10px] text-emerald-400">
                        {gain > 0 ? `+${gain}` : gain}
                      </span>
                      <div className="flex h-36 items-center justify-center">
                        <input
                          type="range"
                          min={-12}
                          max={12}
                          step={0.5}
                          value={gain}
                          onChange={(e) => playerEngine.setEqBand(idx, Number(e.target.value))}
                          aria-label={`${freq} Hz`}
                          className="h-2 w-32 -rotate-90 accent-emerald-500 touch-none cursor-pointer"
                        />
                      </div>
                      <span className="font-mono text-[10px] text-zinc-400">
                        {formatEqFreq(freq)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Sub-Tab 3: Channel Mix & Single-Button Mutually-Exclusive Vocal Mode */}
          {subTab === 'channelVocal' && (
            <div className="space-y-3">
              {/* Single Mutually-Exclusive Vocal Mode Button */}
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-zinc-300">
                    {t.player.channel.vocalModeLabel}
                  </span>
                  {state.vocalMode === 'enhance' && (
                    <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                      {t.player.channel.experimentalTag}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={cycleVocalMode}
                  className={`min-h-[46px] w-full rounded-xl border px-4 text-sm font-semibold transition active:scale-[0.99] ${
                    state.vocalMode === 'normal'
                      ? 'border-zinc-700 bg-zinc-950 text-zinc-100 hover:bg-zinc-800'
                      : 'border-emerald-500 bg-emerald-500/20 text-emerald-300'
                  }`}
                >
                  {t.player.vocalMode[state.vocalMode]}
                </button>
              </div>

              {/* Arbitrary L/R Channel Mix Controls */}
              <div
                className={`rounded-xl border border-zinc-800 bg-zinc-900/50 p-3 space-y-3 transition ${
                  state.vocalMode !== 'normal' ? 'opacity-45 pointer-events-none' : ''
                }`}
              >
                {state.vocalMode !== 'normal' && (
                  <p className="text-[11px] text-amber-300">{t.player.channel.mixOverridden}</p>
                )}

                <div className="grid grid-cols-4 gap-1.5">
                  <button
                    type="button"
                    onClick={() => playerEngine.setChannelMix(1, 1, false)}
                    className={`min-h-[40px] rounded-lg border text-[11px] font-medium ${
                      state.leftWeight === 1 && state.rightWeight === 1 && !state.monoToBothEars
                        ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-300'
                    }`}
                  >
                    {t.player.channel.presets.stereo}
                  </button>
                  <button
                    type="button"
                    onClick={() => playerEngine.setChannelMix(1, 0, true)}
                    className={`min-h-[40px] rounded-lg border text-[11px] font-medium ${
                      state.leftWeight === 1 && state.rightWeight === 0 && state.monoToBothEars
                        ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-300'
                    }`}
                  >
                    {t.player.channel.presets.leftOnly}
                  </button>
                  <button
                    type="button"
                    onClick={() => playerEngine.setChannelMix(0, 1, true)}
                    className={`min-h-[40px] rounded-lg border text-[11px] font-medium ${
                      state.leftWeight === 0 && state.rightWeight === 1 && state.monoToBothEars
                        ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-300'
                    }`}
                  >
                    {t.player.channel.presets.rightOnly}
                  </button>
                  <button
                    type="button"
                    onClick={() => playerEngine.setChannelMix(1, 1, true)}
                    className={`min-h-[40px] rounded-lg border text-[11px] font-medium ${
                      state.leftWeight === 1 && state.rightWeight === 1 && state.monoToBothEars
                        ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-300'
                    }`}
                  >
                    {t.player.channel.presets.mono}
                  </button>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs text-zinc-300">
                    <span>{t.player.channel.leftGain}</span>
                    <span className="font-mono text-emerald-400">
                      {Math.round(state.leftWeight * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={state.leftWeight}
                    onChange={(e) =>
                      playerEngine.setChannelMix(
                        Number(e.target.value),
                        state.rightWeight,
                        state.monoToBothEars,
                      )
                    }
                    className="w-full accent-emerald-500 touch-none"
                  />
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs text-zinc-300">
                    <span>{t.player.channel.rightGain}</span>
                    <span className="font-mono text-emerald-400">
                      {Math.round(state.rightWeight * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={state.rightWeight}
                    onChange={(e) =>
                      playerEngine.setChannelMix(
                        state.leftWeight,
                        Number(e.target.value),
                        state.monoToBothEars,
                      )
                    }
                    className="w-full accent-emerald-500 touch-none"
                  />
                </div>

                <label className="flex min-h-[44px] cursor-pointer items-center justify-between rounded-lg border border-zinc-800 bg-zinc-950/70 px-3 text-xs text-zinc-300">
                  <span>{t.player.channel.monoOutput}</span>
                  <input
                    type="checkbox"
                    checked={state.monoToBothEars}
                    onChange={(e) =>
                      playerEngine.setChannelMix(
                        state.leftWeight,
                        state.rightWeight,
                        e.target.checked,
                      )
                    }
                    className="h-4 w-4 accent-emerald-500"
                  />
                </label>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Offline MP3 / FLAC Export Modal */}
      <AudioExportModal
        isOpen={exportOpen}
        onClose={() => setExportOpen(false)}
        isStreamingWav={state.isStreamingWav}
        loopA={state.loopA}
        loopB={state.loopB}
        durationSec={state.durationSec}
        exportProgress={state.exportProgress}
        onStartExport={(opts) => playerEngine.exportAudio(opts)}
      />
    </div>
  );
}
