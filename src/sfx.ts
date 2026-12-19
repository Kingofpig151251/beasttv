/**
 * 音效模組
 *
 * 從 app.js 抽取（原 L861-L931）。這是 app.js 裡唯一真正獨立的子圖：
 * 8 個函式只依賴 audioCtx，對外只碰 window.AudioContext 與 fetch，
 * 不依賴 G、DOM 狀態或任何遊戲邏輯，所以可以安全搬出來。
 *
 * 設計要點（與原版完全一致）
 * ──────────────────────────
 * 1. 音檔分層載入：頁面一開只備好判定用的四聲（26KB），
 *    其餘等第一次觸碰才拉。全部一次過拉會令第一下按掣冇聲 ——
 *    loadSfx 同 pointerdown 同時開始，buffer 未 decode 完。
 * 2. 音檔拿不到就靜靜留空，不影響流程（sfx 回 false）。
 * 3. BGM 無縫 loop：loop = true 之外再加一層保險，
 *    ended 即重新接上，避免個別瀏覽器中斷。
 */

/** 音檔路徑。判定用真音源（門鐘／子彈等）。 */
export const SFX_SRC: Readonly<Record<string, string>> = Object.freeze({
  ding: "/sfx/dingdong.mp3",
  whoosh: "/sfx/whoosh.mp3",
  heart: "/sfx/hb3.mp3",
  countdown: "/sfx/countdown.mp3",
  whistle: "/sfx/whistle.mp3",
  settle: "/sfx/settle.mp3",
  champion: "/sfx/champion.mp3",
  tick: "/sfx/tick.mp3",
  drums: "/sfx/drums.mp3",
  snare: "/sfx/snare.mp3",
  foul: "/sfx/foul.mp3",
  tap: "/sfx/tap.mp3",
});

/** 判定用的四聲：頁面一開就載 */
export const SFX_CORE = Object.freeze(["tap", "ding", "whoosh", "tick"] as const);

/** 其餘：等第一次觸碰才拉 */
export const SFX_REST = Object.freeze([
  "countdown", "whistle", "settle", "champion", "drums", "snare", "foul", "heart",
] as const);

/** 音效開關偏好：與 TV 版共用同一個本機鍵，兩邊切換即時同步 */
export const SOUND_KEY = "beasttv.tv.sound";

function soundStorage(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch (_) {
    return null;
  }
}

function readSoundPreference(): boolean {
  try {
    const s = soundStorage();
    return !s || s.getItem(SOUND_KEY) !== "0";
  } catch (_) {
    return true;
  }
}

let SOUND_ON = readSoundPreference();

/** 現時是否開啟音效（預設開；本機鍵為 "0" 時關） */
export function isSoundOn(): boolean {
  return SOUND_ON;
}

/** 設定音效開關並寫入本機偏好；關閉時即刻停鼓聲與 BGM。 */
export function setSoundOn(on: boolean): boolean {
  SOUND_ON = !!on;
  try {
    soundStorage()?.setItem(SOUND_KEY, SOUND_ON ? "1" : "0");
  } catch (_) {
    /* 隱私模式／配額失敗：記憶體狀態仍有效 */
  }
  if (!SOUND_ON) {
    stopDrumRoll();
    stopBgm();
  }
  return SOUND_ON;
}

/** 重新讀取本機偏好（啟動或跨分頁 storage 事件時同步） */
export function refreshSoundPreference(): boolean {
  SOUND_ON = readSoundPreference();
  if (!SOUND_ON) {
    stopDrumRoll();
    stopBgm();
  }
  return SOUND_ON;
}

/** 已解碼的音訊 buffer */
const SFX: Record<string, AudioBuffer | undefined> = {};

let AC: AudioContext | null = null;
let SFX_LOADING = false;
let BGM: AudioBufferSourceNode | null = null;
let DRUM_ROLL: AudioBufferSourceNode | null = null;
let BGM_WANT: { name: string; vol: number } | null = null;

function resumeAudioContext(context: AudioContext): void {
  context.resume().catch((error: unknown) => {
    console.warn("Unable to resume audio context", error);
  });
}

type AudioContextHost = typeof globalThis & {
  AudioContext?: typeof AudioContext;
  webkitAudioContext?: typeof AudioContext;
};

/** 取得（並視需要建立／恢復）AudioContext。瀏覽器不支援或無 window 時回 null。 */
export function audioCtx(): AudioContext | null {
  /* 在 Node / SSR / vm 沙箱裡沒有 window，直接存取會拋 ReferenceError。
     這不只是為了測試：任何非瀏覽器環境載到這個模組都該靜默降級。 */
  const W = (typeof window !== "undefined" ? window : globalThis) as AudioContextHost;
  const C = W.AudioContext || W.webkitAudioContext;
  if (!C) return null;
  AC ??= new C();
  if (AC.state === "suspended") resumeAudioContext(AC);
  return AC;
}

/** 是否仍在載入音檔（供 UI 判斷） */
export function isSfxLoading(): boolean {
  return SFX_LOADING;
}

/** 某個音效是否已就緒 */
export function hasSfx(name: string): boolean {
  return !!SFX[name];
}

/**
 * 載入指定音效。已載入的會跳過；失敗的靜靜留空。
 * @param {string[]} keys
 */
export async function loadSfx(keys: readonly string[] | null | undefined): Promise<void> {
  const c = audioCtx();
  if (!c || !keys) return;
  const todo = keys.filter((k) => !SFX[k]);
  if (!todo.length) return;
  SFX_LOADING = true;
  await Promise.all(
    todo.map(async (k) => {
      try {
        const r = await fetch(SFX_SRC[k], { cache: "force-cache" });
        SFX[k] = await c.decodeAudioData(await r.arrayBuffer());
      } catch (e) {
        /* 音檔拿不到就靜靜留空，唔影響流程 */
      }
    })
  );
  SFX_LOADING = false;
}

/**
 * 播放音效。
 * @param {string} name
 * @param {number} [vol=0.85]
 * @param {number} [rate=1]
 * @param {number} [delay=0] 毫秒
 * @returns {boolean} 是否真的播放了（buffer 未就緒時回 false）
 */
export function sfx(name: string, vol = 0.85, rate = 1, delay = 0): boolean {
  if (!SOUND_ON) return false;
  const c = audioCtx(), buf = SFX[name];
  if (!c || !buf) return false;
  const src = c.createBufferSource(), g = c.createGain();
  src.buffer = buf;
  src.playbackRate.value = rate;
  g.gain.value = vol;
  src.connect(g).connect(c.destination);
  src.start(c.currentTime + Math.max(0, delay) / 1000);
  return true;
}

export function drumRoll(duration: number, from = 0.86, to = 1.3, vol = 0.5): void {
  if (!SOUND_ON) return;
  const c = audioCtx(), buf = SFX.drums;
  if (!c || !buf) return;
  stopDrumRoll();
  const src = c.createBufferSource(), g = c.createGain();
  src.buffer = buf;
  src.loop = true;
  src.playbackRate.setValueAtTime(from, c.currentTime);
  src.playbackRate.linearRampToValueAtTime(to, c.currentTime + duration);
  g.gain.value = vol;
  src.connect(g).connect(c.destination);
  src.start();
  DRUM_ROLL = src;
}

export function stopDrumRoll(): void {
  if (!DRUM_ROLL) return;
  try {
    DRUM_ROLL.stop();
  } catch (e) {}
  DRUM_ROLL = null;
}

/**
 * 播放背景音樂（會先停掉現有的）。
 * @param {string} name
 * @param {number} [vol=0.42]
 */
export function bgm(name: string, vol = 0.42): void {
  stopBgm();
  if (!SOUND_ON || !SFX[name]) return;
  BGM_WANT = { name, vol };
  startBgm();
}

/** 開始（或續接）BGM。ended 時自動重新接上，確保無縫。 */
export function startBgm(): void {
  if (!SOUND_ON || !BGM_WANT) return;
  const c = audioCtx(), buf = SFX[BGM_WANT.name];
  if (!c || !buf) return;
  const src = c.createBufferSource(), g = c.createGain();
  src.buffer = buf;
  src.loop = true;
  src.loopStart = 0;
  src.loopEnd = buf.duration;
  g.gain.value = BGM_WANT.vol;
  src.connect(g).connect(c.destination);
  src.onended = () => {
    if (BGM_WANT) {
      BGM = null;
      setTimeout(startBgm, 0);
    }
  };
  src.start();
  BGM = src;
}

/** 停止 BGM 並清除「想播」的意圖。 */
export function stopBgm(): void {
  BGM_WANT = null;
  if (BGM) {
    try {
      BGM.onended = null;
      BGM.stop();
    } catch (e) {
      /* 瀏覽器可能因音源已結束或狀態競爭而令 stop() 拋錯，停止 BGM 時刻意忽略 */
    }
    BGM = null;
  }
}

/** 是否正在播 BGM */
export function isBgmPlaying(): boolean {
  return !!BGM;
}

/** 是否「想播」BGM（供 UI 判斷要不要重播） */
export function isBgmWanted(): boolean {
  return !!BGM_WANT;
}

/**
 * 頁面回到前景時，若 BGM 想播但被瀏覽器暫停，就 resume AudioContext
 * 並視需要重新接上 loop。
 *
 * 原本這段邏輯寫在 app.js 裡，直接讀模組私有的 BGM_WANT / BGM。
 * 接線後改由模組自己負責，避免私有狀態外洩。
 */
export function resumeBgmIfNeeded(): void {
  if (!SOUND_ON || !BGM_WANT) return;
  audioCtx();
  if (!BGM) startBgm();
}

/* 瀏覽器把頁面切到背景時常會 suspend AudioContext；回到前景自動補回。 */
if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return;
    resumeBgmIfNeeded();
  });
}

export default {
  SFX_SRC, SFX_CORE, SFX_REST, SOUND_KEY,
  audioCtx, loadSfx, sfx, drumRoll, stopDrumRoll, bgm, startBgm, stopBgm,
  isSfxLoading, hasSfx, isBgmPlaying, isBgmWanted, resumeBgmIfNeeded,
  isSoundOn, setSoundOn, refreshSoundPreference,
};
