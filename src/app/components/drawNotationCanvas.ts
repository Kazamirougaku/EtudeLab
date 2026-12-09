import { midiToJianpu, midiToLetterName } from '../../core/notation';
import type { AccidentalPref, PitchDisplayMode } from '../../core/types';

export interface CanvasNotationOptions {
  displayMode: PitchDisplayMode;
  jianpuKey: number;
  octaveShift: -1 | 0 | 1;
  accidentalPref: AccidentalPref;
  fontSize?: number;
  color?: string;
  subColor?: string;
}

/**
 * Draws a pitch label (letter / Jianpu with crisp vector octave dots / dual)
 * centered at (cx, cy) on an HTML5 2D Canvas without Unicode combining characters.
 */
export function drawPitchNotationCanvas(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  midi: number,
  options: CanvasNotationOptions,
): void {
  const fontSize = options.fontSize ?? 14;
  const color = options.color ?? '#f4f4f5';
  const subColor = options.subColor ?? '#a1a1aa';
  const letter = midiToLetterName(midi, options.accidentalPref);

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  if (options.displayMode === 'letter') {
    ctx.fillStyle = color;
    ctx.font = `700 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.fillText(letter, cx, cy);
    ctx.restore();
    return;
  }

  const data = midiToJianpu(midi, {
    jianpuKey: options.jianpuKey,
    octaveShift: options.octaveShift,
    accidentalPref: options.accidentalPref,
  });

  const mainY = options.displayMode === 'dual' ? cy - fontSize * 0.25 : cy;
  ctx.fillStyle = color;
  ctx.font = `700 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.fillText(String(data.degree), cx, mainY);

  if (data.accidental) {
    const accSize = Math.max(9, Math.round(fontSize * 0.62));
    ctx.font = `700 ${accSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.fillText(data.accidental, cx - fontSize * 0.52, mainY - fontSize * 0.26);
  }

  const dotRadius = Math.max(1.4, fontSize * 0.11);
  const dotStep = dotRadius * 2.8;

  if (data.octaveOffset > 0) {
    const dots = Math.min(3, data.octaveOffset);
    for (let i = 0; i < dots; i++) {
      ctx.beginPath();
      ctx.arc(cx, mainY - fontSize * 0.62 - i * dotStep, dotRadius, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (data.octaveOffset < 0) {
    const dots = Math.min(3, -data.octaveOffset);
    for (let i = 0; i < dots; i++) {
      ctx.beginPath();
      ctx.arc(cx, mainY + fontSize * 0.62 + i * dotStep, dotRadius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  if (options.displayMode === 'dual') {
    const subSize = Math.max(9, Math.round(fontSize * 0.65));
    ctx.fillStyle = subColor;
    ctx.font = `600 ${subSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    const extraOffset = data.octaveOffset < 0 ? Math.min(3, -data.octaveOffset) * dotStep : 0;
    ctx.fillText(letter, cx, mainY + fontSize * 0.85 + extraOffset);
  }

  ctx.restore();
}
