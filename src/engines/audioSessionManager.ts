export type AudioSourceId = 'player' | 'drone' | 'tuner' | 'metronome' | 'midi';

export type AudioSessionMode = 'auto' | 'playback' | 'play-and-record';

export interface AudioSessionSnapshot {
  isUnlocked: boolean;
  contextState: AudioContextState | 'uninitialized';
  sessionMode: AudioSessionMode;
  activeSources: readonly AudioSourceId[];
}

interface NavigatorWithAudioSession extends Navigator {
  audioSession?: {
    type: string;
  };
}

interface WindowWithWebkitAudio extends Window {
  webkitAudioContext?: typeof AudioContext;
}

type Listener = () => void;

class AudioSessionManager {
  private ctx: AudioContext | null = null;
  private isUnlocked = false;
  private sessionMode: AudioSessionMode = 'auto';
  private activeSourceStops = new Map<AudioSourceId, () => void>();
  private listeners = new Set<Listener>();
  private autoUnlockAttached = false;

  private snapshot: AudioSessionSnapshot = {
    isUnlocked: false,
    contextState: 'uninitialized',
    sessionMode: 'auto',
    activeSources: [],
  };

  /**
   * Returns the shared singleton AudioContext, creating it lazily if needed.
   */
  getContext(): AudioContext {
    if (!this.ctx) {
      const win = window as WindowWithWebkitAudio;
      const AudioCtx = window.AudioContext ?? win.webkitAudioContext;
      if (!AudioCtx) {
        throw new Error('Web Audio API is not supported in this browser.');
      }
      this.ctx = new AudioCtx();
      this.ctx.addEventListener('statechange', () => {
        this.isUnlocked = this.ctx?.state === 'running';
        this.emit();
      });
      this.emit();
    }
    return this.ctx;
  }

  /**
   * Unlocks and resumes the shared AudioContext. Must be invoked inside a user gesture on iOS Safari.
   */
  async unlock(): Promise<AudioContext> {
    const ctx = this.getContext();
    this.syncIosAudioSession();

    if (ctx.state === 'suspended' || (ctx.state as string) === 'interrupted') {
      await ctx.resume();
    }

    // Play a 1-sample silent buffer to guarantee unlock on older iOS Safari builds
    if (!this.isUnlocked) {
      try {
        const buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.connect(ctx.destination);
        src.start(0);
      } catch {
        // Ignore if context is not yet ready
      }
    }

    this.isUnlocked = ctx.state === 'running';
    this.emit();
    return ctx;
  }

  /**
   * Attaches lightweight global gesture listeners to unlock AudioContext on first user interaction.
   */
  attachAutoUnlock(): () => void {
    if (this.autoUnlockAttached || typeof window === 'undefined') {
      return () => {};
    }
    this.autoUnlockAttached = true;

    const handleGesture = () => {
      void this.unlock().then(() => {
        if (this.isUnlocked) {
          cleanup();
        }
      });
    };

    const cleanup = () => {
      window.removeEventListener('pointerdown', handleGesture, true);
      window.removeEventListener('touchstart', handleGesture, true);
      window.removeEventListener('keydown', handleGesture, true);
      this.autoUnlockAttached = false;
    };

    window.addEventListener('pointerdown', handleGesture, { capture: true, passive: true });
    window.addEventListener('touchstart', handleGesture, { capture: true, passive: true });
    window.addEventListener('keydown', handleGesture, { capture: true, passive: true });

    return cleanup;
  }

  /**
   * Registers or clears an active background audio source so the Top Global Bar
   * can display the active indicator and stop all engines with one tap.
   */
  setSourceActive(id: AudioSourceId, active: boolean, stopFn?: () => void): void {
    if (active) {
      this.activeSourceStops.set(id, stopFn ?? (() => {}));
    } else {
      this.activeSourceStops.delete(id);
    }
    this.syncIosAudioSession();
    this.emit();
  }

  /**
   * Stops every currently running background audio source (metronome, drone, player, MIDI, tuner).
   */
  stopAll(): void {
    const entries = Array.from(this.activeSourceStops.entries());
    this.activeSourceStops.clear();
    for (const [, stopFn] of entries) {
      try {
        stopFn();
      } catch {
        // Ensure one failing engine never prevents others from stopping
      }
    }
    this.syncIosAudioSession();
    this.emit();
  }

  /**
   * Updates iOS Safari navigator.audioSession.type when supported.
   * Uses 'play-and-record' if microphone (tuner) is active, otherwise 'playback'.
   */
  private syncIosAudioSession(): void {
    const hasMic = this.activeSourceStops.has('tuner');
    const hasPlayback =
      this.activeSourceStops.has('player') ||
      this.activeSourceStops.has('drone') ||
      this.activeSourceStops.has('metronome') ||
      this.activeSourceStops.has('midi');

    const desired: AudioSessionMode = hasMic
      ? 'play-and-record'
      : hasPlayback || this.ctx
        ? 'playback'
        : 'auto';

    this.sessionMode = desired;

    if (typeof navigator !== 'undefined') {
      const nav = navigator as NavigatorWithAudioSession;
      if (nav.audioSession && desired !== 'auto') {
        try {
          nav.audioSession.type = desired;
        } catch {
          // Safely ignore on browsers that reject specific session types
        }
      }
    }
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): AudioSessionSnapshot => {
    return this.snapshot;
  };

  private emit(): void {
    this.snapshot = {
      isUnlocked: this.isUnlocked,
      contextState: this.ctx ? this.ctx.state : 'uninitialized',
      sessionMode: this.sessionMode,
      activeSources: Array.from(this.activeSourceStops.keys()),
    };
    for (const listener of this.listeners) {
      listener();
    }
  }
}

export const audioSessionManager = new AudioSessionManager();
