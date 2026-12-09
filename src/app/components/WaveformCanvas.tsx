import { ZoomIn, ZoomOut } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatTimeMMSS } from '../../core/audio-utils';
import { playerEngine } from '../../engines/playerEngine';
import { useI18n } from '../../i18n/useI18n';

export type DragSensitivity = 'coarse' | 'fine' | 'ultra';

const SENSITIVITY_FACTOR: Record<DragSensitivity, number> = {
  coarse: 1.0,
  fine: 0.25,
  ultra: 0.05,
};

export interface WaveformCanvasProps {
  durationSec: number;
  loopA: number;
  loopB: number;
  loopEnabled: boolean;
  hasTrack: boolean;
  onSeek: (sec: number) => void;
  onLoopChange: (a: number, b: number) => void;
}

/**
 * 60fps High-Resolution Zoomable Waveform Canvas with Sample-Accurate A-B Loop Handles
 * and ASD-style vertical sensitivity scrubbing (SPEC v1.1.0 §5C.5).
 */
export function WaveformCanvas({
  durationSec,
  loopA,
  loopB,
  loopEnabled,
  hasTrack,
  onSeek,
  onLoopChange,
}: WaveformCanvasProps) {
  const { t } = useI18n();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const timeTextRef = useRef<HTMLSpanElement | null>(null);

  const [zoom, setZoom] = useState(1);
  const [viewStartSec, setViewStartSec] = useState(0);
  const [sensitivity, setSensitivity] = useState<DragSensitivity>('coarse');

  // Keep latest props in a ref for 60fps rAF draw without restarting the loop
  const stateRef = useRef({
    durationSec,
    loopA,
    loopB,
    loopEnabled,
    zoom,
    viewStartSec,
  });
  stateRef.current = {
    durationSec,
    loopA,
    loopB,
    loopEnabled,
    zoom,
    viewStartSec,
  };

  // Dragging state ref
  const dragRef = useRef<{
    mode: 'none' | 'handleA' | 'handleB' | 'seek' | 'pan';
    startX: number;
    startY: number;
    initialSec: number;
    initialViewStart: number;
  }>({
    mode: 'none',
    startX: 0,
    startY: 0,
    initialSec: 0,
    initialViewStart: 0,
  });

  // Clamp viewport when track or zoom changes
  useEffect(() => {
    if (durationSec <= 0) {
      setZoom(1);
      setViewStartSec(0);
      return;
    }
    const visibleSpan = durationSec / zoom;
    setViewStartSec((prev) => Math.max(0, Math.min(durationSec - visibleSpan, prev)));
  }, [durationSec, zoom]);

  // 60fps Canvas rendering loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;

    const render = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (w > 0 && h > 0) {
        const tw = Math.round(w * dpr);
        const th = Math.round(h * dpr);
        if (canvas.width !== tw || canvas.height !== th) {
          canvas.width = tw;
          canvas.height = th;
        }
      }

      const {
        durationSec: dur,
        loopA: a,
        loopB: b,
        loopEnabled: looping,
        zoom: z,
        viewStartSec: vStart,
      } = stateRef.current;

      const peaks = playerEngine.getWaveformPeaks();
      const pos = playerEngine.getPlaybackPositionSec();

      if (timeTextRef.current) {
        timeTextRef.current.textContent = `${formatTimeMMSS(pos, true)} / ${formatTimeMMSS(dur, true)}`;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      // Background
      ctx.fillStyle = '#111114';
      ctx.fillRect(0, 0, w, h);

      // Center zero line
      const midY = h / 2;
      ctx.strokeStyle = 'rgba(63, 63, 70, 0.5)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, midY);
      ctx.lineTo(w, midY);
      ctx.stroke();

      if (dur > 0 && peaks.length >= 2) {
        const visibleDur = dur / z;
        const vEnd = vStart + visibleDur;
        const totalBins = peaks.length / 2;
        const secToX = (sec: number) => ((sec - vStart) / visibleDur) * w;

        // A-B Loop Highlight Region
        if (b > a) {
          const xA = Math.max(0, Math.min(w, secToX(a)));
          const xB = Math.max(0, Math.min(w, secToX(b)));
          if (xB > xA) {
            ctx.fillStyle = looping
              ? 'rgba(16, 185, 129, 0.16)'
              : 'rgba(161, 161, 170, 0.08)';
            ctx.fillRect(xA, 0, xB - xA, h);
          }
        }

        // Draw high-resolution min/max waveform bars
        const startBin = Math.max(0, Math.floor((vStart / dur) * totalBins));
        const endBin = Math.min(totalBins, Math.ceil((vEnd / dur) * totalBins));
        const binsInView = Math.max(1, endBin - startBin);
        const ampScale = (h - 24) * 0.48;

        for (let px = 0; px < w; px++) {
          const binStart = startBin + Math.floor((px / w) * binsInView);
          const binEnd = Math.min(
            totalBins,
            Math.max(binStart + 1, startBin + Math.ceil(((px + 1) / w) * binsInView)),
          );
          let minV = 0;
          let maxV = 0;
          for (let bi = binStart; bi < binEnd; bi++) {
            const lo = peaks[bi * 2];
            const hi = peaks[bi * 2 + 1];
            if (lo < minV) minV = lo;
            if (hi > maxV) maxV = hi;
          }

          const secAtPx = vStart + (px / w) * visibleDur;
          const isPlayed = secAtPx <= pos;
          const isInsideLoop = looping && secAtPx >= a && secAtPx <= b;

          ctx.fillStyle = isPlayed
            ? '#34d399'
            : isInsideLoop
              ? 'rgba(52, 211, 153, 0.52)'
              : 'rgba(113, 113, 122, 0.55)';

          const topY = midY - maxV * ampScale;
          const botY = midY - minV * ampScale;
          ctx.fillRect(px, topY, 1, Math.max(1.5, botY - topY));
        }

        // Draw A & B Draggable Handles
        const drawHandle = (sec: number, label: string, color: string) => {
          const x = secToX(sec);
          if (x < -12 || x > w + 12) return;
          ctx.strokeStyle = color;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, h);
          ctx.stroke();

          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.roundRect(x - 10, 2, 20, 18, 4);
          ctx.fill();

          ctx.fillStyle = '#09090b';
          ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, x, 11);
        };

        drawHandle(a, 'A', looping ? '#10b981' : '#71717a');
        drawHandle(b, 'B', looping ? '#38bdf8' : '#71717a');

        // Draw Live Playhead
        const playX = secToX(pos);
        if (playX >= 0 && playX <= w) {
          ctx.strokeStyle = '#f4f4f5';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(playX, 0);
          ctx.lineTo(playX, h);
          ctx.stroke();
        }
      }

      ctx.restore();
      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  const getVisibleSpan = () => (durationSec > 0 ? durationSec / zoom : 1);

  const clientXToSec = (clientX: number): number => {
    const canvas = canvasRef.current;
    if (!canvas || durationSec <= 0) return 0;
    const rect = canvas.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    return Math.max(0, Math.min(durationSec, viewStartSec + ratio * getVisibleSpan()));
  };

  const secToClientOffset = (sec: number): number => {
    const canvas = canvasRef.current;
    if (!canvas || durationSec <= 0) return -999;
    return ((sec - viewStartSec) / getVisibleSpan()) * canvas.clientWidth;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!hasTrack || durationSec <= 0) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(e.pointerId);

    const rect = canvas.getBoundingClientRect();
    const localX = e.clientX - rect.left;
    const xA = secToClientOffset(loopA);
    const xB = secToClientOffset(loopB);

    const distA = Math.abs(localX - xA);
    const distB = Math.abs(localX - xB);
    const hitRadius = 24; // >= 48px touch diameter

    if (distA <= hitRadius && distA <= distB) {
      dragRef.current = {
        mode: 'handleA',
        startX: e.clientX,
        startY: e.clientY,
        initialSec: loopA,
        initialViewStart: viewStartSec,
      };
    } else if (distB <= hitRadius) {
      dragRef.current = {
        mode: 'handleB',
        startX: e.clientX,
        startY: e.clientY,
        initialSec: loopB,
        initialViewStart: viewStartSec,
      };
    } else if (e.shiftKey && zoom > 1) {
      dragRef.current = {
        mode: 'pan',
        startX: e.clientX,
        startY: e.clientY,
        initialSec: 0,
        initialViewStart: viewStartSec,
      };
    } else {
      const target = clientXToSec(e.clientX);
      onSeek(target);
      dragRef.current = {
        mode: 'seek',
        startX: e.clientX,
        startY: e.clientY,
        initialSec: target,
        initialViewStart: viewStartSec,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    const canvas = canvasRef.current;
    if (drag.mode === 'none' || !canvas || durationSec <= 0) return;

    const width = Math.max(1, canvas.clientWidth);
    const visibleSpan = getVisibleSpan();
    const dxPx = e.clientX - drag.startX;

    if (drag.mode === 'pan') {
      const dSec = -(dxPx / width) * visibleSpan;
      setViewStartSec(Math.max(0, Math.min(durationSec - visibleSpan, drag.initialViewStart + dSec)));
      return;
    }

    // ASD-style vertical drag precision multiplier: sliding finger further away vertically increases precision
    const dyAbs = Math.abs(e.clientY - drag.startY);
    const verticalFineFactor = dyAbs > 90 ? 0.12 : dyAbs > 40 ? 0.35 : 1.0;
    const effectiveFactor = SENSITIVITY_FACTOR[sensitivity] * verticalFineFactor;
    const dSec = (dxPx / width) * visibleSpan * effectiveFactor;

    if (drag.mode === 'handleA') {
      const nextA = Math.max(0, Math.min(loopB - 0.05, drag.initialSec + dSec));
      onLoopChange(nextA, loopB);
    } else if (drag.mode === 'handleB') {
      const nextB = Math.min(durationSec, Math.max(loopA + 0.05, drag.initialSec + dSec));
      onLoopChange(loopA, nextB);
    } else if (drag.mode === 'seek') {
      const nextPos = Math.max(0, Math.min(durationSec, drag.initialSec + dSec));
      onSeek(nextPos);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    dragRef.current.mode = 'none';
    const canvas = canvasRef.current;
    if (canvas && canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }
  };

  const adjustZoom = (nextZoom: number) => {
    const clamped = Math.max(1, Math.min(16, nextZoom));
    if (durationSec > 0) {
      const center = playerEngine.getPlaybackPositionSec();
      const newSpan = durationSec / clamped;
      setViewStartSec(Math.max(0, Math.min(durationSec - newSpan, center - newSpan / 2)));
    }
    setZoom(clamped);
  };

  return (
    <div className="space-y-1.5">
      {/* Top Info + Zoom + Sensitivity Row */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span ref={timeTextRef} className="font-mono font-semibold text-zinc-200">
          00:00.0 / 00:00.0
        </span>

        <div className="flex items-center gap-1.5">
          {/* Sensitivity Switch */}
          <div className="flex rounded-lg bg-zinc-900 p-0.5 border border-zinc-800">
            {(['coarse', 'fine', 'ultra'] as readonly DragSensitivity[]).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSensitivity(s)}
                className={`rounded-md px-2 py-1 text-[10px] font-medium transition ${
                  sensitivity === s
                    ? 'bg-zinc-800 text-emerald-400'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {t.player.sensitivity[s]}
              </button>
            ))}
          </div>

          {/* Zoom Controls */}
          <div className="flex items-center gap-0.5 rounded-lg border border-zinc-800 bg-zinc-900 px-1 py-0.5">
            <button
              type="button"
              onClick={() => adjustZoom(zoom / 2)}
              disabled={!hasTrack || zoom <= 1}
              aria-label="Zoom Out"
              className="flex h-7 w-7 items-center justify-center rounded text-zinc-300 hover:bg-zinc-800 disabled:opacity-40"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span className="min-w-[28px] text-center font-mono text-[10px] text-zinc-300">
              {zoom}×
            </span>
            <button
              type="button"
              onClick={() => adjustZoom(zoom * 2)}
              disabled={!hasTrack || zoom >= 16}
              aria-label="Zoom In"
              className="flex h-7 w-7 items-center justify-center rounded text-zinc-300 hover:bg-zinc-800 disabled:opacity-40"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Interactive High-Res Waveform Canvas */}
      <div className="relative overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950">
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className="h-28 sm:h-32 w-full cursor-ew-resize touch-none select-none block"
          aria-label="Audio Waveform"
        />
        {!hasTrack && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-4 text-center text-xs text-zinc-500">
            {t.player.noFileLoaded}
          </div>
        )}
      </div>

      {/* Horizontal Viewport Scrollbar when zoomed in */}
      {hasTrack && zoom > 1 && durationSec > 0 && (
        <input
          type="range"
          min={0}
          max={Math.max(0.01, durationSec - durationSec / zoom)}
          step={0.05}
          value={viewStartSec}
          onChange={(e) => setViewStartSec(Number(e.target.value))}
          aria-label="Pan Waveform"
          className="w-full h-1.5 accent-emerald-500 touch-none"
        />
      )}
    </div>
  );
}
