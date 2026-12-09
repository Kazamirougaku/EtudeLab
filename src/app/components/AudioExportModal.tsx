import { AlertTriangle, Download, Loader2, X } from 'lucide-react';
import { useState } from 'react';
import { formatTimeMMSS } from '../../core/audio-utils';
import type { ExportFormat, Mp3Bitrate } from '../../engines/audioExportEngine';
import { useI18n } from '../../i18n/useI18n';

export interface AudioExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  isStreamingWav: boolean;
  loopA: number;
  loopB: number;
  durationSec: number;
  exportProgress: { active: boolean; percent: number; stage: 'rendering' | 'encoding' };
  onStartExport: (options: {
    format: ExportFormat;
    mp3Bitrate: Mp3Bitrate;
    range: 'ab' | 'full';
  }) => Promise<void>;
}

export function AudioExportModal({
  isOpen,
  onClose,
  isStreamingWav,
  loopA,
  loopB,
  durationSec,
  exportProgress,
  onStartExport,
}: AudioExportModalProps) {
  const { t } = useI18n();
  const [format, setFormat] = useState<ExportFormat>('mp3');
  const [mp3Bitrate, setMp3Bitrate] = useState<Mp3Bitrate>(192);
  const [range, setRange] = useState<'ab' | 'full'>(isStreamingWav ? 'ab' : 'full');
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleExport = async () => {
    setError(null);
    try {
      await onStartExport({ format, mp3Bitrate, range });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end lg:items-center justify-center bg-black/70 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={t.player.exportModal.title}
      onClick={() => {
        if (!exportProgress.active) onClose();
      }}
    >
      <div
        className="w-full max-w-md rounded-t-2xl lg:rounded-2xl border border-zinc-800 bg-zinc-950 p-4 space-y-4 shadow-2xl pb-safe"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
          <h2 className="text-base font-semibold text-zinc-100">{t.player.exportModal.title}</h2>
          <button
            type="button"
            disabled={exportProgress.active}
            onClick={onClose}
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 disabled:opacity-40"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Format Selection */}
        <div className="space-y-2">
          <div className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
            {t.player.exportModal.formatLabel}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={exportProgress.active}
              onClick={() => setFormat('mp3')}
              className={`min-h-[60px] rounded-xl border p-3 text-left transition ${
                format === 'mp3'
                  ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                  : 'border-zinc-800 bg-zinc-900 text-zinc-300'
              }`}
            >
              <div className="text-sm font-bold">MP3</div>
              <div className="text-[11px] text-zinc-400 mt-0.5">
                {t.player.exportModal.mp3Desc}
              </div>
            </button>
            <button
              type="button"
              disabled={exportProgress.active}
              onClick={() => setFormat('flac')}
              className={`min-h-[60px] rounded-xl border p-3 text-left transition ${
                format === 'flac'
                  ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                  : 'border-zinc-800 bg-zinc-900 text-zinc-300'
              }`}
            >
              <div className="text-sm font-bold">FLAC</div>
              <div className="text-[11px] text-zinc-400 mt-0.5">
                {t.player.exportModal.flacDesc}
              </div>
            </button>
          </div>
        </div>

        {/* MP3 Bitrate */}
        {format === 'mp3' && (
          <div className="space-y-2">
            <div className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              {t.player.exportModal.bitrateLabel}
            </div>
            <div className="grid grid-cols-2 gap-2">
              {([192, 320] as readonly Mp3Bitrate[]).map((kbps) => (
                <button
                  key={kbps}
                  type="button"
                  disabled={exportProgress.active}
                  onClick={() => setMp3Bitrate(kbps)}
                  className={`min-h-[44px] rounded-xl border font-mono text-xs font-semibold transition ${
                    mp3Bitrate === kbps
                      ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                      : 'border-zinc-800 bg-zinc-900 text-zinc-300'
                  }`}
                >
                  {kbps} kbps
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Export Range */}
        <div className="space-y-2">
          <div className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
            {t.player.exportModal.rangeLabel}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={exportProgress.active}
              onClick={() => setRange('ab')}
              className={`min-h-[52px] rounded-xl border p-2.5 text-left transition ${
                range === 'ab'
                  ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                  : 'border-zinc-800 bg-zinc-900 text-zinc-300'
              }`}
            >
              <div className="text-xs font-semibold">{t.player.exportModal.rangeAB}</div>
              <div className="font-mono text-[10px] text-zinc-400">
                {formatTimeMMSS(loopA, true)} – {formatTimeMMSS(loopB, true)}
              </div>
            </button>
            <button
              type="button"
              disabled={exportProgress.active}
              onClick={() => setRange('full')}
              className={`min-h-[52px] rounded-xl border p-2.5 text-left transition ${
                range === 'full'
                  ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                  : 'border-zinc-800 bg-zinc-900 text-zinc-300'
              }`}
            >
              <div className="text-xs font-semibold">{t.player.exportModal.rangeFull}</div>
              <div className="font-mono text-[10px] text-zinc-400">
                00:00.0 – {formatTimeMMSS(durationSec, true)}
              </div>
            </button>
          </div>
        </div>

        {/* Long WAV Streaming Advisory (Resolution 6b Option A) */}
        {isStreamingWav && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <span>{t.player.exportModal.streamingNotice}</span>
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-300">
            {error}
          </div>
        )}

        {/* Progress Bar */}
        {exportProgress.active && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs text-zinc-300">
              <span className="flex items-center gap-1.5">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
                {exportProgress.stage === 'rendering'
                  ? t.player.exportModal.rendering
                  : t.player.exportModal.encoding}
              </span>
              <span className="font-mono text-emerald-400">{exportProgress.percent}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
              <div
                className="h-full bg-emerald-500 transition-all duration-150"
                style={{ width: `${exportProgress.percent}%` }}
              />
            </div>
          </div>
        )}

        <button
          type="button"
          disabled={exportProgress.active}
          onClick={() => void handleExport()}
          className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 text-sm font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-50"
        >
          <Download className="h-4 w-4" />
          <span>{t.player.exportModal.startExport}</span>
        </button>
      </div>
    </div>
  );
}
