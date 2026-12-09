// Core TypeScript Data Contracts (SPEC v1.1.0 §4)
// Strictly DOM-free, React-free, Web Audio-free, and 100% locale-independent.

// 1. 語系與記譜系統
export type Locale = 'zh-TW' | 'en';
export type PitchDisplayMode = 'letter' | 'jianpu' | 'dual';
export type AccidentalPref = 'sharp' | 'flat';

export interface JianpuNoteData {
  degree: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  accidental: '' | '#' | 'b';
  octaveOffset: number; // 0 = 中音無點, +1/+2/+3 = 上方1~3點, -1/-2/-3 = 下方1~3點
}

export interface NotationConfig {
  displayMode: PitchDisplayMode; // 'letter' (預設) | 'jianpu' | 'dual' (簡譜+小字實音)
  jianpuKey: number;             // 全域調性 1=X (0=C ~ 11=B，預設 0)；始終允許自由切換
  octaveShift: -1 | 0 | 1;       // 中音 1 八度基準微調（預設 0，對應 C4~B4 區間）
  accidentalPref: AccidentalPref;// 半音記號偏好，同時套用於簡譜與音名顯示
  instrumentKey: number;         // 使用者手上樂器本調 (0=C ~ 11=B，預設 0=C)
}

// 2. 音律系統
export type TemperamentId =
  | '12-tet'
  | 'just-intonation'
  | 'pythagorean'
  | 'werckmeister-3'
  | 'vallotti'
  | 'kirnberger-3'
  | 'meantone-quarter';

export interface TuningConfig {
  temperament: TemperamentId;
  a4Hz: number;            // 預設 440，允許範圍 415 ~ 466（所有音律嚴格錨定此頻率）
  tonicPitchClass: number; // 0 = C ~ 11 = B（與全域調性同步；僅純律與五度相生律依此計算，巴洛克 3 流派與中全音律固定以 C 為原貌）
}

// 3. 音高偵測標準輸出幀（同時滿足手機 Soundcorset 與未來 PC 歌唱鋼琴捲簾）
export type InstrumentPresetId =
  | 'chromatic'
  | 'flute'
  | 'piano'
  | 'strings'
  | 'voice-male'
  | 'voice-female';

export interface PitchFrame {
  timestamp: number;         // AudioContext 或 performance 時間戳 (ms)
  frequencyHz: number;       // 偵測到的原始頻率 (Hz)
  midiFloat: number;         // 連續浮點 MIDI 音高（供未來 PC 歌唱曲線疊圖使用）
  smoothedMidiFloat: number; // 經抖音平滑後的音高中心
  nearestMidi: number;       // 最近目標音 MIDI 編號（顯示文字由 core/notation 依 accidentalPref 格式化）
  targetHz: number;          // 該目標音在當前音律下的標準頻率
  centsOffset: number;       // 相對於當前音律目標音之音分誤差
  lowerBoundCents: number;   // 與前一個音的中點邊界（非平均律時為動態值）
  upperBoundCents: number;   // 與後一個音的中點邊界（非平均律時為動態值）
  clarity: number;           // 0 ~ 1 演算法清晰度信心值
  rmsDb: number;             // 當前音量 (dBFS)
  isValid: boolean;          // 是否同時通過音量門檻與清晰度門檻
}

// 4. 抽象音符序列（MIDI 匯入與未來 PC 發聲練習音階產生器共用）
export interface NoteEvent {
  midi: number;
  startSec: number;
  durationSec: number;
  velocity: number;          // 0 ~ 1
  measureIndex: number;
}

export interface KeyMarker {
  measureIndex: number;
  startSec: number;
  tonicPitchClass: number;   // 0 ~ 11
  mode: 'major' | 'minor';
}

export interface MidiTrackInfo {
  index: number;
  name: string;
  instrumentName: string;
  channel: number;
  isPercussion: boolean;
  noteCount: number;
}

export interface NoteSequence {
  name: string;
  bpm: number;
  selectedTrackIndex: number;
  tracks: MidiTrackInfo[];
  notes: NoteEvent[];
  keyMarkers: KeyMarker[];   // 全曲離線掃描產生，並允許使用者手動修改
}

// 5. 積木式節拍器資料結構（語言無關）
export type DrumTimbre = 'kick' | 'snare' | 'hihat' | 'tom' | 'rimshot' | 'rest';

export interface RhythmBlock {
  id: string;
  templateId: string;        // 對應內建模板 ID（供 i18n 轉譯顯示）
  labelKey: string;          // i18n 鍵值（如 'rhythm.template.sixteenth4'）
  beatsDuration: number;     // 佔用拍數（如 1, 2, 0.5）
  subdivisions: DrumTimbre[];// 陣列長度即切分數（例如長度 3 = 三連音）
  accents: boolean[];        // 對應每一點的強拍標記
}

// 6. 播放器人聲處理模式（互斥單選）
export type VocalProcessMode = 'normal' | 'remove' | 'enhance';

// 7. 導覽分頁識別碼
export type MainTabId = 'player' | 'tuner' | 'metronome' | 'midi';

// 核心常數與純函式輔助工具
export const A4_MIN_HZ = 415;
export const A4_MAX_HZ = 466;
export const A4_DEFAULT_HZ = 440;

export const PITCH_CLASS_SHARP = [
  'C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B',
] as const;

export const PITCH_CLASS_FLAT = [
  'C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B',
] as const;

export const TEMPERAMENT_IDS: readonly TemperamentId[] = [
  '12-tet',
  'just-intonation',
  'pythagorean',
  'werckmeister-3',
  'vallotti',
  'kirnberger-3',
  'meantone-quarter',
] as const;

export const FIXED_C_TEMPERAMENTS: ReadonlySet<TemperamentId> = new Set<TemperamentId>([
  'werckmeister-3',
  'vallotti',
  'kirnberger-3',
  'meantone-quarter',
]);

export const TONIC_DEPENDENT_TEMPERAMENTS: ReadonlySet<TemperamentId> = new Set<TemperamentId>([
  'just-intonation',
  'pythagorean',
]);

export const INSTRUMENT_PRESET_IDS: readonly InstrumentPresetId[] = [
  'chromatic',
  'flute',
  'piano',
  'strings',
  'voice-male',
  'voice-female',
] as const;

export function normalizePitchClass(pitchClass: number): number {
  return ((Math.trunc(pitchClass) % 12) + 12) % 12;
}

export function clampA4Hz(hz: number): number {
  if (!Number.isFinite(hz)) return A4_DEFAULT_HZ;
  return Math.min(A4_MAX_HZ, Math.max(A4_MIN_HZ, Math.round(hz * 10) / 10));
}

export function formatPitchClass(
  pitchClass: number,
  accidentalPref: AccidentalPref = 'sharp',
): string {
  const idx = normalizePitchClass(pitchClass);
  return accidentalPref === 'flat' ? PITCH_CLASS_FLAT[idx] : PITCH_CLASS_SHARP[idx];
}
