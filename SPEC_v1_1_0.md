# 音樂與樂器全能練習工作站（Web / PWA）技術規格書 (SPEC v1.1.0)

> **版本說明：** 本文件整合原主規格書（`SPEC_v1_0_0.md`）、增修條文（`SPEC_v1_0_1.md`）與規格審查決議，作為專案開發之**單一真實來源（Single Source of Truth）**。

## 1. 專案概述 (Project Overview)
本專案為一款跨平台、離線優先（Offline-First）的音樂練習工作站網頁應用程式（PWA），整合「慢速變調播放器（類 Amazing Slow Downer）」、「多音律調音器與長音器」、「積木式可編程節拍器」、「支援動態調性純律之單音 MIDI 播放器」以及「簡譜記譜引擎與樂器移調助手」。

### 1.1 目標平台與部署環境
- **行動端（主要）：** iPhone Safari（iOS 16+）、Android Chrome
- **桌面端（次要 / 未來擴充歌唱訓練）：** PC 瀏覽器（Chrome / Edge / Safari / Firefox）
- **安裝型態：** PWA（Progressive Web App），支援加入主畫面、全螢幕運行與離線使用。
- **託管平台：** GitHub Pages（純靜態檔案部署，自帶 HTTPS，**不支援自訂 HTTP 標頭**）。

### 1.2 核心非功能性約束（Guardrails）
1. **多語系與深色主題：**
   - 支援**繁體中文（`zh-TW`）**與**英文（`en`）**雙語切換（首次開啟依 `navigator.language` 自動偵測：中文系環境預設 `zh-TW`，其餘預設 `en`，並持久化儲存使用者選擇）。
   - UI 僅設計**深色模式（Dark Mode Only）**，不實作淺色模式。
2. **禁止使用 `SharedArrayBuffer`：** 嚴禁引入需要 COOP / COEP 標頭的多執行緒 WASM 套件（例如多執行緒版 `ffmpeg.wasm`），以確保在 GitHub Pages 100% 正常運行。
3. **不使用 AI 模型：** 所有音訊處理與分析均採用輕量級確定性 DSP / 樂理演算法。
4. **高效能 60fps 渲染隔離：** 波形播放頭、即時音準軌跡圖等高頻更新畫面，必須使用原生 HTML5 Canvas + `requestAnimationFrame` 直接讀取引擎 Ref/Buffer 繪製，**禁止透過 React `useState` 高頻重繪**。
5. **單一 `AudioContext` 單例模式：** 全站所有音訊引擎共用同一個 `AudioSessionManager` 管理的 `AudioContext`，確保「邊播伴奏／MIDI、邊開麥克風監測音準」或併發長音／節拍器時能同步運行不衝突。

---

## 2. 技術棧 (Tech Stack)
- **核心語言：** TypeScript（Strict Mode，100% TS 開發，無須自行撰寫 C++/Rust）
- **建置工具：** Vite + `vite-plugin-pwa`
- **UI 框架：** React 18+ + Tailwind CSS + Zustand（輕量狀態管理）
- **多語系架構：** 輕量強型別字典（`src/i18n/`，`en.ts` 嚴格符合 `typeof zhTW` 型別檢查，不引入肥大外部 i18n 框架）
- **單元測試：** Vitest（專責驗證 `src/core/` 所有純演算法模組）
- **關鍵音訊套件（均為單執行緒 / 瀏覽器原生相容）：**
  - **變速變調引擎：** `signalsmith-stretch`（官方 Web Audio / AudioWorklet / WASM，MIT 授權）
  - **MIDI 解析：** `@tonejs/midi`
  - **音訊匯出編碼：**
    - MP3：`wasm-media-encoders`（單執行緒 LAME WASM）
    - FLAC：單執行緒 WASM FLAC 編碼器（如 `libflacjs` 或 `@audio/encode` 之 FLAC 子模組）
  - **本機儲存：** IndexedDB / OPFS（Origin Private File System）

---

## 3. 分層模組架構 (Layered Modular Architecture)

嚴格遵守單向依賴規則：`app → engines → core`（`app` 可引用 `core` 型別與純函式；**`core` 禁止引用任何 DOM、React、Web Audio API，且 100% 語言無關，僅回傳純代碼/ID，統一於 `app` 透過 `src/i18n/` 轉譯顯示**）。

```text
src/
├── core/                         # 【第 1 層：純 TypeScript 演算法與資料層（可獨立 Vitest 單元測試、語言無關）】
│   ├── tuning/                   # 5 種音律（7 變體）計算、A4 錨定、非均等音距邊界、移調音分計算
│   ├── notation/                 # 簡譜音高換算 (midiToJianpu)、音名升降記號格式化、樂器最短半音移調計算
│   ├── pitch-detection/          # 音高偵測純函式（YIN / MPM）、各樂器最佳化 Preset ID、顫音平滑濾波
│   ├── midi/                     # MIDI 轉抽象 NoteSequence、旋律軌自動偵測、全曲離線調性掃描（Krumhansl-Schmuckler）
│   ├── rhythm/                   # 節奏積木資料模型（純 ID/Key）、模板插入/刪除/轉休止符、拍點展開、步階變速計算
│   └── audio-utils/              # WAV RIFF Header 解析與分塊讀取工具、分貝/RMS 計算、波形降採樣
│
├── engines/                      # 【第 2 層：Web Audio 實作引擎層】
│   ├── audioSessionManager.ts    # 全域 AudioContext 單例、iOS AudioSession 管理、首次點擊解鎖
│   ├── playerEngine.ts           # ASD 慢速播放器（變速/變調、7段EQ、混音/人聲模式、AB循環、離線匯出）
│   ├── droneEngine.ts            # 調音器 1（正弦波、仿長笛加法合成持續長音）
│   ├── tunerEngine.ts            # 調音器 2（麥克風擷取、AudioWorklet 呼叫 core/pitch-detection）
│   ├── midiPlayerEngine.ts       # 通用 NoteSequence 排程播放、多軌切換與複音容錯、雙軌音源（長笛 / 鋼琴）
│   └── metronomeEngine.ts        # Web Audio Lookahead 精準排程器 ＋ 鼓組單發取樣/合成發聲
│
├── i18n/                         # 【強型別多語系字典】
│   ├── zh-TW.ts                  # 繁體中文基準字典
│   ├── en.ts                     # 英文翻譯（型別強制約束為 typeof zhTW）
│   └── useI18n.ts                # 輕量語系 Hook（偵測 navigator.language 與狀態持久化）
│
├── app/                          # 【第 3 層：UI 介面、Canvas 視覺化與互動層】
│   ├── panels/                   # 獨立模組化功能面板（便於手機 Tab 切換與 PC 雙欄並排）
│   │   ├── PlayerPanel.tsx       # 慢速播放器面板（含 3 分段膠囊與情境 A 移調助手）
│   │   ├── TunerPanel.tsx        # 調音器面板（整合調音器 2 偵測 ＋ 底部折疊調音器 1 長音 ＋ 情境 B 快捷列）
│   │   ├── MetronomePanel.tsx    # 積木式節拍器面板
│   │   └── MidiPanel.tsx         # MIDI 播放器、即時高亮條與調性標記面板（含情境 A 移調助手）
│   ├── components/               # <JianpuNote /> 與 Canvas 繪製工具、高解析波形 Canvas、Soundcorset 軌跡 Canvas、全域設定抽屜、精準滑桿、EQ 推桿
│   ├── hooks/                    # 全域鍵盤快捷鍵註冊（PC 友善）、視窗與 PWA 安裝狀態 Hook
│   └── stores/                   # Zustand 狀態管理（設定持久化至 LocalStorage / IndexedDB）
│
└── public/
    ├── samples/                  # 預留音色取樣目錄（drums/ 鼓組 one-shot、piano/ 輕量鋼琴取樣）
    └── icons/                    # PWA & iOS apple-touch-icon 圖示
```

---

## 4. 核心資料契約 (Core TypeScript Interfaces)
實作時必須遵循以下核心資料結構，確保各模組解耦、語言無關，並保留未來 PC 歌唱訓練之擴充性：

```typescript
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
  jianpuKey: number;             // 全域調性 1=X (0=C, 1=C#/Db, ..., 11=B，預設 0)；始終允許自由切換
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
```

---

## 5. 各功能模組詳細規格

### 模組 A：核心音律數學引擎 (`src/core/tuning`)
- **支援 5 大音律（共 7 種 `TemperamentId`）：**
  1. **12 平均律 (`12-tet`)：** 每半音固定 100 cents。
  2. **純律 (`just-intonation`)：** 採用標準 5-limit 純律大調 12 音比例表（依半音距主音 `0..11` 分別為 `1/1, 16/15, 9/8, 6/5, 5/4, 4/3, 45/32, 3/2, 8/5, 5/3, 9/5, 15/8`），**隨 `tonicPitchClass` 推算各級音**。
     - **小調處理規則：** 遇到小調標記（如 MIDI `KeyMarker.mode === 'minor'`）時，自動對應其**關係大調（Relative Major）**之純律表（例如 A 小調套用 C 大調純律，與簡譜慣例一致）。
  3. **五度相生律 (`pythagorean`)：** 以純五度（`3:2`）堆疊推算，**隨 `tonicPitchClass` 計算**。
  4. **巴洛克良律：** 提供三種流派——**Werckmeister III（預設）**、**Vallotti**、**Kirnberger III**。**維持歷史原貌固定以 C 為準（不隨 `tonicPitchClass` 平移）**。
  5. **中全音律 (`meantone-quarter`)：** 1/4 音差中全音律（純大三度 `5:4`，五度縮窄 1/4 音差）。**維持歷史原貌固定以 C 為準（不隨 `tonicPitchClass` 平移）**。
- **基準錨定：** 所有音律一律嚴格以使用者設定的 **A4（預設 440Hz，範圍 415～466Hz）** 作為頻率推算基準點（A4 恆等於 `a4Hz`，避免轉調時整體音高飄移）。
- **非均等音距邊界計算：** 針對 12 個半音建立有序目標音分表；任一目標音的有效偵測下界為「與前一個音的中點」，上界為「與後一個音的中點」。
- **移調音分計算（供音訊播放器與 MIDI 選用）：**
  - 提供純函式計算移調 `N` 半音（`±12`）在指定音律下對應的總音分偏移：
    - `12-tet`：`N * 100` cents。
    - `just-intonation`、`pythagorean`：計算當前 `tonicPitchClass` 至 `tonicPitchClass + N` 的音分差。
    - `werckmeister-3`、`vallotti`、`kirnberger-3`、`meantone-quarter`：固定以 C 為起點計算 `C → C + N` 的音分差。
  - 再疊加 `±50 cents` 音分微調。

---

### 模組 B：多語系字典、簡譜記譜引擎與樂器移調助手 (`src/i18n` + `src/core/notation`)
1. **強型別雙語字典 (`src/i18n/`)：**
   - 建立 `zh-TW.ts`、`en.ts` 與 `useI18n()` Hook；強制 `en.ts` 符合 `typeof zhTW` 型別檢查，於編譯期杜絕遺漏翻譯鍵值。
   - 首次開啟依 `navigator.language` 自動選擇（中文系 `zh-TW`，其餘 `en`），並於頂部全域列提供 `[中 / EN]` 一鍵切換與設定持久化。
2. **全域調性連動與獨立切換規則：**
   - 全域共用統一的調性設定（同時同步 `NotationConfig.jianpuKey` 與 `TuningConfig.tonicPitchClass`；於音名模式下顯示為「調性主音」，於簡譜／雙顯模式下顯示為 `1=X`）。
   - **重要例外保護：** 當音律選為巴洛克良律（3 流派）或中全音律時，音律數學本身固定維持 C 原貌，**但使用者仍可自由切換全域調性 `1=X` 以供簡譜顯示**，不受音律固定原貌限制。
3. **簡譜音高換算與音名格式化 (`src/core/notation/`)：**
   - **中音基準公式：** `middleDoMidi = 60 (C4) + jianpuKey + octaveShift * 12`。
     - 範例（`1=C`、`octaveShift=0`）：`C4 → 1`、`A4 → 6`、`C5 → 1`（上 1 點）、`G3 → 5`（下 1 點）。
     - 範例（`1=D`、`octaveShift=0`）：`D4 → 1`、`A4 → 5`、`D5 → 1`（上 1 點）。
     - 範例（`1=B`、`octaveShift=0`）：`B4 → 1`（若需較低音域可切 `octaveShift = -1` 使 `B3 → 1`）。
   - **變化音偏好統一 (`accidentalPref`)：** `'sharp'`（`#1 #2 #4 #5 #6` / `C#4`）與 `'flat'`（`b2 b3 b5 b6 b7` / `Db4`）**同時套用於簡譜顯示、音名顯示與雙顯副標**。
   - **跨平台防破版渲染強制規範：**
     - **嚴禁使用 Unicode 組合圓點字元（如 `1̇`）**，避免 iOS Safari / Android 字體歪斜。
     - 必須建立共用元件 **`<JianpuNote />`**（標準 Flexbox 垂直堆疊：上方點區最多 3 點 / 中間左上升降記號與數字 / 下方點區最多 3 點）及對應的 Canvas 繪製工具函式，供調音器 1、調音器 2 與 MIDI 播放器共用。
   - **三種顯示模式：**
     1. `letter`（音名，預設）：顯示 `A4` / `D4`。
     2. `jianpu`（簡譜）：顯示簡譜數字與八度點，附註當前 `1=X`。
     3. `dual`（雙顯）：主視覺顯示簡譜數字與八度點，副標同步顯示實音音名（如 `1=D` 下吹 `D4` 顯示 **`1`** ＋ 小字 **`D4`**）。
4. **樂器移調輔助機制（情境 A ＆ 情境 B）：**
   - **情境 A — 伴奏移調助手（應用於慢速播放器 ＆ MIDI 播放器）：**
     - 純函式 `calculateInstrumentTranspose(scoreKey, instrumentKey)` 計算最短半音移調距離 **`[-6, +6]`**（如樂譜 `1=D`、樂器 `C 調` → **`-2 半音`**；樂譜 `1=B`、樂器 `C 調` → **`+1 半音`**）。
     - 提供「八度翻轉」按鈕，於 `[-12, +12]` 安全範圍內翻轉至另一側等價八度（例如 `-2` ↔ `+10`、`+1` ↔ `-11`、`-6` ↔ `+6`），確保總移調量不超出 `±12 半音` 上限。
     - 一鍵「**套用至伴奏**」：自動將播放器／MIDI 移調至該半音數，並**同步將全域調性（含調音器簡譜 `1=X`）切換為樂器本調（如 `1=C`）**，讓使用者以熟悉本調指法無痛跟吹原曲，並可直接匯出移調後音檔。
   - **情境 B — 原調實音調音（應用於調音器）：**
     - 不實作複雜指法換算表；於調音器頁頂部提供「顯示模式（`音名/簡譜/雙顯`）」與「簡譜調性（`1=X`）」快捷切換，吹奏實音時即時對照簡譜唱名與實音音名。

---

### 模組 C：慢速變調音訊播放器 (`src/engines/playerEngine.ts` + `PlayerPanel`)
1. **不變調變速：** 範圍 **50%～300%**，採用 `signalsmith-stretch`（AudioWorklet / WASM）。
2. **變調與音分微調：** **±12 半音** ＋ **±50 音分微調**。
   - 提供「套用音律移調音距」開關，**預設關閉**（預設採用標準 12 平均律每半音 `100 cents` 移調）；使用者手動開啟後才套用模組 A 的音律移調音距算法（僅調整整體移調幅度，不做混音分軌移調）。
3. **7 段圖形 EQ ＋ PreAmp：** 串聯 7 個 `BiquadFilterNode`（頻點：`60, 150, 400, 1000, 2400, 6000, 15000 Hz`，增益 `±12 dB`）＋ 前級防破音 `GainNode`（PreAmp `-12 ~ +12 dB`）＋ Flat 重設鈕。
4. **聲道混音與人聲處理：**
   - **左右聲道任意比例混合：** `ChannelSplitterNode` 拆出 L/R 後透過增益矩陣任意混合輸出至雙耳（可單聽左、右、單聲道或立體聲）。
   - **人聲模式單鈕互斥切換 (`VocalProcessMode`)：** 使用同一個切換按鈕／分段控制項於三種狀態間切換，杜絕模式衝突：
     1. **正常 (`normal`)：** 啟用 L/R 混音滑桿。
     2. **反相消除人聲 (`remove`)：** 實作 `L - R` 相位抵銷（此時停用／覆寫 L/R 混音滑桿）。
     3. **實驗性人聲增強 (`enhance`)：** 輕量 Mid 聲道增強 `(L + R) / 2` ＋ 人聲頻段帶通濾波（200Hz～4kHz），標示為實驗性功能，不使用重型 STFT 或 AI（此時停用／覆寫 L/R 混音滑桿）。
5. **採樣點解析度 A-B 循環 ＋ 高解析波形操作：**
   - 精準至樣本層級的無縫 A-B 循環（無跳針與爆音）。
   - HTML5 Canvas 繪製**可縮放的高解析波形圖**，支援手指／滑鼠直接框選與拖曳 A、B 端點。
   - 提供「微調精細度切換（粗調 / 細調 / 極細調，或類似 ASD 上下滑動改變拖曳靈敏度之手勢）」。
6. **手動匯入與長檔防 OOM 策略（方案 A）：**
   - 支援格式：`.mp3, .wav, .m4a, .aac, .flac, .ogg`（針對 iOS Safari 檔案選取器放寬 `accept` 屬性相容性）。
   - **長 WAV 串流分塊解碼：** 匯入 `.wav` 時先用 `File.slice()` 解析 RIFF/WAV Header；若解碼後預估 PCM 記憶體超過閾值（> 100MB 或 > 15 分鐘），啟用**串流分塊讀取模式**（分塊掃描繪製波形，播放時透過 Ring Buffer 分塊餵入引擎），避免手機瀏覽器記憶體溢位。
   - **FLAC 匯入說明：** 一般長度 `.flac` 透過瀏覽器原生 `decodeAudioData()` 直接匯入播放；若偵測為超長壓縮檔／超長 FLAC（預估展開 PCM > 100MB 或 > 15 分鐘），顯示友善記憶體風險提示（保留未來擴充 WASM FLAC 分幀串流解碼器之彈性）。
   - 匯入之歌曲與個人化設定（速度、移調、EQ、AB 點）儲存於 IndexedDB / OPFS，支援離線重複開啟。
7. **離線匯出處理後音檔（MP3 / FLAC）：**
   - 透過 `OfflineAudioContext` 套用全部設定（變速、變調、EQ、聲道／人聲模式、支援僅匯出 A-B 區間或全曲）。
   - 提供兩種小體積跨平台格式：
     - **MP3（預設，192kbps / 320kbps）：** 透過 `wasm-media-encoders` 單執行緒編碼，檔案小、全平台通用。
     - **FLAC（無損壓縮，取代 WAV）：** 透過單執行緒 WASM 編碼，無損音質且體積僅 WAV 約一半，iOS / Android 皆可原生播放。
   - **長 WAV 串流模式匯出保護：** 當播放器處於長檔串流模式時，匯出彈窗預設引導**僅匯出 A-B 區間**（MP3 / FLAC 皆完整支援），避免在手機端一次配置整首長檔未壓縮 PCM 造成 OOM（並保留未來擴充分段離線渲染串流編碼之介面）。

---

### 模組 D：調音器 1 — 持續長音輸出 (`src/engines/droneEngine.ts`)
- **支援音色：**
  1. **正弦波：** 原生 `OscillatorNode` (`sine`)。
  2. **仿長笛音：** 純 Web Audio 加法合成（`PeriodicWave` 模擬長笛基頻與柔和 2、3 次泛音 ＋ 輕微帶通白噪音氣流聲 ＋ 可調微弱 LFO 顫音 ＋ 柔和起音/釋音包絡防爆音）。
- **音律與簡譜聯動：** 完整連動模組 A（5 種音律 / 7 變體、A4 基準與八度音域）與模組 B（`letter` / `jianpu` / `dual`），零外部音檔、支援任意頻率無縫輸出。
- **完整 12 半音選盤：** 不論在音名模式或簡譜／雙顯模式，展開後均提供完整 **12 半音選盤**（簡譜模式下呈現 7 個自然音 `1~7` ＋ 5 個依 `accidentalPref` 標示之變化音）與八度切換，不因簡譜模式而限制半音播放。

---

### 模組 E：調音器 2 — 音高偵測與視覺化 (`src/core/pitch-detection` + `tunerEngine.ts`)
- **演算法架構：** 採純函式設計（實作 YIN 或 McLeod Pitch Method），執行於獨立 `AudioWorklet`，便於日後抽換與微調參數。
- **麥克風擷取規範：** `getUserMedia` 強制關閉語音處理：`{ echoCancellation: false, noiseSuppression: false, autoGainControl: false }`。
- **樂器最佳化選單（Presets，以 ID 存於 `core/`）：**
  - `chromatic`（通用半音階）、`flute`（長笛）、`piano`（鋼琴）、`strings`（弦樂）、`voice-male`（人聲-男）、`voice-female`（人聲-女）——各自綁定最佳化頻率範圍（`minHz`/`maxHz`）、音量門檻（`minRmsDb`）、清晰度門檻（`clarityThreshold`）與平滑係數。
- **視覺化與音準判定（參考 Soundcorset）：**
  - 顯示當前偵測音高（透過 `<JianpuNote />` 支援音名／簡譜／雙顯）、頻率（Hz）、基準音（預設 `A4 = 440Hz`）與音分誤差值。
  - **12 平均律：** 顯示 `±50 cents` 區間，中央 **`±10 cents`** 標示為綠色可接受音準帶。
  - **其他音律：** 依模組 A 計算出的前後不對稱音距，動態標示上下邊界與目標音準帶。
  - **即時捲動採樣點畫布（Canvas）：** 僅在 `isValid === true` 時繪製採樣點與連線軌跡，無聲或雜訊時中斷不亂畫。

---

### 模組 F：積木式可編程節拍器 (`src/core/rhythm` + `metronomeEngine.ts`)
- **精準排程：** 實作 Web Audio **Lookahead Scheduler**（JS 定時器每 25ms 檢查，提前 100ms 精準排程至 `audioContext.currentTime`），嚴禁使用 `setInterval` 直接觸發聲音。
- **速度、拍號與鼓組音色：**
  - **BPM 範圍：** **`20 ~ 400 BPM`**，支援 `- / +` 微調、滑桿與 **Tap 測速**。
  - **拍號：** 支援自由設定（如 2/4, 3/4, 4/4, 5/4, 6/8, 7/8, 9/8, 12/8）。
  - **5 種鼓件音色 ＋ 休止符：** 大鼓 (`kick`)、小鼓 (`snare`)、Hi-Hat (`hihat`)、Tom 鼓 (`tom`)、鼓棒敲鼓緣聲 (`rimshot`)、休止 (`rest`)。音色採輕量雙軌策略（優先載入 `public/samples/drums/` 小型 one-shot 音檔，缺失時自動降級為 Web Audio 合成鼓聲確保開箱可響）。
- **剪貼簿／積木式節奏編排器：**
  - **小節拍數約束：** 時間軸即時顯示「已用拍數 / 拍號總拍數」（如 `3 / 4 拍`）；加入／插入積木不可超過設定拍號上限；未填滿之剩餘拍數播放時自動以休止補齊。
  - **彈性固定模板列：** 提供 1 拍均分 1/2/3/4 連音、附點節奏、**2 拍內的 3 連音**、2 拍內的 5 連音等模板，點擊即可**加入（Append）或插入（Insert）**至當前小節軌。
  - **3 種明確編輯模式切換：**
    1. **編輯音色：** 點擊時間軸上的音符循環切換 5 種鼓件音色。
    2. **強弱拍：** 點擊音符切換該拍點之強拍／弱拍標記。
    3. **休止替換 / 刪除：** 點擊音符可「將該點轉為休止符」或「刪除整個所屬積木」。
  - 支援將當前編排好的節奏序列匯出／貼上為簡短文字格式（JSON / 簡化文字碼），方便儲存與分享自訂風格。
- **步階增減速度（Tempo Ramp）：** 可設定起始 BPM、目標 BPM、每 N 小節增／減 X BPM（上限同步支援至 400 BPM）。

---

### 模組 G：單音 MIDI 播放器與動態純律 (`src/core/midi` + `midiPlayerEngine.ts`)
- **匯入、多軌選擇與複音容錯：**
  - 支援匯入 `.mid` / `.midi` 檔，透過 `@tonejs/midi` 轉換為標準 `NoteSequence`。
  - **多軌處理：** 若檔案含多個音軌，提供**音軌選擇選單**；系統於匯入時自動偵測最具旋律特徵的非打擊樂音軌（例如音域較高、單音連續性佳、具旋律軌命名或非空主軌）並自動預選。
  - **偶發和弦容錯：** 若選定音軌包含偶發重疊雙音／和弦，發聲引擎仍可同時發聲不報錯；即時高亮條與離線調性分析則以最高音為主旋律依據。
- **速度、移調與調性聯動：**
  - 播放速度範圍 **`50% ~ 300%`**（同步支援依 BPM 調整）。
  - 支援 **`±12 半音`** 升降 Key（含情境 A 樂器移調助手）、`±50 cents` 微調與其他靜態音律。
  - **移調連動 `keyMarkers`：** 當使用者升降 Key 時，動態自適應純律所參考的 `keyMarkers` 會自動依相同半音數平移，確保移調後各段落之純律音分依然精準。
- **全曲離線調性掃描（支援動態自適應純律）：**
  - 匯入完成時，由 `core/midi` 執行全曲滑動視窗調性分析（Krumhansl-Schmuckler 演算法，結合音符出現頻率與時值權重），自動產出 `keyMarkers` 標記各段落調性與轉調點。
  - UI 顯示各小節調性標記列表，允許使用者手動修改、新增與刪除轉調點。
  - 啟用「**動態自適應純律**」時，播放排程器依當前小節之 `keyMarker`（含移調偏移與小調對應關係大調規則）套用純律音分表。
- **即時演奏高亮條與雙軌樂器音色：**
  - 播放時即時顯示當前演奏音符高亮條（支援音名 / 簡譜 / 雙顯，複用 `<JianpuNote />`）。
  - **長笛音：** 直接複用模組 D 之加法合成長笛引擎（支援單音連奏/斷奏包絡）。
  - **鋼琴音：** 實作雙軌音源載入器——優先載入 `public/samples/piano/` 多點取樣（若存在），若未放置取樣檔或離線載入失敗，自動無縫降級為 Web Audio 合成鋼琴（FM + 多諧波衰減模型），確保專案建置完成即具完整播放功能。

---

## 6. UI 導覽架構、行動端相容性與 PC 擴充規範

### 6.1 iPhone Safari / Android Chrome / PWA 必要細節
- **iOS 音訊解鎖與會話：** 實作全域 `AudioSessionManager`，首次點擊時 `resume()` AudioContext；於支援環境設定 `navigator.audioSession.type`（播放時 `'playback'`、開麥克風時 `'play-and-record'`）。
- **版面與觸控防護：**
  - 根容器高度使用 `h-dvh`（`100dvh`），HTML 設定 `viewport-fit=cover`，套用 `env(safe-area-inset-top / bottom)`。
  - Canvas 與自訂微調滑桿一律加上 `touch-action: none` 與 `select-none`，全域設定 `overscroll-behavior: none`。
  - 觸控按鈕最小點擊熱區 `>= 44px × 44px`。
- **PWA 設定：** 使用 `vite-plugin-pwa`（`registerType: 'autoUpdate'`），預快取所有 JS/CSS/WASM/預設音色，並於 `index.html` 完整設定 `apple-mobile-web-app-capable`、`apple-touch-icon` 與深色狀態列樣式。

### 6.2 混合式響應式導覽與 4 大主分頁 UI 佈局
- **手機端（`< 1024px`）：** 採用 **「頂部極簡全域列 ＋ 下緣 4 主分頁（Bottom Tab Bar）＋ 頁內分段膠囊（Segmented Control）」**，避免左上角漢堡選單與過度垂直捲動。
- **桌面端（`>= 1024px`）：** 下緣 4 主分頁自動轉換為 **左側窄導覽列（Navigation Rail）**，主區域支援 **雙欄並排切換**（例如左欄播放器／MIDI、右欄調音器即時曲線），並內建鍵盤快捷鍵（`Space` 播放/暫停、`A`/`B` 設循環點、`←`/`→` 微調進度、`↑`/`↓` 升降半音）。

#### 全域列與各分頁分組清單
1. **頂部全域列（常駐，高 44～48px，位於 Safe Area 下方）：**
   - 顯示全域快捷膠囊（如 `[12平均律 · 1=C · A440 ▾]`）、背景音訊運作指示點（若有其他分頁的節拍器或長音正在播放，可一鍵靜音停止）以及 `[中 / EN]` 切換鈕。
   - 點擊快捷膠囊開啟 **全域設定抽屜（Bottom Sheet / Modal）**，集中調整：5 種音律（含巴洛克 3 流派）、A4 基準（415～466Hz）、全域調性（`1=X` / 主音）、音高顯示模式（`音名/簡譜/雙顯`）、八度基準（`±1`）、變化音偏好（`#`/`b`）、我的樂器本調。
2. **分頁 1 — 🎵 慢速播放 (`PlayerPanel`)：**
   - **上半部（固定不捲動）：** 檔名列 ＋ `[匯入]` ＋ `[匯出]`（點擊彈出 MP3/FLAC 匯出 Modal；長檔串流模式預設引導 A-B 區間）＋ 高解析可縮放波形 Canvas（A-B 拖曳框選與精細度切換）＋ 播放/停止/循環控制列。
   - **下半部（3 個分段膠囊子分組）：**
     - `[速度/移調]`（預設）：50%～300% 速度滑桿與快捷鈕、±12 半音與 ±50 音分微調、「套用音律移調音距」開關（預設關閉）、可收合之 **情境 A 樂器移調助手卡片**。
     - `[7段 EQ]`：PreAmp 推桿 ＋ 7 段直式 EQ 推桿（60Hz～15kHz）＋ Flat 重設鈕。
     - `[聲道/人聲]`：左右聲道任意比例混合滑桿 ＋ 人聲模式單鈕互斥切換（`正常 / 反相消除人聲 / 實驗性人聲增強`）。
3. **分頁 2 — 🎙️ 調音器 (`TunerPanel`，整合調音器 1 與調音器 2)：**
   - **頂部快捷列：** 樂器最佳化選單 ＋ **情境 B 快速切換**（`音名/簡譜/雙顯` 與 `1=X`）。
   - **中央主區（調音器 2 偵測）：** 大字音高讀數（`<JianpuNote />`）＋ 音準誤差條（12 平均律 `±50c` / `±10c` 綠區；非平均律動態上下界）＋ Soundcorset 風格即時採樣點捲動 Canvas ＋ 麥克風開關。
   - **底部折疊面板（調音器 1 持續長音）：** 收合時為單行迷你播放列（`[▶ 長音 | 仿長笛 | 6 (A4) ▲]`）；展開後顯示完整 **12 半音音高選盤**（隨顯示模式切換音名盤或簡譜 12 音 ＋ 八度）、正弦波/仿長笛切換與音量滑桿。
4. **分頁 3 — 🥁 節拍器 (`MetronomePanel`)：**
   - **上半部（主控區）：** 大字 BPM（20～400）、`- / +` 微調、Tap 測速、大顆播放/停止鈕、視覺拍點閃爍燈、拍號與步階變速膠囊（點擊展開設定）。
   - **下半部（積木編排區）：** 小節拍數計量（如 `3 / 4 拍`）＋ 編輯模式切換列（`編輯音色 / 強弱拍 / 休止替換・刪除`）＋ 當前小節積木時間軸 ＋ 彈性節奏模板剪貼簿（點擊加入/插入）＋ 節奏文字匯入/匯出小按鈕。
5. **分頁 4 — 🎹 MIDI 練習 (`MidiPanel`)：**
   - **上半部（播放與即時音符）：** `[匯入 .mid]`、音軌選單（自動預選旋律軌）、長笛/鋼琴切換、播放/速度（50%～300%）/升降 Key（±12 半音）、**情境 A 樂器移調助手**、**即時演奏音符高亮條**（音名/簡譜/雙顯）。
   - **下半部（調性與動態純律）：** `[動態自適應純律]` 開關 ＋ 全曲離線掃描之小節調性標記列表（支援手動修改、新增與刪除轉調點，移調時自動同步平移）。

### 6.3 未來 PC 歌唱訓練擴充預留
- 保留 `PitchFrame.midiFloat`、`NoteSequence` 抽象介面與單一 `AudioContext` 雙引擎併發能力，未來僅需新增 `VocalTrainingPanel` 繪製鋼琴捲簾 Canvas 並掛入音階產生器即可無痛擴充。

---

## 7. GitHub Pages 部署規範
1. `vite.config.ts` 中正確設定 `base: process.env.GITHUB_ACTIONS ? '/<REPO_NAME>/' : '/'`（或相對路徑 `'./'`），所有 `public/` 靜態資源與 Worklet 載入一律透過 `import.meta.env.BASE_URL` 組合路徑。
2. 建立 `.github/workflows/deploy.yml`，當 `main` 分支 push 時自動執行 `npm ci` → `npm test` → `npm run build` 並部署 `dist/` 至 GitHub Pages。

---

## 8. 建議分階段實作計畫 (Milestones)

每階段結束須確認 `npm run build` 與 `npm test` 均通過：

- **Phase 1：專案骨架、多語系、PWA 與 GitHub Pages 基礎建設**
  - 初始化 Vite + React + TypeScript + Tailwind (Dark Mode) + Zustand + Vitest + `vite-plugin-pwa`。
  - 建立 `src/i18n/` 雙語強型別字典（`zh-TW` / `en`）、`AudioSessionManager`（含 iOS AudioSession 與解鎖）、頂部全域列與全域設定抽屜、響應式外框（手機底部 4 分頁 / PC 左側導覽列與雙欄並排切換）、`deploy.yml`。
- **Phase 2：核心音律 (`core/tuning`)、簡譜記譜 (`core/notation`) 與調音器 1 & 2**
  - 實作 5 種音律（7 變體，含巴洛克/中全音律固定 C 原貌、小調關係大調純律、移調音分計算）與非均等邊界演算法，撰寫完整 Vitest 單元測試。
  - 實作 `src/core/notation/`（`midiToJianpu`、統一升降記號格式化、最短半音移調與 `±12` 八度翻轉，附 Vitest 測試）與共用 `<JianpuNote />` 及 Canvas 繪製工具。
  - 實作 `droneEngine`（正弦波 + 長笛合成，完整 12 半音簡譜/音名選盤）與 `tunerEngine`（AudioWorklet YIN/MPM + 樂器 Preset + Soundcorset 風格 Canvas），整合至 `TunerPanel`（含情境 B 快捷列與底部折疊長音面板）。
- **Phase 3：慢速變調播放器 (`playerEngine`)**
  - 整合 `signalsmith-stretch`、變調與預設關閉之音律移調音距開關、7 段 EQ + PreAmp、L/R 混音與單鈕互斥人聲模式切換。
  - 實作頁內 3 分段膠囊與情境 A 樂器移調助手卡片。
  - 實作長 WAV 串流分塊讀取（含超長 FLAC 記憶體提示）、高解析可縮放波形 Canvas、無縫 A-B 循環與微調手勢。
  - 實作 `OfflineAudioContext` 離線匯出 **MP3 (`wasm-media-encoders`)** 與 **FLAC**（長檔串流模式引導 A-B 區間匯出）。
- **Phase 4：積木式可編程節拍器 (`core/rhythm` + `metronomeEngine`)**
  - 實作 Lookahead 精準排程（20～400 BPM + Tap 測速）、5 種鼓組音色（雙軌取樣/合成降級）、拍號上限檢查與自動休止補齊。
  - 實作彈性節奏模板積木編輯器、3 種編輯模式（`編輯音色 / 強弱拍 / 休止替換・刪除`）、步階變速與文字匯入匯出。
- **Phase 5：單音 MIDI 播放器與動態自適應純律 (`core/midi` + `midiPlayerEngine`)**
  - 整合 `@tonejs/midi` 轉 `NoteSequence`、多軌自動旋律偵測與軌道選單、偶發和弦複音容錯。
  - 實作全曲離線調性掃描演算法（附 Vitest 測試）、調性手動修正 UI、移調連動 `keyMarkers` 平移。
  - 實作長笛/鋼琴（雙軌取樣/合成降級）播放、50%～300% 速度控制、情境 A 移調助手與即時演奏高亮條（音名/簡譜/雙顯）。
- **Phase 6：跨裝置調校與整合驗證**
  - 全面檢查 iOS Safari 觸控手勢、安全區間（Safe Area）、雙語完整性、離線 PWA 快取、鍵盤快捷鍵與效能優化。
