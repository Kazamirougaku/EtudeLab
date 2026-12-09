import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  A4_DEFAULT_HZ,
  clampA4Hz,
  normalizePitchClass,
  type AccidentalPref,
  type Locale,
  type MainTabId,
  type NotationConfig,
  type PitchDisplayMode,
  type TemperamentId,
  type TuningConfig,
} from '../../core/types';
import { detectInitialLocale } from '../../i18n/detectLocale';

export interface AppSettingsState {
  // Persisted global settings
  locale: Locale;
  temperament: TemperamentId;
  a4Hz: number;
  /** Unified global key (0=C..11=B). Always synced to jianpuKey & tonicPitchClass. */
  globalKey: number;
  displayMode: PitchDisplayMode;
  octaveShift: -1 | 0 | 1;
  accidentalPref: AccidentalPref;
  instrumentKey: number;
  keepScreenAwake: boolean;

  // Navigation & layout
  activeTab: MainTabId;
  desktopDualColumn: boolean;
  desktopRightPanel: MainTabId;

  // Ephemeral UI state
  isSettingsOpen: boolean;

  // Actions
  setLocale: (locale: Locale) => void;
  toggleLocale: () => void;
  setTemperament: (temperament: TemperamentId) => void;
  setA4Hz: (hz: number) => void;
  setGlobalKey: (pitchClass: number) => void;
  setDisplayMode: (mode: PitchDisplayMode) => void;
  setOctaveShift: (shift: -1 | 0 | 1) => void;
  setAccidentalPref: (pref: AccidentalPref) => void;
  setInstrumentKey: (pitchClass: number) => void;
  setKeepScreenAwake: (enabled: boolean) => void;
  setActiveTab: (tab: MainTabId) => void;
  setDesktopDualColumn: (enabled: boolean) => void;
  setDesktopRightPanel: (tab: MainTabId) => void;
  setSettingsOpen: (open: boolean) => void;
}

export const useAppStore = create<AppSettingsState>()(
  persist(
    (set) => ({
      locale: detectInitialLocale(),
      temperament: '12-tet',
      a4Hz: A4_DEFAULT_HZ,
      globalKey: 0,
      displayMode: 'letter',
      octaveShift: 0,
      accidentalPref: 'sharp',
      instrumentKey: 0,
      keepScreenAwake: true,

      activeTab: 'player',
      desktopDualColumn: false,
      desktopRightPanel: 'tuner',

      isSettingsOpen: false,

      setLocale: (locale) => set({ locale }),
      toggleLocale: () =>
        set((state) => ({ locale: state.locale === 'zh-TW' ? 'en' : 'zh-TW' })),
      setTemperament: (temperament) => set({ temperament }),
      setA4Hz: (hz) => set({ a4Hz: clampA4Hz(hz) }),
      setGlobalKey: (pitchClass) => set({ globalKey: normalizePitchClass(pitchClass) }),
      setDisplayMode: (displayMode) => set({ displayMode }),
      setOctaveShift: (octaveShift) => set({ octaveShift }),
      setAccidentalPref: (accidentalPref) => set({ accidentalPref }),
      setInstrumentKey: (pitchClass) => set({ instrumentKey: normalizePitchClass(pitchClass) }),
      setKeepScreenAwake: (keepScreenAwake) => set({ keepScreenAwake }),
      setActiveTab: (activeTab) => set({ activeTab }),
      setDesktopDualColumn: (desktopDualColumn) => set({ desktopDualColumn }),
      setDesktopRightPanel: (desktopRightPanel) => set({ desktopRightPanel }),
      setSettingsOpen: (isSettingsOpen) => set({ isSettingsOpen }),
    }),
    {
      name: 'mpw-global-settings-v1',
      partialize: (state) => ({
        locale: state.locale,
        temperament: state.temperament,
        a4Hz: state.a4Hz,
        globalKey: state.globalKey,
        displayMode: state.displayMode,
        octaveShift: state.octaveShift,
        accidentalPref: state.accidentalPref,
        instrumentKey: state.instrumentKey,
        keepScreenAwake: state.keepScreenAwake,
        activeTab: state.activeTab,
        desktopDualColumn: state.desktopDualColumn,
        desktopRightPanel: state.desktopRightPanel,
      }),
    },
  ),
);

export function selectTuningConfig(state: AppSettingsState): TuningConfig {
  return {
    temperament: state.temperament,
    a4Hz: state.a4Hz,
    tonicPitchClass: state.globalKey,
  };
}

export function selectNotationConfig(state: AppSettingsState): NotationConfig {
  return {
    displayMode: state.displayMode,
    jianpuKey: state.globalKey,
    octaveShift: state.octaveShift,
    accidentalPref: state.accidentalPref,
    instrumentKey: state.instrumentKey,
  };
}
