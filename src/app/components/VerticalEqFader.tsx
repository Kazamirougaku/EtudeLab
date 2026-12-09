import { useRef } from 'react';

export interface VerticalEqFaderProps {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  label: string;
  onChange: (value: number) => void;
}

/**
 * Mobile-first vertical touch fader using Pointer Events + setPointerCapture.
 * Zero CSS rotation layout overflow (never causes horizontal scrolling on iPhone Safari).
 * Supports vertical drag, tap-to-jump, double-tap to reset to 0 dB, and keyboard arrows.
 */
export function VerticalEqFader({
  value,
  min = -12,
  max = 12,
  step = 0.5,
  label,
  onChange,
}: VerticalEqFaderProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const ratio = Math.max(0, Math.min(1, (value - min) / (max - min)));
  const zeroRatio = (0 - min) / (max - min);

  const clientYToValue = (clientY: number): number => {
    const el = trackRef.current;
    if (!el) return value;
    const rect = el.getBoundingClientRect();
    const clampedY = Math.max(rect.top, Math.min(rect.bottom, clientY));
    const normFromBottom = 1 - (clampedY - rect.top) / Math.max(1, rect.height);
    const raw = min + normFromBottom * (max - min);
    const snapped = Math.round(raw / step) * step;
    return Math.max(min, Math.min(max, Math.round(snapped * 10) / 10));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    onChange(clientYToValue(e.clientY));
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    e.preventDefault();
    onChange(clientYToValue(e.clientY));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    draggingRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
      e.preventDefault();
      onChange(Math.min(max, value + step));
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
      e.preventDefault();
      onChange(Math.max(min, value - step));
    } else if (e.key === 'Home') {
      e.preventDefault();
      onChange(0);
    }
  };

  // Active fill bar from 0 dB center to current thumb
  const fillBottomPct = Math.min(ratio, zeroRatio) * 100;
  const fillHeightPct = Math.abs(ratio - zeroRatio) * 100;

  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-orientation="vertical"
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onDoubleClick={() => onChange(0)}
      onKeyDown={handleKeyDown}
      className="relative flex h-36 w-full max-w-[44px] cursor-ns-resize items-center justify-center touch-none select-none focus:outline-none"
    >
      {/* Track background */}
      <div className="relative h-full w-1.5 rounded-full bg-zinc-800">
        {/* 0 dB center notch */}
        <div
          className="absolute left-1/2 h-0.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-zinc-600"
          style={{ bottom: `${zeroRatio * 100}%` }}
        />

        {/* Active gain fill */}
        <div
          className="absolute left-0 w-full rounded-full bg-emerald-500"
          style={{
            bottom: `${fillBottomPct}%`,
            height: `${fillHeightPct}%`,
          }}
        />

        {/* Fader thumb */}
        <div
          className="absolute left-1/2 h-5 w-5 -translate-x-1/2 translate-y-1/2 rounded-full border-2 border-zinc-950 bg-emerald-400 shadow-md shadow-emerald-500/30"
          style={{ bottom: `${ratio * 100}%` }}
        />
      </div>
    </div>
  );
}
