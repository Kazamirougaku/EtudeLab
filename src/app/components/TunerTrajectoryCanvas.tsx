import { useEffect, useRef } from 'react';
import type { AccidentalPref, PitchDisplayMode } from '../../core/types';
import { tunerEngine } from '../../engines/tunerEngine';
import { drawPitchNotationCanvas } from './drawNotationCanvas';

export interface TunerTrajectoryCanvasProps {
  isRunning: boolean;
  displayMode: PitchDisplayMode;
  jianpuKey: number;
  octaveShift: -1 | 0 | 1;
  accidentalPref: AccidentalPref;
}

const HISTORY_WINDOW_MS = 4500;
const IN_TUNE_THRESHOLD_CENTS = 10;

function centsColor(absCents: number): string {
  if (absCents <= IN_TUNE_THRESHOLD_CENTS) return '#34d399'; // emerald-400
  if (absCents <= 25) return '#fbbf24'; // amber-400
  return '#fb7185'; // rose-400
}

/**
 * High-performance 60fps HTML5 Canvas for:
 * 1. Dynamic Intonation Meter (supports asymmetric non-12-TET bounds + ±10c green zone)
 * 2. Soundcorset-style scrolling pitch sample dots & trajectory (only draws when isValid === true)
 *
 * Reads directly from tunerEngine buffers via requestAnimationFrame — ZERO React state updates.
 */
export function TunerTrajectoryCanvas({
  isRunning,
  displayMode,
  jianpuKey,
  octaveShift,
  accidentalPref,
}: TunerTrajectoryCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const configRef = useRef({
    isRunning,
    displayMode,
    jianpuKey,
    octaveShift,
    accidentalPref,
  });

  configRef.current = {
    isRunning,
    displayMode,
    jianpuKey,
    octaveShift,
    accidentalPref,
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;

    const draw = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cssWidth = canvas.clientWidth;
      const cssHeight = canvas.clientHeight;
      if (cssWidth > 0 && cssHeight > 0) {
        const targetW = Math.round(cssWidth * dpr);
        const targetH = Math.round(cssHeight * dpr);
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, cssWidth, cssHeight);

      const { displayMode: mode, jianpuKey: key, octaveShift: shift, accidentalPref: pref } =
        configRef.current;
      const latest = tunerEngine.getLatestFrame();
      const history = tunerEngine.getHistory();

      // Determine current dynamic bounds (fall back to -50 / +50 when idle)
      const lowerBound = latest.isValid ? latest.lowerBoundCents : -50;
      const upperBound = latest.isValid ? latest.upperBoundCents : 50;
      const span = Math.max(20, upperBound - lowerBound);

      // --- Part 1: Top Intonation Meter Bar (top 38px) ---
      const meterPadX = 16;
      const meterY = 18;
      const meterW = Math.max(40, cssWidth - meterPadX * 2);
      const meterH = 10;

      const centsToMeterX = (c: number) => {
        const ratio = (c - lowerBound) / span;
        return meterPadX + Math.max(0, Math.min(1, ratio)) * meterW;
      };

      // Bar background track
      ctx.fillStyle = '#27272a';
      ctx.beginPath();
      ctx.roundRect(meterPadX, meterY - meterH / 2, meterW, meterH, 5);
      ctx.fill();

      // Central ±10 cents green zone
      const greenLeft = centsToMeterX(-IN_TUNE_THRESHOLD_CENTS);
      const greenRight = centsToMeterX(IN_TUNE_THRESHOLD_CENTS);
      ctx.fillStyle = 'rgba(16, 185, 129, 0.28)';
      ctx.fillRect(greenLeft, meterY - meterH / 2, greenRight - greenLeft, meterH);

      // Zero center tick
      const zeroX = centsToMeterX(0);
      ctx.strokeStyle = '#10b981';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(zeroX, meterY - 9);
      ctx.lineTo(zeroX, meterY + 9);
      ctx.stroke();

      // Bound labels (-50c / 0 / +50c or asymmetric dynamic bounds)
      ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = '#71717a';
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      ctx.fillText(`${lowerBound.toFixed(0)}c`, meterPadX, meterY + 9);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#10b981';
      ctx.fillText('0', zeroX, meterY + 9);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#71717a';
      ctx.fillText(`+${upperBound.toFixed(0)}c`, meterPadX + meterW, meterY + 9);

      // Live needle indicator
      if (latest.isValid) {
        const needleX = centsToMeterX(latest.centsOffset);
        const color = centsColor(Math.abs(latest.centsOffset));
        ctx.fillStyle = color;
        ctx.shadowColor = color;
        ctx.shadowBlur = 8;
        ctx.beginPath();
        ctx.arc(needleX, meterY, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
      }

      // --- Part 2: Soundcorset Scrolling Pitch Trajectory ---
      const chartTop = 44;
      const chartBottom = cssHeight - 12;
      const chartH = Math.max(40, chartBottom - chartTop);
      const chartLeft = 10;
      const chartRight = cssWidth - 10;
      const chartW = Math.max(40, chartRight - chartLeft);

      const centsToY = (c: number, lo: number, hi: number) => {
        const s = Math.max(20, hi - lo);
        const norm = (c - lo) / s; // 0 at bottom (flat), 1 at top (sharp)
        return chartBottom - Math.max(0, Math.min(1, norm)) * chartH;
      };

      // Chart frame background
      ctx.fillStyle = 'rgba(24, 24, 27, 0.72)';
      ctx.strokeStyle = 'rgba(63, 63, 70, 0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(chartLeft, chartTop, chartW, chartH, 12);
      ctx.fill();
      ctx.stroke();

      // Clip drawing inside chart area
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(chartLeft + 1, chartTop + 1, chartW - 2, chartH - 2, 11);
      ctx.clip();

      // ±10c green acceptable band
      const bandTopY = centsToY(IN_TUNE_THRESHOLD_CENTS, lowerBound, upperBound);
      const bandBottomY = centsToY(-IN_TUNE_THRESHOLD_CENTS, lowerBound, upperBound);
      ctx.fillStyle = 'rgba(16, 185, 129, 0.10)';
      ctx.fillRect(chartLeft, bandTopY, chartW, bandBottomY - bandTopY);

      // Dashed guide lines at +10c and -10c
      ctx.strokeStyle = 'rgba(16, 185, 129, 0.25)';
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(chartLeft, bandTopY);
      ctx.lineTo(chartRight, bandTopY);
      ctx.moveTo(chartLeft, bandBottomY);
      ctx.lineTo(chartRight, bandBottomY);
      ctx.stroke();

      // Zero center reference line
      const zeroY = centsToY(0, lowerBound, upperBound);
      ctx.setLineDash([]);
      ctx.strokeStyle = 'rgba(16, 185, 129, 0.45)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(chartLeft, zeroY);
      ctx.lineTo(chartRight, zeroY);
      ctx.stroke();

      // Draw scrolling sample dots & connecting trajectory ONLY for valid frames
      const nowMs = performance.now();
      const headX = chartRight - 14;
      const usableW = Math.max(20, headX - (chartLeft + 12));

      let prevValid = false;
      let prevMidi = -1;
      let prevX = 0;
      let prevY = 0;
      let lastBadgeX = -999;

      for (let i = 0; i < history.length; i++) {
        const f = history[i];
        const ageMs = nowMs - f.timestamp;
        if (ageMs < 0 || ageMs > HISTORY_WINDOW_MS) {
          prevValid = false;
          continue;
        }

        if (!f.isValid) {
          prevValid = false;
          continue;
        }

        const x = headX - (ageMs / HISTORY_WINDOW_MS) * usableW;
        const y = centsToY(f.centsOffset, f.lowerBoundCents, f.upperBoundCents);
        const color = centsColor(Math.abs(f.centsOffset));

        if (prevValid && prevMidi === f.nearestMidi && x - prevX < 40) {
          ctx.strokeStyle = color;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(prevX, prevY);
          ctx.lineTo(x, y);
          ctx.stroke();
        } else if (x - lastBadgeX > 42) {
          // Draw note badge at the start of a new pitched phrase/note
          drawPitchNotationCanvas(ctx, x, Math.max(chartTop + 18, Math.min(chartBottom - 16, y - 16)), f.nearestMidi, {
            displayMode: mode,
            jianpuKey: key,
            octaveShift: shift,
            accidentalPref: pref,
            fontSize: 11,
            color: 'rgba(228, 228, 231, 0.85)',
            subColor: 'rgba(161, 161, 170, 0.75)',
          });
          lastBadgeX = x;
        }

        // Sample dot
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(x, y, 2.6, 0, Math.PI * 2);
        ctx.fill();

        prevValid = true;
        prevMidi = f.nearestMidi;
        prevX = x;
        prevY = y;
      }

      // Highlight latest active sample dot at right playhead
      if (latest.isValid && nowMs - latest.timestamp < 250) {
        const ly = centsToY(latest.centsOffset, latest.lowerBoundCents, latest.upperBoundCents);
        const color = centsColor(Math.abs(latest.centsOffset));
        ctx.fillStyle = color;
        ctx.shadowColor = color;
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.arc(headX, ly, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
      }

      ctx.restore();
      ctx.restore();

      rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className="h-52 sm:h-60 w-full touch-none select-none"
      aria-label="Pitch Trajectory Canvas"
    />
  );
}
