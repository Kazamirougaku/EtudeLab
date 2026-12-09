# 音樂與樂器全能練習工作站（Web / PWA）技術規格書 (SPEC.md)

## 1. 專案概述 (Project Overview)
本專案為一款跨平台、離線優先（Offline-First）的音樂練習工作站網頁應用程式（PWA），整合「慢速變調播放器（類 Amazing Slow Downer）」、「多音律調音器與長音器」、「積木式可編程節拍器」以及「支援動態調性純律之單音 MIDI 播放器」。

### 1.1 目標平台與部署環境
- **行動端（主要）：** iPhone Safari（iOS 16+）、Android Chrome
- **桌面端（次要 / 未來擴充歌唱訓練）：** PC 瀏覽器（Chrome / Edge / Safari / Firefox）
- **安裝型態：** PWA（Progressive Web App），支援加入主畫面、全螢幕運行與離線使用。
- **託管平台：** GitHub Pages（純靜態檔案部署，自帶 HTTPS，**不支援自訂 HTTP 標頭**）。

### 1.2 核心非功能性約束（Guardrails）
1. **語言與風格：** 全站僅支援**繁體中文（`zh-TW`）**，UI 僅設計**深色模式（Dark Mode）**，不實作淺色模式。
2. **禁止使用 `SharedArrayBuffer`：** 嚴禁引入需要 COOP / COEP 標頭的多執行緒 WASM 套件（例如多執行緒版 `ffmpeg.wasm`），以確保在 GitHub Pages 100% 正常運行。
3. **不使用 AI 模型：** 所有音訊處理與分析均採用輕量級確定性 DSP / 樂理演算法。
4. **高效能 60fps 渲染隔離：** 波形播放頭、即時音準軌跡圖等高頻更新畫面，必須使用原生 HTML5 Canvas + `requestAnimationFrame` 直接讀取引擎 Ref/Buffer 繪製，**禁止透過 React `useState` 高頻重繪**。
5. **單一 `AudioContext` 單例模式：** 全站所有音訊引擎共用同一個 `AudioSessionManager` 管理的 `AudioContext`，確保未來「邊播伴奏／MIDI、邊開麥克風監測音準」能同步運行不衝突。

---

## 2. 技術棧 (Tech Stack)
- **核心語言：** TypeScript（Strict Mode，100% TS 開發，無須自行撰寫 C++/Rust）
- **建置工具：** Vite + `vite-plugin-pwa`
- **UI 框架：** React 18+ + Tailwind CSS + Zustand（輕量狀態管理）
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

嚴格遵守單向依賴規則：`app → engines → core`（`app` 可引用 `core` 型別與純函式；**`core` 禁止引用任何 DOM、React 或 Web Audio API**）。

```text
src/
├── core/                         # 【第 1 層：純 TypeScript 演算法與資料層（可獨立 Vitest 單元測試）】
│   ├── tuning/                   # 5 種音律計算、A4 錨定、非均等音距邊界計算、移調音分計算
│   ├── pitch-detection/          # 音高偵測純函式（YIN / MPM）、各樂器最佳化 Preset、顫音平滑濾波
│   ├── midi/                     # MIDI 轉抽象 NoteSequence、全曲離線調性掃描（Krumhansl-Schmuckler）
│   ├── rhythm/                   # 節奏積木資料模型、模板插入/刪除/轉休止符、拍點時間展開、步階變速計算
│   └── audio-utils/              # WAV RIFF Header 解析與分塊讀取工具、分貝/RMS 計算、波形降採樣
│
├── engines/                      # 【第 2 層：Web Audio 實作引擎層】
│   ├── audioSessionManager.ts    # 全域 AudioContext 單例、iOS AudioSession 管理、首次點擊解鎖
│   ├── playerEngine.ts           # ASD 慢速播放器（變速/變調、7段EQ、混音/消人聲、AB循環、離線匯出）
│   ├── droneEngine.ts            # 調音器 1（正弦波、仿長笛加法合成持續長音）
│   ├── tunerEngine.ts            # 調音器 2（麥克風擷取、AudioWorklet 呼叫 core/pitch-detection）
│   ├── midiPlayerEngine.ts       # 通用 NoteSequence 排程播放、雙軌音源（長笛合成 / 鋼琴取樣+合成降級）
│   └── metronomeEngine.ts        # Web Audio Lookahead 精準排程器 ＋ 鼓組單發取樣/合成發聲
│
├── app/                          # 【第 3 層：UI 介面、Canvas 視覺化與互動層】
│   ├── panels/                   # 獨立模組化功能面板（便於手機 Tab 切換與 PC 多欄拼接）
│   │   ├── PlayerPanel.tsx       # 慢速播放器面板
│   │   ├── TunerPanel.tsx        # 調音器 1（長音）＋ 調音器 2（偵測）面板
│   │   ├── MetronomePanel.tsx    # 積木式節拍器面板
│   │   └── MidiPanel.tsx         # MIDI 播放器與調性標記面板
│   ├── components/               # 高解析波形 Canvas、Soundcorset 音準軌跡 Canvas、精準觸控滑桿、EQ 推桿
│   ├── hooks/                    # 全域鍵盤快捷鍵註冊（PC 友善）、視窗與 PWA 安裝狀態 Hook
│   └── stores/                   # Zustand 狀態管理（設定持久化至 LocalStorage / IndexedDB）
│
└── public/
    ├── samples/                  # 預留音色取樣目錄（鼓組 one-shot、輕量鋼琴取樣）
    └── icons/                    # PWA & iOS apple-touch-icon 圖示
```

---

## 4. 核心資料契約 (Core TypeScript Interfaces)
實作時必須遵循以下核心資料結構，確保各模組解耦並保留未來 PC 歌唱訓練之擴充性：

```typescript
// 1. 音律系統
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
  a4Hz: number;            // 預設 440，允許範圍 415 ~ 466
  tonicPitchClass: number; // 0 = C, 1 = C#, ..., 11 = B（預設 0）
}

// 2. 音高偵測標準輸出幀（同時滿足手機 Soundcorset 與未來 PC 歌唱鋼琴捲簾）
export interface PitchFrame {
  timestamp: number;       // AudioContext 或 performance 時間戳 (ms)
  frequencyHz: number;     // 偵測到的原始頻率 (Hz)
  midiFloat: number;       // 連續浮點 MIDI 音高（供未來 PC 歌唱曲線疊圖使用）
  smoothedMidiFloat: number; // 經抖音平滑後的音高中心
  nearestNoteName: string; // 例如 "A4", "C#5"
  nearestMidi: number;     // 最近目標音 MIDI 編號
  targetHz: number;        // 該目標音在當前音律下的標準頻率
  centsOffset: number;     // 相對於當前音律目標音之音分誤差
  lowerBoundCents: number; // 與前一個音的中點邊界（非平均律時為動態值）
  upperBoundCents: number; // 與後一個音的中點邊界（非平均律時為動態值）
  clarity: number;         // 0 ~ 1 演算法清晰度信心值
  rmsDb: number;           // 當前音量 (dBFS)
  isValid: boolean;        // 是否同時通過音量門檻與清晰度門檻
}

// 3. 抽象音符序列（MIDI 匯入與未來 PC 發聲練習音階產生器共用）
export interface NoteEvent {
  midi: number;
  startSec: number;
  durationSec: number;
  velocity: number;        // 0 ~ 1
  measureIndex: number;
}

export interface KeyMarker {
  measureIndex: number;
  startSec: number;
  tonicPitchClass: number; // 0 ~ 11
  mode: 'major' | 'minor';
}

export interface NoteSequence {
  name: string;
  bpm: number;
  notes: NoteEvent[];
  keyMarkers: KeyMarker[]; // 全曲離線掃描產生，並允許使用者手動修改
}

// 4. 積木式節拍器資料結構
export type DrumTimbre = 'kick' | 'snare' | 'hihat' | 'tom' | 'rimshot' | 'rest';

export interface RhythmBlock {
  id: string;
  label: string;           // 例如 "1拍四連音"、"2拍三連音"
  beatsDuration: number;   // 佔用拍數（如 1, 2, 0.5）
  subdivisions: DrumTimbre[]; // 陣列長度即切分數（例如長度 3 = 三連音）
  accents: boolean[];      // 對應每一點的強拍標記
}
```

---

## 5. 各功能模組詳細規格

### 模組 A：核心音律數學引擎 (`src/core/tuning`)
- **支援音律：**
  1. **12 平均律 (`12-tet`)**：每半音固定 100 cents。
  2. **純律 (`just-intonation`)**：5-limit 純律比例，須依 `tonicPitchClass`（預設 C）推算各級音。
  3. **五度相生律 (`pythagorean`)**：以純五度（3:2）堆疊推算，依 `tonicPitchClass` 計算。
  4. **巴洛克良律**：提供三種流派可選——**Werckmeister III（預設）**、**Vallotti**、**Kirnberger III**。
  5. **中全音律 (`meantone-quarter`)**：1/4 音差中全音律（純大三度 5:4，五度縮窄 1/4 音差）。
- **基準錨定：** 一律以使用者設定的 **A4（預設 440Hz，範圍 415～466Hz）** 作為頻率推算基準點。
- **非均等音距邊界計算：** 針對 12 個半音建立有序目標音分表；任一目標音的有效偵測下界為「與前一個音的中點」，上界為「與後一個音的中點」。
- **移調音分計算：** 提供函式計算移調 `±12 半音 + 音分微調` 在指定音律下對應的精確總音分偏移，供音檔播放器與 MIDI 播放器調用。

### 模組 B：慢速變調音訊播放器 (`src/engines/playerEngine.ts` + `PlayerPanel`)
1. **不變調變速：** 範圍 **50%～300%**，採用 `signalsmith-stretch`（AudioWorklet / WASM）。
2. **變調與音分微調：** **±12 半音** ＋ **±50 音分微調**，支援套用模組 A 的音律移調音距（僅調整整體移調幅度，不做混音分軌移調）。
3. **7 段圖形 EQ ＋ PreAmp：** 串聯 7 個 `BiquadFilterNode`（頻點：`60, 150, 400, 1000, 2400, 6000, 15000 Hz`，增益 `±12 dB`）＋ 前級防破音 `GainNode`（PreAmp `-12 ~ +12 dB`）。
4. **聲道混音與人聲處理：**
   - **左右聲道任意比例混合：** `ChannelSplitterNode` 拆出 L/R 後透過增益矩陣任意混合輸出至雙耳（可單聽左、右、單聲道或立體聲）。
   - **人聲消除（Phase Cancellation）：** 實作 `L - R` 相位抵銷開關。
   - **人聲提取（實驗性輕量按鈕）：** 實作輕量 Mid 聲道增強 `(L + R) / 2` ＋ 人聲頻段帶通濾波（200Hz～4kHz），標示為實驗性功能，不使用重型 STFT 或 AI。
5. **採樣點解析度 A-B 循環 ＋ 高解析波形操作：**
   - 精準至樣本層級的無縫 A-B 循環（無跳針與爆音）。
   - HTML5 Canvas 繪製**可縮放的高解析波形圖**，支援手指／滑鼠直接框選與拖曳 A、B 端點。
   - 提供「微調精細度切換（粗調 / 細調 / 極細調，或類似 ASD 上下滑動改變拖曳靈敏度之手勢）」。
6. **手動匯入與長 WAV 串流分塊解碼：**
   - 支援格式：`.mp3, .wav, .m4a, .aac, .flac, .ogg`（針對 iOS Safari 檔案選取器放寬 `accept` 屬性相容性）。
   - **長 WAV 防 OOM 機制：** 匯入 `.wav` 時先用 `File.slice()` 解析 RIFF/WAV Header；若解碼後預估 PCM 記憶體超過閾值（例如 > 100MB 或 > 15 分鐘），啟用**串流分塊讀取模式**（分塊掃描繪製波形，播放時透過 Ring Buffer 分塊餵入引擎），避免手機瀏覽器記憶體溢位。
   - 匯入之歌曲與個人化設定（速度、移調、EQ、AB 點）儲存於 IndexedDB / OPFS，支援離線重複開啟。
7. **離線匯出處理後音檔：**
   - 透過 `OfflineAudioContext` 套用全部設定（變速、變調、EQ、混音/消人聲、支援僅匯出 A-B 區間或全曲）。
   - 提供兩種小體積跨平台格式：
     - **MP3（預設，192kbps / 320kbps）：** 透過 `wasm-media-encoders` 單執行緒編碼，檔案小、全平台通用。
     - **FLAC（無損壓縮，取代 WAV）：** 透過單執行緒 WASM 編碼，無損音質且體積僅 WAV 約一半，iOS / Android 皆可原生播放。

### 模組 C：調音器 1 — 持續長音輸出 (`src/engines/droneEngine.ts`)
- 支援音色：
  1. **正弦波：** 原生 `OscillatorNode` (`sine`)。
  2. **仿長笛音：** 純 Web Audio 加法合成（`PeriodicWave` 模擬長笛基頻與柔和 2、3 次泛音 ＋ 輕微帶通白噪音氣流聲 ＋ 可調微弱 LFO 顫音 ＋ 柔和起音/釋音包絡防爆音）。
- 完整連動模組 A（可切換 5 種音律、調性、A4 基準與八度音域），零外部音檔、支援任意頻率無縫輸出。

### 模組 D：調音器 2 — 音高偵測與視覺化 (`src/core/pitch-detection` + `tunerEngine.ts`)
- **演算法架構：** 採純函式設計（實作 YIN 或 McLeod Pitch Method），執行於獨立 `AudioWorklet`，便於日後抽換與微調參數。
- **麥克風擷取規範：** `getUserMedia` 強制關閉語音處理：`{ echoCancellation: false, noiseSuppression: false, autoGainControl: false }`。
- **樂器最佳化選單（Presets）：**
  - `通用（半音階）`、`長笛 (Flute)`、`鋼琴 (Piano)`、`弦樂 (Strings)`、`人聲-男 (Voice Male)`、`人聲-女 (Voice Female)`——各自綁定最佳化頻率範圍（`minHz`/`maxHz`）、音量門檻（`minRmsDb`）、清晰度門檻（`clarityThreshold`）與平滑係數。
- **視覺化與音準判定（參考 Soundcorset）：**
  - 顯示當前偵測音名、頻率（Hz）、基準音（預設 `A4 = 440Hz`）與音分誤差值。
  - **12 平均律：** 顯示 `±50 cents` 區間，中央 **`±10 cents`** 標示為綠色可接受音準帶。
  - **其他音律：** 依模組 A 計算出的前後不對稱音距，動態標示上下邊界與目標音準帶（純律顯示當前設定調性，預設 C）。
  - **即時捲動採樣點畫布（Canvas）：** 僅在 `isValid === true`（採樣到有效音量且清晰度達標）時繪製採樣點與連線軌跡，無聲或雜訊時中斷不亂畫。

### 模組 E：積木式可編程節拍器 (`src/core/rhythm` + `metronomeEngine.ts`)
- **精準排程：** 實作 Web Audio **Lookahead Scheduler**（JS 定時器每 25ms 檢查，提前 100ms 精準排程至 `audioContext.currentTime`），嚴禁使用 `setInterval` 直接觸發聲音。
- **拍號與鼓組音色：**
  - 支援自由設定拍號（如 2/4, 3/4, 4/4, 5/4, 6/8, 7/8, 9/8, 12/8）。
  - 5 種鼓件音色 + 休止符：**大鼓 (Kick)、小鼓 (Snare)、Hi-Hat、Tom 鼓、鼓棒敲鼓緣聲 (Rimshot/Stick)**。音色採輕量雙軌策略（優先載入 `public/samples/drums/` 小型 one-shot 音檔，缺失時自動降級為 Web Audio 合成鼓聲確保開箱可響）。
- **剪貼簿／積木式節奏編排器：**
  - 指定拍號後，提供可點擊的**彈性固定模板列**（例如：1 拍均分 1/2/3/4 連音、附點節奏、**2 拍內的 3 連音**、2 拍內的 5 連音等）。
  - 點擊模板即可**加入（Append）或插入（Insert）**至當前小節軌。
  - 點擊已加入的單一音符可切換音色／強弱拍；切換至**刪除模式**後點擊該音可選擇「刪除整個積木」或「將該點轉為休止符」。
  - 支援將當前編排好的節奏序列匯出／貼上為簡短文字格式（JSON / 簡化文字碼），方便儲存自訂風格。
- **步階增減速度（Tempo Ramp）：** 可設定起始 BPM、目標 BPM、每 N 小節增／減 X BPM。

### 模組 F：單音 MIDI 播放器與動態純律 (`src/core/midi` + `midiPlayerEngine.ts`)
- **匯入與解析：** 支援匯入單音 `.mid` / `.midi` 檔，透過 `@tonejs/midi` 轉換為標準 `NoteSequence`。
- **全曲離線調性掃描（支援動態自適應純律）：**
  - 匯入完成時，由 `core/midi` 執行全曲滑動視窗調性分析（Krumhansl-Schmuckler 演算法，結合音符出現頻率與時值權重），自動產出 `keyMarkers` 標記各段落調性與轉調點。
  - UI 顯示各小節調性標記列表，允許使用者手動修正轉調點或調性。
  - 當音律選擇「**動態自適應純律**」時，播放排程器會依當前小節的 `keyMarker` 自動套用對應調性的純律音分表。
- **移調與靜態音律：** 同樣支援 ±12 半音升降 Key、音分微調與其他 5 種靜態音律。
- **雙軌樂器音色：**
  - **長笛音：** 直接複用模組 C 之加法合成長笛引擎（支援單音連奏/斷奏包絡）。
  - **鋼琴音：** 實作雙軌音源載入器——優先載入 `public/samples/piano/` 多點取樣（若存在），若未放置取樣檔或離線載入失敗，自動無縫降級為 Web Audio 合成鋼琴（FM + 多諧波衰減模型），確保專案建置完成立即具備完整播放功能。

---

## 6. 行動端相容性、PWA 與 PC 未來擴充規範

### 6.1 iPhone Safari / Android Chrome / PWA 必要細節
- **iOS 音訊解鎖與會話：** 實作全域 `AudioSessionManager`，首次點擊時 `resume()` AudioContext；於支援環境設定 `navigator.audioSession.type`（播放時 `'playback'`、開麥克風時 `'play-and-record'`）。
- **版面與觸控防護：**
  - 根容器高度使用 `h-dvh`（`100dvh`），HTML 設定 `viewport-fit=cover`，套用 `env(safe-area-inset-top / bottom)`。
  - Canvas 與自訂微調滑桿一律加上 `touch-action: none` 與 `select-none`，全域設定 `overscroll-behavior: none`。
  - 觸控按鈕最小點擊熱區 `>= 44px × 44px`。
- **PWA 設定：** 使用 `vite-plugin-pwa`（`registerType: 'autoUpdate'`），預快取所有 JS/CSS/WASM/預設音色，並於 `index.html` 完整設定 `apple-mobile-web-app-capable`、`apple-touch-icon` 與深色狀態列樣式。

### 6.2 響應式佈局與 PC 歌唱訓練預留
- **手機端（`< 1024px`）：** 底部固定導航欄切換 4 大面板（播放器 / 調音器 / 節拍器 / MIDI），單欄極簡深色排版。
- **PC 端（`>= 1024px`）：** 左側導航列 ＋ 支援**雙欄併排檢視**（例如左欄播放器／MIDI，右欄調音器即時曲線），並內建鍵盤快捷鍵（`Space` 播放/暫停、`A`/`B` 設循環點、`←`/`→` 微調進度、`↑`/`↓` 升降半音）。
- **歌唱訓練掛載點：** 保留 `PitchFrame.midiFloat`、`NoteSequence` 抽象介面與雙引擎併發能力，未來僅需新增 `VocalTrainingPanel` 繪製鋼琴捲簾 Canvas 並掛入音階產生器即可無痛擴充。

---

## 7. GitHub Pages 部署規範
1. `vite.config.ts` 中正確設定 `base: process.env.GITHUB_ACTIONS ? '/<REPO_NAME>/' : '/'`（或相對路徑 `'./'`），所有 `public/` 靜態資源與 Worklet 載入一律透過 `import.meta.env.BASE_URL` 組合路徑。
2. 建立 `.github/workflows/deploy.yml`，當 `main` 分支 push 時自動執行 `npm ci` → `npm test` → `npm run build` 並部署 `dist/` 至 GitHub Pages。

---

## 8. 建議分階段實作計畫 (Milestones for Antigravity)

請 Antigravity 依序完成以下階段，每階段結束須確認 `npm run build` 與 `npm test` 均通過：

- **Phase 1：專案骨架、PWA 與 GitHub Pages 基礎建設**
  - 初始化 Vite + React + TypeScript + Tailwind (Dark Mode) + Zustand + Vitest + `vite-plugin-pwa`。
  - 建立 `AudioSessionManager`（含 iOS AudioSession 與解鎖）、響應式外框（手機底部 Tab / PC 側欄與雙欄預留）、`deploy.yml`。
- **Phase 2：核心音律引擎 (`core/tuning`) ＋ 調音器 1 & 2**
  - 實作 5 種音律計算與非均等邊界演算法，撰寫完整 Vitest 單元測試。
  - 實作 `droneEngine`（正弦波 + 長笛合成）與 `tunerEngine`（AudioWorklet YIN/MPM + 樂器 Preset + Soundcorset 風格 Canvas）。
- **Phase 3：慢速變調播放器 (`playerEngine`)**
  - 整合 `signalsmith-stretch`、7 段 EQ + PreAmp、聲道混音/消人聲/輕量人聲增強。
  - 實作長 WAV 串流分塊讀取、高解析可縮放波形 Canvas、無縫 A-B 循環與微調手勢。
  - 實作 `OfflineAudioContext` 離線匯出 **MP3 (`wasm-media-encoders`)** 與 **FLAC**。
- **Phase 4：積木式可編程節拍器 (`core/rhythm` + `metronomeEngine`)**
  - 實作 Lookahead 精準排程、5 種鼓組音色（雙軌取樣/合成降級）、彈性節奏模板積木編輯器、刪除/休止符模式、步階變速與文字匯入匯出。
- **Phase 5：單音 MIDI 播放器與動態自適應純律 (`core/midi` + `midiPlayerEngine`)**
  - 整合 `@tonejs/midi` 轉 `NoteSequence`、全曲離線調性掃描演算法（附 Vitest 測試）與調性手動修正 UI。
  - 實作長笛/鋼琴（雙軌取樣/合成降級）播放與動態純律音分套用。
- **Phase 6：跨裝置調校與整合驗證**
  - 全面檢查 iOS Safari 觸控手勢、安全區間（Safe Area）、離線 PWA 快取、鍵盤快捷鍵與效能優化。