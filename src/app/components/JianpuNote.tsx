import { midiToJianpu, midiToLetterName } from '../../core/notation';
import type {
  AccidentalPref,
  JianpuNoteData,
  PitchDisplayMode,
} from '../../core/types';

export type JianpuNoteSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

export interface JianpuNoteProps {
  midi: number;
  displayMode: PitchDisplayMode;
  jianpuKey: number;
  octaveShift: -1 | 0 | 1;
  accidentalPref: AccidentalPref;
  size?: JianpuNoteSize;
  /** 'stacked' = Jianpu above letter (default); 'inline' = left Jianpu + right letter on one row (SPEC v1.1.1 §2) */
  dualLayout?: 'stacked' | 'inline';
  /** Optional override when precomputed Jianpu data is already available */
  jianpuOverride?: JianpuNoteData;
  className?: string;
}

const SIZE_STYLES: Record<
  JianpuNoteSize,
  {
    digit: string;
    accidental: string;
    dot: string;
    dotGap: string;
    dotBoxHeight: string;
    letter: string;
    dualSub: string;
  }
> = {
  xs: {
    digit: 'text-sm font-bold leading-none',
    accidental: 'text-[9px] font-bold leading-none -mt-1 mr-0.5',
    dot: 'h-1 w-1',
    dotGap: 'gap-0.5',
    dotBoxHeight: 'h-2',
    letter: 'text-xs font-mono font-bold leading-none',
    dualSub: 'text-[10px] font-mono leading-none text-zinc-400',
  },
  sm: {
    digit: 'text-base font-bold leading-none',
    accidental: 'text-[10px] font-bold leading-none -mt-1.5 mr-0.5',
    dot: 'h-1 w-1',
    dotGap: 'gap-0.5',
    dotBoxHeight: 'h-2.5',
    letter: 'text-sm font-mono font-bold leading-none',
    dualSub: 'text-[10px] font-mono leading-none text-zinc-400',
  },
  md: {
    digit: 'text-xl font-bold leading-none',
    accidental: 'text-xs font-bold leading-none -mt-2 mr-0.5',
    dot: 'h-1.5 w-1.5',
    dotGap: 'gap-0.5',
    dotBoxHeight: 'h-3',
    letter: 'text-lg font-mono font-bold leading-none',
    dualSub: 'text-xs font-mono leading-none text-zinc-400',
  },
  lg: {
    digit: 'text-4xl font-bold leading-none',
    accidental: 'text-lg font-bold leading-none -mt-3 mr-0.5',
    dot: 'h-2 w-2',
    dotGap: 'gap-1',
    dotBoxHeight: 'h-5',
    letter: 'text-3xl font-mono font-bold leading-none',
    dualSub: 'text-sm font-mono font-semibold leading-none text-zinc-400',
  },
  xl: {
    digit: 'text-6xl font-bold leading-none',
    accidental: 'text-2xl font-bold leading-none -mt-5 mr-1',
    dot: 'h-2.5 w-2.5',
    dotGap: 'gap-1',
    dotBoxHeight: 'h-7',
    letter: 'text-5xl font-mono font-bold leading-none',
    dualSub: 'text-base font-mono font-semibold leading-none text-zinc-400',
  },
};

function OctaveDots({
  count,
  dotClass,
  gapClass,
  boxClass,
}: {
  count: number;
  dotClass: string;
  gapClass: string;
  boxClass: string;
}) {
  const clamped = Math.min(3, Math.max(0, count));
  return (
    <span
      aria-hidden="true"
      className={`flex flex-col items-center justify-center ${gapClass} ${boxClass}`}
    >
      {Array.from({ length: clamped }, (_, i) => (
        <span key={i} className={`rounded-full bg-current ${dotClass}`} />
      ))}
    </span>
  );
}

/**
 * Cross-platform anti-breakage pitch renderer (SPEC v1.1.0 §5B.3).
 * Uses pure Flexbox vertical dot stacking — NEVER Unicode combining dots.
 */
export function JianpuNote({
  midi,
  displayMode,
  jianpuKey,
  octaveShift,
  accidentalPref,
  size = 'md',
  dualLayout = 'stacked',
  jianpuOverride,
  className = '',
}: JianpuNoteProps) {
  const styles = SIZE_STYLES[size];
  const letter = midiToLetterName(midi, accidentalPref);

  if (displayMode === 'letter') {
    return (
      <span className={`inline-flex items-center justify-center ${styles.letter} ${className}`}>
        {letter}
      </span>
    );
  }

  const data =
    jianpuOverride ??
    midiToJianpu(midi, { jianpuKey, octaveShift, accidentalPref });
  const upperDots = data.octaveOffset > 0 ? data.octaveOffset : 0;
  const lowerDots = data.octaveOffset < 0 ? -data.octaveOffset : 0;

  const isInlineDual = displayMode === 'dual' && dualLayout === 'inline';

  return (
    <span
      className={`inline-flex items-center justify-center ${
        isInlineDual ? 'flex-row gap-1.5' : 'flex-col'
      } ${className}`}
    >
      <span className="inline-flex flex-col items-center justify-center">
        <OctaveDots
          count={upperDots}
          dotClass={styles.dot}
          gapClass={styles.dotGap}
          boxClass={styles.dotBoxHeight}
        />
        <span className="inline-flex items-start justify-center font-mono">
          {data.accidental && (
            <span className={styles.accidental}>{data.accidental}</span>
          )}
          <span className={styles.digit}>{data.degree}</span>
        </span>
        <OctaveDots
          count={lowerDots}
          dotClass={styles.dot}
          gapClass={styles.dotGap}
          boxClass={styles.dotBoxHeight}
        />
      </span>
      {displayMode === 'dual' && (
        <span className={`${isInlineDual ? '' : 'mt-0.5'} ${styles.dualSub}`}>
          {letter}
        </span>
      )}
    </span>
  );
}
