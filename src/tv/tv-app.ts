/**
 * 百獸台 · Android TV 10-foot 客廳版前端
 *
 * 獨立於網頁版 app.ts / index.html，只服務 tv.html。
 * - 1920×1080 固定設計稿，等比置中縮放；所有操作介面保持 5% 安全邊距。
 * - 視覺 1:1 對齊最新網頁版綜藝棚（Royal Cobalt Stage）：沿用 src/styles/tokens.css 與
 *   public/art/ui/* 實圖素材（logo-beasttv、trophy-crown、podium-1st/2nd/3rd、
 *   btn-gold/red/amber/green/glass、btn-orb-glass、btn-blue-orb、console-frame…）。
 * - 題庫：內建 samples/question-bank-v2.json（8 大分類 × 40 題 = 320 題），
 *   /api/tv/banks 有資料時合併；選題庫時可用遙控器左右鍵切換難度（全部／簡單／中等／困難）
 *   與回合時間（60／90 秒）。
 * - 出題接上 src/shared/deck.ts 的 12 小時跨局防重複洗牌袋（新題優先 + 每局 Fisher–Yates 重洗；
 *   同一局題池用盡先重洗，跨回合唔會帶上一回合最後嗰題去下一回合開局）。
 * - 倒數環重用 src/shared/ui/ring.ts（藍 → 橘 → 紅三段狀態），彩帶重用 src/shared/confetti.ts。
 * - 四個畫面：首頁 → 題庫／難度／時間 → 遊戲 → 頒獎台。
 * - 宣告式焦點導航：每個畫面用明確的 focus id 列（FocusLayout.rows）同少量 overrides，
 *   完全唔用 getBoundingClientRect 幾何最近鄰。
 * - 所有裝飾動畫只用 transform / opacity / filter，並且唔受 prefers-reduced-motion 影響
 *   （SlimboxTV 實測 animator_duration_scale=0）。
 */

import questionBankV2 from "../../samples/question-bank-v2.json";
import { isBankLevel, type BankLevel } from "../shared/bank.ts";
import { buildOrderedPool, getSeenCount, markSeen } from "../shared/deck.ts";
import { icon, type IconName } from "../shared/icons.ts";
import { launchConfetti, type ConfettiController } from "../shared/confetti.ts";
import { renderRing } from "../shared/ui/ring.ts";
import { renderQrSvg } from "./qr.ts";

/* ================= 設計稿與常數 ================= */

export const DESIGN_WIDTH = 1920;
export const DESIGN_HEIGHT = 1080;
export const SAFE_MARGIN_RATIO = 0.05;

export const TV_BANKS_ENDPOINT = "/api/tv/banks";
export const BANKS_TIMEOUT_MS = 2500;
export const MAX_TV_BANKS = 12;

export const ROUND_OPTIONS = [30, 60, 90, 120] as const;
export type TvRoundSeconds = (typeof ROUND_OPTIONS)[number];
export const DEFAULT_ROUND_SECONDS: TvRoundSeconds = 60;

export const TURNS_PER_TEAM = 2;
export const TOTAL_TURNS = TURNS_PER_TEAM * 2;
export const READY_COUNTDOWN_MS = 3000;
export const URGENT_SECONDS = 10;

export const SCORE = { correct: 1, skip: 0, foul: -1 } as const;

export type TvScreen = "home" | "banks" | "game" | "result";
export type TvDirection = "up" | "down" | "left" | "right";
export type TvPhase = "ready" | "playing" | "paused" | "turnEnd" | "finished";
export type JudgeAction = "ok" | "skip" | "foul";
export type TvTeamId = "A" | "B" | "C";
export type TvAnimalId = "bunny" | "bear" | "fox";
export type TvSpritePose = "idle" | "correct" | "skip" | "foul";

/** 客廳版固定動物隊伍：沿用 art/team 的兔兔與棕熊素材，唔使打字改名。 */
export interface TvTeamConfig {
  id: TvTeamId;
  animal: TvAnimalId;
  name: string;
  color: string;
}

/** 預設客廳版 2 隊（兔兔隊／棕熊隊）；本機設定可加至 3 隊（狐狸隊）。 */
export const TV_TEAMS: readonly TvTeamConfig[] = Object.freeze([
  { id: "A", animal: "bunny", name: "兔兔隊", color: "#F472B6" },
  { id: "B", animal: "bear", name: "棕熊隊", color: "#E0A15A" },
]);
export const TV_TEAM_IDS: readonly TvTeamId[] = Object.freeze(["A", "B", "C"]);
export const MAX_TV_TEAMS = TV_TEAM_IDS.length;

const TEAM_CONFIG_BY_ID: Record<TvTeamId, TvTeamConfig> = {
  A: TV_TEAMS[0]!,
  B: TV_TEAMS[1]!,
  C: { id: "C", animal: "fox", name: "狐狸隊", color: "#7C5CFF" },
};

export function tvTeamConfig(teamId: TvTeamId): TvTeamConfig {
  return TEAM_CONFIG_BY_ID[teamId];
}

/** 圓形大頭照（隊伍膠囊、頒獎台銘牌用）。 */
export function tvTeamIcon(teamId: TvTeamId): string {
  return `/art/team/${tvTeamConfig(teamId).animal}.webp`;
}

/** 動作精靈圖：idle / correct / skip / foul。 */
export function tvTeamSprite(teamId: TvTeamId, pose: TvSpritePose = "idle"): string {
  return `/art/team/${tvTeamConfig(teamId).animal}-${pose}.webp`;
}

/** 題庫卡分類徽章底色（依分類順序循環）。 */
export const CATEGORY_ACCENTS: readonly string[] = Object.freeze([
  "#FF6B6B", "#34C759", "#FFB01F", "#3898FF",
  "#2ED3FF", "#B07CFF", "#FF7AC6", "#5B8DEF",
]);

export type TvBankSource = "api" | "builtin" | "offline";

export interface TvQuestion {
  id: string;
  text: string;
  /** 難度；舊 API 題目冇標示時視為 medium。 */
  difficulty?: BankLevel;
}

export interface TvBank {
  id: string;
  name: string;
  subtitle: string;
  questions: TvQuestion[];
  source: TvBankSource;
  /** 跨局防重複洗牌袋鍵（可選；預設由 bank.id 推導）。 */
  deckKey?: string;
}

export interface TvTeamState {
  id: TvTeamId;
  name: string;
  score: number;
  correct: number;
  skip: number;
  foul: number;
}

export interface PodiumEntry extends TvTeamState {
  rank: number;
}

export interface TurnStats {
  correct: number;
  skip: number;
  foul: number;
}

/* ================= 縮放 ================= */

/**
 * 等比例縮放係數：min(innerWidth / 1920, innerHeight / 1080)。
 * 960×540（DPR 2.0）= 0.5；1280×720 = 0.666…；1920×1080 = 1。
 */
export function computeStageScale(viewportWidth: number, viewportHeight: number): number {
  if (
    !Number.isFinite(viewportWidth) || !Number.isFinite(viewportHeight)
    || viewportWidth <= 0 || viewportHeight <= 0
  ) {
    return 1;
  }
  return Math.min(viewportWidth / DESIGN_WIDTH, viewportHeight / DESIGN_HEIGHT);
}

/** 將 --tv-scale 寫入容器；.tv-stage 用 transform: translate(-50%,-50%) scale(var(--tv-scale)) 置中。 */
export function applyStageScale(
  element: Pick<HTMLElement, "style">,
  viewportWidth: number,
  viewportHeight: number,
): number {
  const scale = computeStageScale(viewportWidth, viewportHeight);
  element.style.setProperty("--tv-scale", String(scale));
  return scale;
}

/* ================= 難度 ================= */

export type TvDifficulty = "all" | "easy" | "medium" | "hard";
export const DIFFICULTY_OPTIONS = ["all", "easy", "medium", "hard"] as const;

export const DIFFICULTY_LABELS: Readonly<Record<TvDifficulty, string>> = Object.freeze({
  all: "全部",
  easy: "簡單",
  medium: "中等",
  hard: "困難",
});

export function normalizeDifficulty(value: unknown): TvDifficulty {
  return value === "easy" || value === "medium" || value === "hard" ? value : "all";
}

/** 左右鍵：右＝下一個難度、左＝上一個（循環）。 */
export function cycleDifficulty(current: TvDifficulty, direction: "left" | "right"): TvDifficulty {
  const index = DIFFICULTY_OPTIONS.indexOf(normalizeDifficulty(current));
  const count = DIFFICULTY_OPTIONS.length;
  const next = (index + (direction === "right" ? 1 : -1) + count) % count;
  return DIFFICULTY_OPTIONS[next]!;
}

export function questionDifficulty(question: TvQuestion): BankLevel {
  return isBankLevel(question.difficulty) ? question.difficulty : "medium";
}

/** 依難度篩選題目；"all" 回傳原題庫。 */
export function filterBankByDifficulty(bank: TvBank, difficulty: TvDifficulty): TvBank {
  const filter = normalizeDifficulty(difficulty);
  if (filter === "all") return bank;
  return {
    ...bank,
    questions: bank.questions.filter((question) => questionDifficulty(question) === filter),
  };
}

export function difficultyCount(bank: TvBank, difficulty: TvDifficulty): number {
  const filter = normalizeDifficulty(difficulty);
  if (filter === "all") return bank.questions.length;
  return bank.questions.filter((question) => questionDifficulty(question) === filter).length;
}

/**
 * 每個分類一個洗牌袋鍵：同一分類跨難度（全部／簡單／中等／困難）、跨局
 * 共用同一份 12 小時已出題記錄。舊版將難度砌入鍵名，會令喺「全部」出過嘅題
 * 一轉去「簡單／中等／困難」就被當成新題即時重複。
 */
export function tvDeckKey(bankId: string): string {
  return `v2-${bankId}`;
}

/* ================= 純本地設定（Android TV APK ↔ 手機掃碼控制） ================= */

/**
 * 手機經 Android TV APK 嘅本地設定伺服器（window.BeastTvLocal）同步過嚟嘅設定。
 * 全部欄位都會做安全正規化；未知／壞值會保留原本設定或跌返合理預設。
 */
export interface TvLocalConfig {
  soundOn: boolean;
  /** 上次選用嘅題庫分類 id；空字串＝用預設第一類。 */
  bankId: string;
  difficulty: TvDifficulty;
  turnSeconds: TvRoundSeconds;
  /** 每隊回合數（1–5）；總回合 = rounds × teamCount。 */
  rounds: number;
  /** 每回合跳過上限（0–20；0＝不限）。 */
  skipLimit: number;
  /** 犯規扣分（0–5，正數＝扣幾分）。 */
  foulPenalty: number;
  /** 對戰隊伍數（TV 客廳版支援 2–3 隊）。 */
  teamCount: number;
  /** 每隊名稱（長度 = teamCount，最多 12 字）。 */
  teamNames: string[];
}

export interface TvLocalBridge {
  getControlUrl(): string;
  getConfigJson(): string;
  saveConfigJson?(json: string): boolean;
}

/** 注入喺 window 上嘅純本地 bridge 同手機設定更新回呼。 */
export interface TvLocalWindow extends Window {
  BeastTvLocal?: TvLocalBridge;
  __onBeastTvConfigUpdate?: (config: Partial<TvLocalConfig>) => void;
}

declare global {
  interface Window {
    /** Android TV APK 注入嘅純本地設定 bridge（網頁版冇）。 */
    BeastTvLocal?: TvLocalBridge;
    /** 手機更新設定時由 APK 呼叫嘅回呼（由 TV app 安裝）。 */
    __onBeastTvConfigUpdate?: (config: Partial<TvLocalConfig>) => void;
  }
}

/** 各隊預設名（同 TV_TEAM_IDS 對齊）。 */
export const TV_DEFAULT_TEAM_NAMES: readonly string[] = Object.freeze([
  tvTeamConfig("A").name,
  tvTeamConfig("B").name,
  tvTeamConfig("C").name,
]);

export const TV_LOCAL_CONFIG_DEFAULTS: Readonly<TvLocalConfig> = Object.freeze({
  soundOn: true,
  bankId: "",
  difficulty: "all",
  turnSeconds: DEFAULT_ROUND_SECONDS,
  rounds: TURNS_PER_TEAM,
  skipLimit: 0,
  foulPenalty: 1,
  teamCount: 2,
  teamNames: ["兔兔隊", "棕熊隊"],
});

function finiteInt(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return Math.round(value);
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) {
    return Math.round(Number(value));
  }
  return null;
}

function clampInt(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function isTvDifficulty(value: unknown): value is TvDifficulty {
  return value === "all" || value === "easy" || value === "medium" || value === "hard";
}

function normalizeRounds(value: unknown): number {
  const parsed = finiteInt(value);
  return parsed === null ? TURNS_PER_TEAM : clampInt(parsed, 1, 5);
}

function normalizeTeamCount(value: unknown): number {
  const parsed = finiteInt(value);
  return parsed === null ? 2 : clampInt(parsed, 2, MAX_TV_TEAMS);
}

function normalizeSkipLimit(value: unknown): number {
  const parsed = finiteInt(value);
  return parsed === null ? 0 : clampInt(parsed, 0, 20);
}

function normalizeFoulPenalty(value: unknown): number {
  if (typeof value === "boolean") return value ? 1 : 0;
  const parsed = finiteInt(value);
  return parsed === null ? 1 : clampInt(Math.abs(parsed), 0, 5);
}

function normalizeTeamNames(raw: unknown, teamCount: number, base: readonly string[]): string[] {
  const source = Array.isArray(raw) ? raw : [];
  return Array.from({ length: teamCount }, (_, index) => {
    const candidate = typeof source[index] === "string" ? source[index].trim() : "";
    const previous = typeof base[index] === "string" ? base[index].trim() : "";
    const fallback = TV_DEFAULT_TEAM_NAMES[index] ?? `隊伍 ${index + 1}`;
    return (candidate || previous || fallback).slice(0, 12);
  });
}

/** 新副本（避免外面改到預設常數嘅 teamNames 陣列）。 */
export function cloneTvLocalConfig(): TvLocalConfig {
  return { ...TV_LOCAL_CONFIG_DEFAULTS, teamNames: [...TV_LOCAL_CONFIG_DEFAULTS.teamNames] };
}

/**
 * 將 Partial／未知設定安全合併落 base：有效值才覆寫，唔啱型別或超範圍就 clamp／保留原本。
 * 唔會修改 base（回傳新物件＋新 teamNames 陣列）。
 */
export function normalizeTvLocalConfig(
  raw: unknown,
  base: TvLocalConfig = TV_LOCAL_CONFIG_DEFAULTS,
): TvLocalConfig {
  const source = asRecord(raw) ?? {};
  const next: TvLocalConfig = { ...base, teamNames: [...base.teamNames] };

  if (typeof source.soundOn === "boolean") next.soundOn = source.soundOn;
  if (typeof source.bankId === "string") next.bankId = source.bankId.trim().slice(0, 64);
  if (isTvDifficulty(source.difficulty)) next.difficulty = source.difficulty;
  if (source.turnSeconds !== undefined) {
    const seconds = finiteInt(source.turnSeconds);
    if (seconds !== null && (ROUND_OPTIONS as readonly number[]).includes(seconds)) {
      next.turnSeconds = seconds as TvRoundSeconds;
    }
  }
  if (source.rounds !== undefined) next.rounds = normalizeRounds(source.rounds);
  if (source.skipLimit !== undefined) next.skipLimit = normalizeSkipLimit(source.skipLimit);
  if (source.foulPenalty !== undefined) next.foulPenalty = normalizeFoulPenalty(source.foulPenalty);
  if (source.teamCount !== undefined) next.teamCount = normalizeTeamCount(source.teamCount);
  next.teamNames = normalizeTeamNames(source.teamNames ?? base.teamNames, next.teamCount, base.teamNames);
  return next;
}

/** 安全解析 Bridge 傳入嘅 JSON 設定；壞 JSON／非物件／空白一律回 null（唔 throw）。 */
export function parseLocalConfigJson(raw: unknown): Partial<TvLocalConfig> | null {
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  if (!text) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return asRecord(parsed) ? parsed as Partial<TvLocalConfig> : null;
  } catch {
    return null;
  }
}

function readLocalBridge(win: Window): TvLocalBridge | null {
  try {
    const bridge = (win as TvLocalWindow).BeastTvLocal;
    return bridge && typeof bridge === "object" ? bridge : null;
  } catch {
    return null;
  }
}

function readBridgeControlUrl(win: Window): string {
  const bridge = readLocalBridge(win);
  if (!bridge || typeof bridge.getControlUrl !== "function") return "";
  try {
    const url = bridge.getControlUrl();
    return typeof url === "string" ? url.trim() : "";
  } catch {
    return "";
  }
}

function readBridgeConfigJson(win: Window): unknown {
  const bridge = readLocalBridge(win);
  if (!bridge || typeof bridge.getConfigJson !== "function") return null;
  try {
    return bridge.getConfigJson();
  } catch {
    return null;
  }
}

/**
 * 開機讀取本機設定：冇 bridge／壞 JSON／非物件 → 用合理預設（soundOn 沿用舊 localStorage 偏好）。
 */
export function loadLocalConfigFromBridge(win: Window, soundFallback = true): TvLocalConfig {
  const base: TvLocalConfig = { ...cloneTvLocalConfig(), soundOn: soundFallback };
  const parsed = parseLocalConfigJson(readBridgeConfigJson(win));
  return parsed ? normalizeTvLocalConfig(parsed, base) : base;
}

function saveBridgeConfigJson(win: Window, config: TvLocalConfig): boolean {
  const bridge = readLocalBridge(win);
  if (!bridge || typeof bridge.saveConfigJson !== "function") return false;
  try {
    return bridge.saveConfigJson(JSON.stringify(config)) !== false;
  } catch {
    return false;
  }
}

/** 手機掃碼設定卡（無 control URL 時回空字串，網頁版保持乾淨）。唔加入 focus layout。 */
export function localQrCardHtml(controlUrl: string): string {
  const url = typeof controlUrl === "string" ? controlUrl.trim() : "";
  if (!url) return "";
  let svg = "";
  try {
    svg = renderQrSvg(url, { className: "local-qr-svg", title: "手機掃碼設定 QR code" });
  } catch {
    svg = ""; // 網址長過 QR 容量：只顯示文字，唔好令首頁爆
  }
  return `<aside class="local-qr-card" aria-label="手機掃碼設定">
    <div class="local-qr-title">手機掃碼設定</div>
    ${svg ? `<div class="local-qr-code">${svg}</div>` : ""}
    <div class="local-qr-url">${escHtml(url)}</div>
  </aside>`;
}

/* ================= 內建離線題庫 JSON（舊 API 契約 fallback） ================= */

/** 與 /api/tv/banks 相同形狀（id / name / words），供舊版離線 fallback 使用。 */
export const OFFLINE_BANKS_JSON = [
  {
    id: "offline-animals",
    name: "動物王國",
    subtitle: "森林、海洋同天空嘅動物朋友",
    words: [
      "青蛙", "狐狸", "企鵝", "章魚", "鴨子", "兔子",
      "海豚", "棕熊", "長頸鹿", "大象", "猴子", "貓頭鷹",
    ],
  },
  {
    id: "offline-food",
    name: "港式美食",
    subtitle: "街頭小食到茶餐廳經典",
    words: [
      "雞蛋仔", "菠蘿包", "魚蛋", "燒賣", "蛋撻", "雲吞麵",
      "車仔麵", "腸粉", "奶茶", "叉燒飯", "格仔餅", "煎釀三寶",
    ],
  },
  {
    id: "offline-movies",
    name: "電影動畫",
    subtitle: "動畫同電影入面嘅經典角色",
    words: [
      "獅子王", "冰雪奇緣", "蜘蛛俠", "多啦A夢", "龍貓", "千與千尋",
      "超人特工隊", "功夫熊貓", "馴龍記", "海底奇兵", "玩具總動員", "哈利波特",
    ],
  },
  {
    id: "offline-hk",
    name: "香港地標",
    subtitle: "去到香港邊度都認得嘅地標",
    words: [
      "天星小輪", "山頂纜車", "維多利亞港", "廟街", "天壇大佛", "香港電車",
      "黃大仙祠", "海洋公園", "香港迪士尼", "淺水灣", "星光大道", "蘭桂坊",
    ],
  },
] as const;

/* ================= 題庫解析與載入 ================= */

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function pickString(record: Record<string, unknown>, keys: readonly string[]): string {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function extractBankList(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  const record = asRecord(payload);
  if (!record) return [];
  for (const key of ["banks", "categories", "items", "data"]) {
    const value = record[key];
    if (Array.isArray(value)) return value;
    if (value !== null && typeof value === "object") {
      const nested = extractBankList(value);
      if (nested.length) return nested;
    }
  }
  return [];
}

export function normalizeBankId(raw: string, index: number): string {
  const slug = raw.trim().toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return slug || `bank-${index + 1}`;
}

function questionText(entry: unknown): string {
  if (typeof entry === "string") return entry.trim();
  const record = asRecord(entry);
  if (!record) return "";
  return pickString(record, ["text", "t", "word", "question", "q", "title", "name", "label"]);
}

function normalizeKey(text: string): string {
  return text.replace(/\s+/g, "").toLowerCase();
}

function normalizeQuestions(raw: unknown, bankId: string): TvQuestion[] {
  let entries: unknown[] = [];
  if (Array.isArray(raw)) entries = raw;
  else if (typeof raw === "string") entries = raw.split(/\r?\n/);

  const seen = new Set<string>();
  const out: TvQuestion[] = [];
  for (const entry of entries) {
    const text = questionText(entry);
    if (!text || text.startsWith("#")) continue;
    const key = normalizeKey(text);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id: `${bankId}-q${out.length + 1}`, text: text.slice(0, 60), difficulty: "medium" });
  }
  return out;
}

function rawQuestions(record: Record<string, unknown>): unknown {
  for (const key of ["words", "questions", "items", "entries", "list", "text"]) {
    if (record[key] !== undefined) return record[key];
  }
  return [];
}

/**
 * 解析 samples/question-bank-v2.json 形狀：
 *   { categories: [{ id, name, description }], questions: [{ word, categoryId, category, difficulty }] }
 * 依分類分組、去重；冇分類嘅題目歸入「其他」。
 */
export function parseQuestionBankV2(payload: unknown, source: TvBankSource = "builtin"): TvBank[] {
  const record = asRecord(payload);
  if (!record) return [];
  const rawCategories = Array.isArray(record.categories) ? record.categories : [];
  const rawQuestions = Array.isArray(record.questions) ? record.questions : [];
  if (!rawQuestions.length) return [];

  const banks: TvBank[] = [];
  const byId = new Map<string, TvBank>();
  const usedIds = new Set<string>();
  const categoryNameToId = new Map<string, string>();

  const addBank = (rawId: string, name: string, subtitle: string): TvBank => {
    let id = normalizeBankId(rawId, banks.length);
    if (usedIds.has(id)) {
      let suffix = 2;
      while (usedIds.has(`${id}-${suffix}`)) suffix += 1;
      id = `${id}-${suffix}`;
    }
    usedIds.add(id);
    const bank: TvBank = { id, name: name.slice(0, 40), subtitle: subtitle.slice(0, 80), questions: [], source };
    banks.push(bank);
    byId.set(id, bank);
    if (name) categoryNameToId.set(name, id);
    return bank;
  };

  rawCategories.forEach((entry, index) => {
    const category = asRecord(entry);
    if (!category) return;
    const name = pickString(category, ["name", "title", "label"]);
    const rawId = pickString(category, ["id", "slug", "key"]) || name || `category-${index + 1}`;
    const subtitle = pickString(category, ["description", "subtitle", "desc"]);
    addBank(rawId, name || rawId, subtitle);
  });

  let otherBank: TvBank | null = null;
  for (const entry of rawQuestions) {
    const item = asRecord(entry);
    if (!item) continue;
    const word = questionText(item);
    if (!word || word.startsWith("#")) continue;
    const rawCat = pickString(item, ["categoryId", "category", "cat"]);
    const categoryName = pickString(item, ["category", "categoryName"]);
    let bank = (rawCat ? byId.get(normalizeBankId(rawCat, 0)) : undefined)
      ?? (categoryName ? byId.get(categoryNameToId.get(categoryName) ?? "") : undefined);
    if (!bank && rawCat) {
      const directId = normalizeBankId(rawCat, banks.length);
      bank = byId.get(directId);
    }
    if (!bank) {
      if (!otherBank) {
        otherBank = banks.find((entryBank) => entryBank.id === "other") ?? addBank("other", "其他", "未分類題目");
      }
      bank = otherBank;
    }
    const key = normalizeKey(word);
    if (!key || bank.questions.some((question) => normalizeKey(question.text) === key)) continue;
    const rawLevel = pickString(item, ["difficulty", "level", "d"]).toLowerCase();
    const difficulty: BankLevel = isBankLevel(rawLevel) ? rawLevel : "medium";
    bank.questions.push({
      id: `${bank.id}-q${bank.questions.length + 1}`,
      text: word.slice(0, 60),
      difficulty,
    });
  }

  return banks.filter((bank) => bank.questions.length > 0);
}

export interface QuestionBankV2Payload {
  version?: number;
  name?: string;
  categories?: unknown[];
  questions?: unknown[];
}

/** 內建題庫（預設載入）：samples/question-bank-v2.json → 8 類 × 40 題 = 320 題。 */
export function builtinBanks(): TvBank[] {
  return parseQuestionBankV2(questionBankV2 as QuestionBankV2Payload, "builtin");
}

/**
 * 接受以下形狀：
 * - 陣列：[{ id, name, words }] （/api/tv/banks 實際回傳）
 * - v2 題庫：{ categories: [...], questions: [{ word, categoryId, difficulty }] }
 * - 包裝物件：{ banks | categories | items | data: [...] } 或 { ok:true, banks:[...] }
 * - 題目欄位可用 words / questions / text / entries；元素可為字串或 { text | t | word | ... }
 */
export function parseBanksResponse(payload: unknown): TvBank[] {
  const record = asRecord(payload);
  if (record && Array.isArray(record.questions)) {
    return parseQuestionBankV2(record, "api");
  }
  const list = extractBankList(payload);
  const out: TvBank[] = [];
  const usedIds = new Set<string>();
  list.forEach((entry, index) => {
    const item = asRecord(entry);
    if (!item) return;
    const rawId = pickString(item, ["id", "slug", "key"]) || `bank-${index + 1}`;
    let id = normalizeBankId(rawId, index);
    if (usedIds.has(id)) {
      let suffix = 2;
      while (usedIds.has(`${id}-${suffix}`)) suffix += 1;
      id = `${id}-${suffix}`;
    }
    const name = (pickString(item, ["name", "title", "label"]) || id).slice(0, 40);
    const subtitle = pickString(item, ["subtitle", "description", "desc"]).slice(0, 80);
    const questions = normalizeQuestions(rawQuestions(item), id);
    if (!questions.length) return;
    usedIds.add(id);
    out.push({ id, name, subtitle, questions, source: "api" });
  });
  return out;
}

export function offlineBanks(): TvBank[] {
  return parseBanksResponse(OFFLINE_BANKS_JSON).map((bank) => ({ ...bank, source: "offline" as const }));
}

/**
 * 合併題庫：同名 id 會合併題目（去重、以基底題庫順序為主），其他 API 題庫附加在後。
 * 上限 MAX_TV_BANKS 類；API 有貢獻時該類標記為 "api"，方便 UI 顯示來源。
 */
export function mergeTvBanks(
  base: readonly TvBank[],
  extra: readonly TvBank[],
  limit: number = MAX_TV_BANKS,
): TvBank[] {
  const out: TvBank[] = base.map((bank) => ({ ...bank, questions: bank.questions.slice() }));
  for (const incoming of extra) {
    const existing = out.find((bank) => bank.id === incoming.id);
    if (existing) {
      const seen = new Set(existing.questions.map((question) => normalizeKey(question.text)));
      for (const question of incoming.questions) {
        const key = normalizeKey(question.text);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        existing.questions.push({ ...question, id: `${existing.id}-q${existing.questions.length + 1}` });
      }
      existing.source = "api";
      if (!existing.subtitle && incoming.subtitle) existing.subtitle = incoming.subtitle;
    } else if (!out.some((bank) => bank.id === incoming.id)) {
      out.push({ ...incoming, questions: incoming.questions.slice() });
    }
  }
  return out.slice(0, limit);
}

/**
 * 先準備內建 v2 題庫（8 類 × 40 題）；再讀 /api/tv/banks，成功就合併（同 id 合題、其他附加）。
 * 任何網絡錯誤、逾時、非 2xx、JSON 解析失敗或空清單，一律回傳內建題庫。永不 reject。
 */
export async function loadTvBanks(
  fetchImpl?: typeof fetch,
  timeoutMs = BANKS_TIMEOUT_MS,
): Promise<TvBank[]> {
  const builtin = builtinBanks();
  const fallback = builtin.length ? builtin : offlineBanks();
  const impl = fetchImpl ?? (typeof fetch === "function" ? fetch : undefined);
  if (impl) {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    try {
      if (controller && timeoutMs > 0) {
        timer = setTimeout(() => controller.abort(), timeoutMs);
      }
      const response = await impl(TV_BANKS_ENDPOINT, {
        headers: { accept: "application/json" },
        cache: "no-store",
        signal: controller?.signal,
      });
      if (response?.ok) {
        const payload: unknown = await response.json();
        const apiBanks = parseBanksResponse(payload);
        if (apiBanks.length) return mergeTvBanks(fallback, apiBanks);
      }
    } catch {
      /* 網絡／逾時／解析失敗 → 用內建題庫 */
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  }
  return fallback;
}

/* ================= 計分與頒獎台 ================= */

/** 分數高者排前；同分並列同一名次；再同分以答對數、隊名排序。 */
export function buildPodium(teams: readonly TvTeamState[]): PodiumEntry[] {
  const sorted = teams.map((team) => ({ ...team })).sort(
    (a, b) => b.score - a.score || b.correct - a.correct || a.name.localeCompare(b.name),
  );
  let rank = 0;
  let previousScore: number | null = null;
  return sorted.map((team, index) => {
    if (team.score !== previousScore) {
      rank = index + 1;
      previousScore = team.score;
    }
    return { ...team, rank };
  });
}

/**
 * 決定每隊在頒獎台的欄位：冠軍置中（2）、亞軍左（1）、季軍右（3）。
 * 並列冠軍時依序佔用 2、1、3；任何超額情況退回下一個空欄。
 */
export function podiumSlots(entries: readonly PodiumEntry[]): number[] {
  const used = new Set<number>();
  const preferred: Record<number, readonly number[]> = { 1: [2, 1, 3], 2: [1], 3: [3] };
  return entries.map((entry) => {
    for (const slot of preferred[Math.min(entry.rank, 3)] ?? []) {
      if (!used.has(slot)) {
        used.add(slot);
        return slot;
      }
    }
    for (let slot = 1; slot <= 3; slot += 1) {
      if (!used.has(slot)) {
        used.add(slot);
        return slot;
      }
    }
    return 2;
  });
}

/* ================= 宣告式焦點順序 ================= */

export interface FocusLayout {
  defaultFocus: string;
  /** 明確焦點列；同一列由左至右，上下列對齊同一欄（短列夾到最右）。 */
  rows: string[][];
  /** 少量例外：例如始終由最後一列跳去時間／難度掣。 */
  overrides?: Record<string, Partial<Record<TvDirection, string>>>;
}

export const BANK_TIME_FOCUS_ID = "tv-bank-time";
export const BANK_DIFFICULTY_FOCUS_ID = "tv-bank-difficulty";

export function bankFocusId(index: number): string {
  return `tv-bank-${index}`;
}

export const HOME_FOCUS_LAYOUT: FocusLayout = {
  defaultFocus: "tv-home-start",
  rows: [["tv-home-start"], ["tv-home-sound"]],
};

export const RESULT_FOCUS_LAYOUT: FocusLayout = {
  defaultFocus: "tv-result-again",
  rows: [["tv-result-again", "tv-result-home"]],
};

export const PAUSE_FOCUS_LAYOUT: FocusLayout = {
  defaultFocus: "tv-pause-resume",
  rows: [["tv-pause-resume"], ["tv-pause-quit"]],
};

export const TURN_END_FOCUS_LAYOUT: FocusLayout = {
  defaultFocus: "tv-turn-next",
  rows: [["tv-turn-next"]],
};

/**
 * 題庫畫面：題庫卡每 2 張一列；右欄第一列係難度掣、第二列係時間掣（冇第二列就排第一列尾）。
 * 任何右欄題庫卡按右會跳去難度掣；難度／時間掣的左右鍵由控制器用來切換選項，所以 layout
 * 的 left／right 留在原地；上下就返去題庫卡。省略 difficultyId 時保留舊版單時間掣行為。
 */
export function buildBankFocusLayout(
  bankIds: readonly string[],
  timeId: string = BANK_TIME_FOCUS_ID,
  difficultyId?: string,
): FocusLayout {
  const rows: string[][] = [];
  for (let i = 0; i < bankIds.length; i += 2) {
    rows.push(bankIds.slice(i, i + 2));
  }
  if (rows.length === 0) rows.push([]);
  rows[0]!.push(difficultyId ?? timeId);
  if (difficultyId) {
    if (rows.length > 1) rows[1]!.push(timeId);
    else rows[0]!.push(timeId);
  }

  const firstRight = bankIds[Math.min(1, bankIds.length - 1)];
  const lastBank = bankIds[bankIds.length - 1];
  const overrides: Record<string, Partial<Record<TvDirection, string>>> = {};
  const rightColumnTarget = difficultyId ?? timeId;

  for (let i = 1; i < bankIds.length; i += 2) {
    overrides[bankIds[i]!] = { ...(overrides[bankIds[i]!] ?? {}), right: rightColumnTarget };
  }

  if (difficultyId) {
    overrides[difficultyId] = {
      left: difficultyId,
      right: difficultyId,
      up: firstRight ?? timeId,
      down: timeId,
    };
    overrides[timeId] = {
      left: timeId,
      right: timeId,
      up: difficultyId,
      down: lastBank ?? difficultyId,
    };
  } else {
    overrides[timeId] = {
      left: timeId,
      right: timeId,
      up: firstRight ?? timeId,
      down: lastBank ?? firstRight ?? timeId,
    };
  }

  return {
    defaultFocus: bankIds[0] ?? difficultyId ?? timeId,
    rows,
    overrides,
  };
}

export function layoutContainsId(layout: FocusLayout, id: string): boolean {
  return layout.rows.some((row) => row.includes(id));
}

/**
 * 宣告式焦點移動：先查 overrides，再按 rows 的明確行列關係移動；移到邊界就留在原處。
 * 唔使用任何座標或幾何計算。
 */
export function nextFocusId(
  layout: FocusLayout,
  currentId: string,
  direction: TvDirection,
): string {
  const override = layout.overrides?.[currentId]?.[direction];
  if (override) return override;

  let rowIndex = -1;
  let columnIndex = -1;
  for (let r = 0; r < layout.rows.length; r += 1) {
    const column = layout.rows[r]!.indexOf(currentId);
    if (column >= 0) {
      rowIndex = r;
      columnIndex = column;
      break;
    }
  }
  if (rowIndex < 0) return layout.defaultFocus;

  const row = layout.rows[rowIndex]!;
  if (direction === "left") return row[columnIndex - 1] ?? currentId;
  if (direction === "right") return row[columnIndex + 1] ?? currentId;

  const targetRow = layout.rows[rowIndex + (direction === "up" ? -1 : 1)];
  if (!targetRow) return currentId;
  return targetRow[Math.min(columnIndex, targetRow.length - 1)] ?? currentId;
}

/* ================= 回合時間 ================= */

export function normalizeRoundSeconds(value: unknown): TvRoundSeconds {
  return typeof value === "number" && (ROUND_OPTIONS as readonly number[]).includes(value)
    ? (value as TvRoundSeconds)
    : DEFAULT_ROUND_SECONDS;
}

function stepRoundSeconds(current: number, delta: number): TvRoundSeconds {
  const index = ROUND_OPTIONS.indexOf(normalizeRoundSeconds(current));
  const next = (index + delta + ROUND_OPTIONS.length) % ROUND_OPTIONS.length;
  return ROUND_OPTIONS[next]!;
}

/** 左右鍵：左＝上一個較短回合時間、右＝下一個較長（循環 30／60／90／120）。 */
export function adjustRoundSeconds(
  direction: "left" | "right",
  current: number = DEFAULT_ROUND_SECONDS,
): TvRoundSeconds {
  return stepRoundSeconds(current, direction === "right" ? 1 : -1);
}

/** Enter／OK 在時間掣上：循環下一個回合時間（30 → 60 → 90 → 120 → 30）。 */
export function toggleRoundSeconds(current: number = DEFAULT_ROUND_SECONDS): TvRoundSeconds {
  return stepRoundSeconds(current, 1);
}

export function questionSizeClass(text: string): string {
  const length = [...text].length;
  if (length <= 4) return "size-xxl";
  if (length <= 7) return "size-xl";
  if (length <= 12) return "size-lg";
  if (length <= 20) return "size-md";
  return "size-sm";
}

/* ================= 按鍵 ================= */

export function directionFromKey(key: string, keyCode = 0): TvDirection | null {
  switch (key) {
    case "ArrowUp": return "up";
    case "ArrowDown": return "down";
    case "ArrowLeft": return "left";
    case "ArrowRight": return "right";
    default: break;
  }
  switch (keyCode) {
    case 38: return "up";
    case 40: return "down";
    case 37: return "left";
    case 39: return "right";
    default: return null;
  }
}

const CONFIRM_KEYS: ReadonlySet<string> = new Set(["Enter", "Select", "OK", "Accept"]);

export function isConfirmKey(key: string, keyCode = 0): boolean {
  return CONFIRM_KEYS.has(key) || keyCode === 13;
}

export function isBackKey(key: string, keyCode = 0): boolean {
  return key === "Escape" || key === "BrowserBack" || key === "GoBack" || key === "Back" || keyCode === 27;
}

/* ================= 遊戲核心（無 DOM、可單元測試） ================= */

export type TurnAdvanceResult = "next" | "finished" | "ignored";

export interface TvGameDeckOptions {
  /** 覆寫洗牌袋鍵（預設 bank.deckKey ?? `tv-${bank.id}`）。 */
  deckKey?: string;
  /** false = 唔寫入 12 小時已出題記錄（純邏輯測試用）；預設 true。 */
  persistSeen?: boolean;
  /** 每隊回合數（1–5；預設 TURNS_PER_TEAM = 2）。總回合 = rounds × teamCount。 */
  rounds?: number;
  /** 對戰隊伍數（2–3；預設 2）。 */
  teamCount?: number;
  /** 隊伍名稱（按 A/B/C 次序；預設兔兔隊／棕熊隊／狐狸隊）。 */
  teamNames?: readonly string[];
  /** 每回合跳過上限（0 = 不限；預設 0）。 */
  skipLimit?: number;
  /** 犯規扣分（預設 1）。 */
  foulPenalty?: number;
}

interface PoolEntry {
  t: string;
  q: TvQuestion;
}

/** Fisher–Yates 原地洗牌；rng 回傳 NaN 或超出範圍時安全降級（同 deck.ts 一致）。 */
function shuffleWithRng<T>(list: T[], rng: () => number): void {
  for (let i = list.length - 1; i > 0; i -= 1) {
    const value = Number(rng());
    const j = Number.isFinite(value) ? Math.min(i, Math.max(0, Math.floor(value * (i + 1)))) : 0;
    const current = list[i]!;
    list[i] = list[j]!;
    list[j] = current;
  }
}

export class TvGame {
  readonly bank: TvBank;
  readonly roundSeconds: TvRoundSeconds;
  readonly totalTurns: number;
  readonly roundsPerTeam: number;
  readonly teamCount: number;
  readonly skipLimit: number;
  readonly foulPenalty: number;
  readonly teams: TvTeamState[];
  readonly deckKey: string;

  turnIndex = 0;
  phase: TvPhase = "ready";
  remainingMs: number;
  readyRemainingMs = READY_COUNTDOWN_MS;
  questionSerial = 1;
  currentQuestion: TvQuestion;
  turnStats: TurnStats = { correct: 0, skip: 0, foul: 0 };

  private pausedFrom: "ready" | "playing" | "turnEnd" | null = null;
  private pool: PoolEntry[];
  private deckPos = 0;
  private readonly rng: () => number;
  private readonly persistSeen: boolean;

  constructor(
    bank: TvBank,
    roundSeconds: number = DEFAULT_ROUND_SECONDS,
    rng: () => number = Math.random,
    deckOptions: TvGameDeckOptions = {},
  ) {
    if (!bank.questions.length) throw new Error("TvGame requires a bank with at least one question");
    this.bank = bank;
    this.roundSeconds = normalizeRoundSeconds(roundSeconds);
    this.remainingMs = this.roundSeconds * 1000;
    this.rng = rng;
    this.deckKey = deckOptions.deckKey ?? bank.deckKey ?? `tv-${bank.id}`;
    this.persistSeen = deckOptions.persistSeen !== false;
    this.roundsPerTeam = normalizeRounds(deckOptions.rounds);
    this.teamCount = normalizeTeamCount(deckOptions.teamCount);
    this.skipLimit = normalizeSkipLimit(deckOptions.skipLimit);
    this.foulPenalty = normalizeFoulPenalty(deckOptions.foulPenalty);
    this.totalTurns = this.roundsPerTeam * this.teamCount;
    const names = Array.isArray(deckOptions.teamNames) ? deckOptions.teamNames : [];
    this.teams = TV_TEAM_IDS.slice(0, this.teamCount).map((id, index) => {
      const base = tvTeamConfig(id);
      const custom = typeof names[index] === "string" ? names[index]!.trim() : "";
      return { id, name: (custom || base.name).slice(0, 12), score: 0, correct: 0, skip: 0, foul: 0 };
    });
    this.pool = this.buildPool();
    this.deckPos = 0;
    this.currentQuestion = this.pool[0]!.q;
    this.noteSeen();
  }

  /** 題庫全部題目（保留原本次序）轉成題池項目。 */
  private bankEntries(): PoolEntry[] {
    return this.bank.questions.map((question) => ({ t: question.text, q: question }));
  }

  /**
   * 開局題池（跨局）：先用 src/shared/deck.ts 排出「未出過嘅新題（已用 rng 洗牌）排前、
   * 已出過嘅舊題排後」；但 deck.ts 會將舊題按「上次出題時間由舊到新」固定排序，
   * 全部題都出過一次之後（或舊題多過新題時），每次開局都會重播同一條固定次序。
   * 所以呢度再將舊題嗰段用 Fisher–Yates 重新洗牌（同一個 rng），確保每次開局
   * 都真正隨機，同時維持「12 小時內新題優先」。
   */
  private buildPool(): PoolEntry[] {
    const entries = this.bankEntries();
    const ordered = buildOrderedPool(entries, this.deckKey, this.rng);
    const seenCount = getSeenCount(entries, this.deckKey);
    if (seenCount <= 1) return ordered;
    const unseenCount = Math.max(0, entries.length - seenCount);
    const seenEntries = ordered.slice(unseenCount);
    shuffleWithRng(seenEntries, this.rng);
    ordered.splice(unseenCount, seenEntries.length, ...seenEntries);
    return ordered;
  }

  /**
   * 同一局題池用盡（全部題目都出過一次）後重新洗牌：直接以 Fisher–Yates
   * 重排整個分類＋難度題池，唔再經 deck.ts 嘅「已出過依時間排序」（否則會
   * 原封不動重播剛過去嗰一圈）。並盡量避免新一圈第一題同上一題相同。
   */
  private refillPool(): void {
    const previousText = this.currentQuestion.text;
    const nextEntries = this.bankEntries();
    shuffleWithRng(nextEntries, this.rng);
    if (nextEntries.length > 1 && nextEntries[0]!.t === previousText) {
      const swapIndex = nextEntries.findIndex((entry, index) => index > 0 && entry.t !== previousText);
      if (swapIndex > 0) {
        const first = nextEntries[0]!;
        nextEntries[0] = nextEntries[swapIndex]!;
        nextEntries[swapIndex] = first;
      }
    }
    this.pool = nextEntries;
    this.deckPos = 0;
  }

  private noteSeen(): void {
    if (this.persistSeen) markSeen(this.deckKey, this.currentQuestion.text);
  }

  private beginPlaying(): void {
    this.remainingMs = this.roundSeconds * 1000;
    this.turnStats = { correct: 0, skip: 0, foul: 0 };
    this.phase = "playing";
  }

  private advanceQuestion(): void {
    this.deckPos += 1;
    if (this.deckPos >= this.pool.length) {
      this.refillPool();
    }
    this.currentQuestion = this.pool[this.deckPos]!.q;
    this.noteSeen();
  }

  get currentTeamIndex(): number {
    return this.turnIndex % this.teams.length;
  }

  get currentTeam(): TvTeamState {
    return this.teams[this.currentTeamIndex]!;
  }

  get isLastTurn(): boolean {
    return this.turnIndex >= this.totalTurns - 1;
  }

  get remainingSeconds(): number {
    return Math.max(0, Math.ceil(this.remainingMs / 1000));
  }

  get readySeconds(): number {
    return Math.max(0, Math.ceil(this.readyRemainingMs / 1000));
  }

  /** 推進計時。ready 倒數完會轉 playing；playing 歸零會轉 turnEnd。回傳 phase 有否改變。 */
  tick(deltaMs: number): boolean {
    const delta = Number.isFinite(deltaMs) ? Math.max(0, deltaMs) : 0;
    if (this.phase === "ready") {
      this.readyRemainingMs = Math.max(0, this.readyRemainingMs - delta);
      if (this.readyRemainingMs <= 0) {
        this.beginPlaying();
        return true;
      }
      return false;
    }
    if (this.phase === "playing") {
      this.remainingMs = Math.max(0, this.remainingMs - delta);
      if (this.remainingMs <= 0) {
        this.phase = "turnEnd";
        return true;
      }
    }
    return false;
  }

  /** 準備畫面按 OK：跳過 3 秒倒數，立即開始計時。 */
  skipReady(): boolean {
    if (this.phase !== "ready") return false;
    this.readyRemainingMs = 0;
    this.beginPlaying();
    return true;
  }

  /** 判定：正確 +1、犯規扣 foulPenalty（預設 1）、跳過 0（skipLimit>0 時達上限會拒絕）；每次判定都會換下一題。 */
  judge(action: JudgeAction): boolean {
    if (this.phase !== "playing") return false;
    const team = this.currentTeam;
    if (action === "skip") {
      if (this.skipLimit > 0 && this.turnStats.skip >= this.skipLimit) return false;
      team.score += SCORE.skip;
      team.skip += 1;
      this.turnStats.skip += 1;
    } else if (action === "ok") {
      team.score += SCORE.correct;
      team.correct += 1;
      this.turnStats.correct += 1;
    } else {
      team.score -= this.foulPenalty;
      team.foul += 1;
      this.turnStats.foul += 1;
    }
    this.questionSerial += 1;
    this.advanceQuestion();
    return true;
  }

  pause(): boolean {
    if (this.phase === "paused" || this.phase === "finished") return false;
    this.pausedFrom = this.phase;
    this.phase = "paused";
    return true;
  }

  resume(): boolean {
    if (this.phase !== "paused") return false;
    this.phase = this.pausedFrom ?? "playing";
    this.pausedFrom = null;
    return true;
  }

  /** 暫停面板的「結束本局」，或者直接完成賽事。 */
  endGame(): boolean {
    if (this.phase === "finished") return false;
    this.pausedFrom = null;
    this.phase = "finished";
    return true;
  }

  /** 回合結算後：仍有下一回合 → 轉 ready；已完成最後一回合 → finished。 */
  advanceTurn(): TurnAdvanceResult {
    if (this.phase !== "turnEnd") return "ignored";
    if (this.isLastTurn) {
      this.phase = "finished";
      return "finished";
    }
    this.turnIndex += 1;
    this.readyRemainingMs = READY_COUNTDOWN_MS;
    this.remainingMs = this.roundSeconds * 1000;
    this.turnStats = { correct: 0, skip: 0, foul: 0 };
    // 上一回合計時到嗰題未經判定、而且啱啱先喺畫面出現過；新回合要由題池下一題開始，
    // 唔可以將同一題帶到下一回合開局（否則每回合開局都見到上一回合最後嗰題）。
    this.advanceQuestion();
    this.questionSerial += 1;
    this.phase = "ready";
    return "next";
  }
}

/* ================= HTML 安全 ================= */

export function escHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case "&": return "&amp;";
      case "<": return "&lt;";
      case ">": return "&gt;";
      case '"': return "&quot;";
      default: return "&#39;";
    }
  });
}

/* ================= 瀏覽器 UI 控制器 ================= */

type SfxName = "tap" | "tick" | "dingdong" | "whoosh" | "foul" | "whistle" | "champion";

const SFX_FILES: Readonly<Record<SfxName, string>> = Object.freeze({
  tap: "/sfx/tap.mp3",
  tick: "/sfx/tick.mp3",
  dingdong: "/sfx/dingdong.mp3",
  whoosh: "/sfx/whoosh.mp3",
  foul: "/sfx/foul.mp3",
  whistle: "/sfx/whistle.mp3",
  champion: "/sfx/champion.mp3",
});

const SOUND_KEY = "beasttv.tv.sound";

const ART = Object.freeze({
  logo: "/art/ui/logo-beasttv.webp",
  logoMarquee: "/art/ui/logo-marquee.webp",
  trophyCrown: "/art/ui/trophy-crown.webp",
  consoleFrame: "/art/ui/console-frame.webp",
  orbGlass: "/art/ui/btn-orb-glass.webp",
  orbBlue: "/art/ui/btn-blue-orb.webp",
  timerBezel: "/art/ui/timer-ring-bezel.webp",
  podium1: "/art/ui/podium-1st.webp",
  podium2: "/art/ui/podium-2nd.webp",
  podium3: "/art/ui/podium-3rd.webp",
  btnGold: "/art/ui/btn-gold.webp",
  btnRed: "/art/ui/btn-red.webp",
  btnAmber: "/art/ui/btn-amber.webp",
  btnGreen: "/art/ui/btn-green.webp",
  btnGlass: "/art/ui/btn-glass.webp",
  studioBg: "/art/ui/studio-bg.webp",
});

function readSoundPreference(win: Window): boolean {
  try {
    return win.localStorage.getItem(SOUND_KEY) !== "0";
  } catch {
    return true;
  }
}

/* ---------- 純模板：首頁 ---------- */

function hintBar(items: readonly string[]): string {
  return `<footer class="hint-bar">${items.map((item) => `<span class="hint-item">${item}</span>`).join("")}</footer>`;
}

const HOME_MASCOTS: readonly { src: string; cls: string; delay: string; dur: string }[] = [
  { src: "/art/team/frog-idle.webp", cls: "mascot-frog", delay: "-.3s", dur: "3.6s" },
  { src: "/art/team/octopus-idle.webp", cls: "mascot-octopus", delay: "-1.2s", dur: "3.9s" },
  { src: "/art/team/bunny-idle.webp", cls: "mascot-lead team-a", delay: "-.7s", dur: "3.7s" },
  { src: "/art/team/bear-idle.webp", cls: "mascot-lead team-b", delay: "-1.6s", dur: "4s" },
  { src: "/art/team/penguin-idle.webp", cls: "mascot-penguin", delay: "-2.1s", dur: "3.8s" },
  { src: "/art/team/chick-idle.webp", cls: "mascot-chick", delay: "-.9s", dur: "4.1s" },
];

function soundLabel(soundOn: boolean): string {
  return soundOn ? "音效：開" : "音效：關";
}

function teamChipsHtml(config: TvLocalConfig): string {
  const count = Math.min(config.teamCount, TV_TEAM_IDS.length);
  const chips: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const id = TV_TEAM_IDS[index]!;
    const name = config.teamNames[index] || tvTeamConfig(id).name;
    if (index > 0) chips.push('<span class="home-vs">VS</span>');
    chips.push(`<span class="home-team-chip team-${id.toLowerCase()}"><img src="${tvTeamIcon(id)}" alt="" decoding="async">${escHtml(name)}</span>`);
  }
  return chips.join("");
}

function renderHomeHtml(
  soundOn: boolean,
  config: TvLocalConfig = TV_LOCAL_CONFIG_DEFAULTS,
  localQrUrl = "",
): string {
  const label = soundLabel(soundOn);
  const mascots = HOME_MASCOTS.map(
    (mascot) => `<img class="home-mascot ${mascot.cls}" style="--d:${mascot.dur};--i:${mascot.delay}" src="${mascot.src}" alt="" decoding="async">`,
  ).join("");
  const qr = localQrCardHtml(localQrUrl);
  return `
    <section class="screen home-screen${qr ? " has-local-qr" : ""}" aria-label="百獸台主頁">
      <div class="home-tools">
        <button type="button" class="orb-btn orb-glass home-sound" data-focus-id="tv-home-sound" data-action="toggle-sound" aria-pressed="${soundOn}" aria-label="${label}" title="${label}">${icon(soundOn ? "volume" : "mute")}</button>
      </div>
      <div class="home-hero">
        <img class="brand-marquee" src="${ART.logo}" alt="百獸台" width="1024" height="584" decoding="async">
        <h1 class="home-title sr-only">百獸台</h1>
        <div class="home-mascots" aria-hidden="true">${mascots}</div>
        <div class="home-teams" aria-label="對戰隊伍">${teamChipsHtml(config)}</div>
        <button type="button" class="home-start" data-focus-id="tv-home-start" data-action="home-start">
          <span class="btn-label">開始遊戲</span>${icon("play")}
        </button>
        <div class="landing-sub home-sub">多人同樂 ›</div>
      </div>
      ${qr}
      ${hintBar(["<kbd>↑</kbd><kbd>↓</kbd> 選擇", "<kbd>OK</kbd> 確認"])}
    </section>`;
}

/* ---------- 純模板：選題庫／難度／時間 ---------- */

function renderBanksLoadingHtml(localQrUrl = ""): string {
  const qr = localQrCardHtml(localQrUrl);
  return `
    <section class="screen banks-screen banks-loading${qr ? " has-local-qr" : ""}" aria-label="載入題庫">
      <div class="loading-box">
        <img class="loading-logo" src="${ART.logoMarquee}" alt="" decoding="async">
        <div class="loading-spinner" aria-hidden="true"></div>
        <h1>正在載入題庫…</h1>
        <p>同步線上題庫，同時準備內建 320 題題庫。</p>
      </div>
      ${qr}
      ${hintBar(["<kbd>Back</kbd> 返回"])}
    </section>`;
}

function difficultyPipsHtml(current: TvDifficulty): string {
  return `<div class="opt-pips" aria-hidden="true">${DIFFICULTY_OPTIONS.map(
    (option) => `<span class="opt-pip${option === current ? " is-on" : ""}" data-difficulty="${option}">${DIFFICULTY_LABELS[option]}</span>`,
  ).join("")}</div>`;
}

function timePipsHtml(current: TvRoundSeconds): string {
  return `<div class="opt-pips time-pips" aria-hidden="true">${ROUND_OPTIONS.map(
    (option) => `<span class="opt-pip${option === current ? " is-on" : ""}" data-time="${option}">${option} 秒</span>`,
  ).join("")}</div>`;
}

function bankCardHtml(bank: TvBank, index: number, difficulty: TvDifficulty, selected = false): string {
  const focus = bankFocusId(index);
  const count = difficultyCount(bank, difficulty);
  const accent = CATEGORY_ACCENTS[index % CATEGORY_ACCENTS.length]!;
  const initial = [...bank.name][0] ?? "題";
  const sub = bank.subtitle || "快問快答";
  return `<button type="button" class="bank-card${count === 0 ? " is-empty" : ""}${selected ? " is-selected" : ""}" style="--cat-color:${accent};animation-delay:${index * 40}ms" data-focus-id="${focus}" data-action="pick-bank" data-bank-index="${index}" data-bank-id="${escHtml(bank.id)}" aria-label="${escHtml(bank.name)}，${count} 題" aria-pressed="${selected}">
    <span class="bank-card-badge" aria-hidden="true">${escHtml(initial)}</span>
    <span class="bank-card-name">${escHtml(bank.name)}</span>
    <span class="bank-card-sub">${escHtml(sub)}</span>
    <span class="bank-card-count">${count} 題</span>
  </button>`;
}

interface BanksView {
  config: TvLocalConfig;
  selectedBankId: string;
  localQrUrl: string;
}

function bankSourceBadge(banks: readonly TvBank[]): { text: string; className: string } {
  const apiCount = banks.filter((bank) => bank.source === "api").length;
  const total = banks.length;
  if (apiCount === 0) {
    return { text: `內建題庫 v2 · ${total} 類 320 題`, className: "is-offline" };
  }
  if (apiCount === total) {
    return { text: `線上題庫 · ${total} 類`, className: "is-online" };
  }
  return { text: `線上＋內建題庫 · ${total} 類`, className: "is-online" };
}

function renderBanksContentHtml(
  banks: readonly TvBank[],
  roundSeconds: TvRoundSeconds,
  difficulty: TvDifficulty,
  view: BanksView,
): string {
  const badge = bankSourceBadge(banks);
  const { config, selectedBankId } = view;
  const cards = banks.map((bank, index) => bankCardHtml(bank, index, difficulty, bank.id === selectedBankId)).join("");
  const total = banks.reduce((sum, bank) => sum + difficultyCount(bank, difficulty), 0);
  const qr = localQrCardHtml(view.localQrUrl);
  const teamNames = config.teamNames.slice(0, config.teamCount).map((name) => escHtml(name)).join(" vs ");
  const totalTurns = config.rounds * config.teamCount;
  const skipSuffix = config.skipLimit > 0 ? `（每回合上限 ${config.skipLimit} 次）` : "";
  const roundList = ROUND_OPTIONS.join(" / ");
  return `
    <section class="screen banks-screen${qr ? " has-local-qr" : ""}" aria-label="選擇題庫、難度與回合時間">
      <header class="setup-top">
        <button type="button" class="orb-btn orb-back" data-action="banks-back" aria-label="返回主頁" title="返回主頁（Back）"></button>
        <div class="title-pill"><span class="title-spark" aria-hidden="true">✦</span>題庫與難度<span class="title-spark" aria-hidden="true">✦</span></div>
        <div class="setup-top-right"><span class="source-badge ${badge.className}">${escHtml(badge.text)}</span></div>
      </header>
      <main class="banks-layout">
        <div class="setup-console">
          <div class="bank-grid" role="group" aria-label="題庫分類">${cards}</div>
          <div class="console-foot" id="tv-bank-foot">目前篩選：${DIFFICULTY_LABELS[difficulty]} · ${banks.length} 類 · 共 ${total} 題</div>
        </div>
        <aside class="option-panel" aria-label="難度與回合時間設定">
          <div class="option-group">
            <div class="option-label">難度</div>
            <button type="button" class="option-toggle" data-focus-id="${BANK_DIFFICULTY_FOCUS_ID}" data-action="cycle-difficulty" aria-label="難度：${DIFFICULTY_LABELS[difficulty]}，左右鍵切換">
              <span class="option-arrow" aria-hidden="true">‹</span>
              <span class="option-value" id="tv-difficulty-value">${DIFFICULTY_LABELS[difficulty]}</span>
              <span class="option-arrow" aria-hidden="true">›</span>
            </button>
            ${difficultyPipsHtml(difficulty)}
            <div class="option-hint">← → 切換 全部 / 簡單 / 中等 / 困難</div>
          </div>
          <div class="option-group">
            <div class="option-label">每回合時間</div>
            <button type="button" class="option-time" data-focus-id="${BANK_TIME_FOCUS_ID}" data-action="toggle-time" aria-label="回合時間 ${roundSeconds} 秒，左右切換 ${roundList} 秒">
              <span class="option-value" id="tv-time-value">${roundSeconds}</span><span class="option-unit">秒</span>
            </button>
            ${timePipsHtml(roundSeconds)}
            <div class="option-hint">← → 切換 ${roundList} 秒</div>
          </div>
          <ul class="bank-rules">
            <li>${config.teamCount} 隊對戰：${teamNames}</li>
            <li>每隊 ${config.rounds} 回合 · 共 ${totalTurns} 回合</li>
            <li>正確 +1 · 犯規 −${config.foulPenalty} · 跳過 0${skipSuffix}</li>
            <li>同題庫 12 小時內不重複出題</li>
          </ul>
        </aside>
      </main>
      ${qr}
      ${hintBar([
        "<kbd>↑</kbd><kbd>↓</kbd><kbd>←</kbd><kbd>→</kbd> 移動",
        "<kbd>OK</kbd> 開始",
        "<kbd>←</kbd><kbd>→</kbd> 切換難度／時間",
        "<kbd>Back</kbd> 返回",
      ])}
    </section>`;
}

function renderBanksHtml(
  banks: TvBank[] | null,
  banksLoading: boolean,
  roundSeconds: TvRoundSeconds,
  difficulty: TvDifficulty,
  view: BanksView,
): string {
  if (banksLoading || !banks) return renderBanksLoadingHtml(view.localQrUrl);
  return renderBanksContentHtml(banks, roundSeconds, difficulty, view);
}

/* ---------- 純模板：遊戲中 ---------- */

function timerRingHtml(): string {
  return `<div class="ring" id="tv-timer" role="timer" aria-label="剩餘時間">
    <svg viewBox="0 0 44 44" aria-hidden="true"><circle class="ring-track" cx="22" cy="22" r="16"/><circle class="ring-prog" id="tv-ring-prog" cx="22" cy="22" r="16"/></svg>
    <span class="ring-icon" aria-hidden="true">${icon("pause")}</span>
    <b class="clock" id="tv-timer-value">60</b>
  </div>`;
}

function judgeKeyHtml(kind: "foul" | "skip" | "ok", action: string): string {
  const spec: Record<"foul" | "skip" | "ok", { label: string; iconName: IconName }> = {
    foul: { label: "犯規", iconName: "foul" },
    skip: { label: "跳過", iconName: "skip" },
    ok: { label: "正確", iconName: "check" },
  };
  const { label, iconName } = spec[kind];
  return `<button type="button" class="key key-${kind}" data-action="${action}" aria-label="${label}">${icon(iconName)}<span class="key-label">${label}</span></button>`;
}

function readyOverlayHtml(g: TvGame): string {
  const team = g.currentTeam;
  const tc = tvTeamConfig(team.id);
  const tiles = g.teams.map((entry) => {
    const entryTc = tvTeamConfig(entry.id);
    return `<div class="ready-score-tile team-${entry.id.toLowerCase()}${entry.id === team.id ? " cur" : ""}" style="--tc:${entryTc.color}">
      <img src="${tvTeamIcon(entry.id)}" alt="" decoding="async">
      <span class="ready-score-name">${escHtml(entry.name)}</span>
      <b>${entry.score}</b>
    </div>`;
  }).join("");
  return `<div class="game-overlay overlay-ready" role="dialog" aria-modal="true" aria-label="準備開始">
    <div class="overlay-card ready-card team-${team.id.toLowerCase()}" style="--tc:${tc.color}">
      <div class="ready-round">第 ${g.turnIndex + 1} / ${g.totalTurns} 回合</div>
      <img class="overlay-avatar ready-avatar" src="${tvTeamSprite(team.id)}" alt="" decoding="async">
      <div class="ready-team">${escHtml(team.name)}</div>
      <div class="ready-count-row"><b class="ready-count" id="tv-ready-count">${g.readySeconds}</b><span class="ready-note">秒後自動開始 · 按 OK 立即開始</span></div>
      <div class="ready-scores">${tiles}</div>
      <button type="button" class="overlay-gold-btn" data-action="ready-start">立即開始</button>
    </div>
  </div>`;
}

function pausedOverlayHtml(g: TvGame): string {
  const team = g.currentTeam;
  return `<div class="game-overlay overlay-paused" role="dialog" aria-modal="true" aria-label="已暫停">
    <div class="overlay-card pause-card team-${team.id.toLowerCase()}">
      <div class="overlay-kicker">已暫停</div>
      <img class="overlay-avatar" src="${tvTeamSprite(team.id)}" alt="" decoding="async">
      <h2 class="overlay-title">${escHtml(team.name)} · 第 ${g.turnIndex + 1} / ${g.totalTurns} 回合</h2>
      <p class="overlay-note">計時已暫停，按 Back 可以繼續。</p>
      <div class="overlay-actions vertical">
        <button type="button" class="tv-btn primary btn-gold" data-focus-id="tv-pause-resume" data-action="pause-resume">繼續遊戲</button>
        <button type="button" class="tv-btn btn-glass" data-focus-id="tv-pause-quit" data-action="pause-quit">結束本局</button>
      </div>
    </div>
  </div>`;
}

function turnEndOverlayHtml(g: TvGame): string {
  const team = g.currentTeam;
  return `<div class="game-overlay overlay-turn-end" role="dialog" aria-modal="true" aria-label="回合結束">
    <div class="overlay-card turnend-card team-${team.id.toLowerCase()}">
      <div class="overlay-kicker">回合結束</div>
      <div class="overlay-title-row">
        <img class="overlay-avatar overlay-avatar-sm" src="${tvTeamSprite(team.id)}" alt="" decoding="async">
        <h2 class="overlay-title">${escHtml(team.name)} 本回合</h2>
      </div>
      <div class="turn-stats">
        <div class="turn-stat stat-correct"><span>正確</span><b>+${g.turnStats.correct}</b></div>
        <div class="turn-stat stat-skip"><span>跳過</span><b>${g.turnStats.skip}</b></div>
        <div class="turn-stat stat-foul"><span>犯規</span><b>${g.turnStats.foul}</b></div>
      </div>
      <div class="turn-standings">
        <span class="standings-item team-a"><img class="standings-avatar" src="${tvTeamIcon("A")}" alt="" decoding="async">${escHtml(tvTeamConfig("A").name)} <b>${g.teams[0].score}</b> 分</span>
        <span class="standings-item team-b"><img class="standings-avatar" src="${tvTeamIcon("B")}" alt="" decoding="async">${escHtml(tvTeamConfig("B").name)} <b>${g.teams[1].score}</b> 分</span>
      </div>
      <button type="button" class="tv-btn primary btn-gold overlay-main-btn" data-focus-id="tv-turn-next" data-action="turn-next">${g.isLastTurn ? "查看頒獎台" : "下一隊準備"}</button>
    </div>
  </div>`;
}

function gameOverlayHtml(g: TvGame): string {
  if (g.phase === "ready") return readyOverlayHtml(g);
  if (g.phase === "paused") return pausedOverlayHtml(g);
  if (g.phase === "turnEnd") return turnEndOverlayHtml(g);
  return "";
}

function renderGameHtml(g: TvGame): string {
  const team = g.currentTeam;
  const teamKey = team.id.toLowerCase();
  const word = g.currentQuestion.text;
  return `
    <section class="screen game-screen team-${teamKey}" data-team="${team.id}" data-phase="${g.phase}" data-ring-state="blue" aria-label="遊戲進行中">
      <header class="game-top">
        <div class="top-left">
          <button type="button" class="orb-btn orb-back game-pause-btn" data-action="pause-game" aria-label="暫停" title="暫停（Back）"></button>
        </div>
        <div class="top-center">
          <img class="play-logo" src="${ART.logoMarquee}" alt="" decoding="async">
          <div class="turn-chip team-${teamKey}" data-team="${team.id}">
            <img class="turn-mark" src="${tvTeamSprite(team.id)}" alt="" decoding="async">
            <span class="turn-name">${escHtml(team.name)}</span>
          </div>
          <span class="turn-progress">第 <b id="tv-question-serial">${g.questionSerial}</b> 題</span>
        </div>
        <div class="top-right">${timerRingHtml()}</div>
      </header>
      <main class="game-stage">
        <div class="question-card${g.phase === "playing" ? " flip-in" : ""}" id="tv-question-card">
          <i class="stage-star stage-star-tl" aria-hidden="true"></i>
          <i class="stage-star stage-star-tr" aria-hidden="true"></i>
          <i class="stage-star stage-star-bl" aria-hidden="true"></i>
          <i class="stage-star stage-star-br" aria-hidden="true"></i>
          <div class="question-word ${questionSizeClass(word)}" id="tv-question-word">${escHtml(word)}</div>
          <div class="stage-mascot">
            <img class="game-mascot" id="tv-game-mascot" src="${tvTeamSprite(team.id)}" alt="" decoding="async">
          </div>
        </div>
      </main>
      <div class="hud">
        <div class="flash-hud" role="group" aria-label="判定鍵">
          ${judgeKeyHtml("foul", "judge-foul")}
          ${judgeKeyHtml("skip", "judge-skip")}
          ${judgeKeyHtml("ok", "judge-ok")}
        </div>
        <div class="hud-hints">
          <span><kbd>OK</kbd> 正確</span>
          <span><kbd>→</kbd> 跳過</span>
          <span><kbd>←</kbd> 犯規</span>
          <span><kbd>Back</kbd> 暫停</span>
        </div>
      </div>
      <div class="score-track" hidden aria-hidden="true">
        <b id="tv-score-a">${g.teams[0].score}</b>
        <b id="tv-score-b">${g.teams[1].score}</b>
      </div>
      <div class="flash-layer" id="tv-flash" aria-hidden="true"></div>
      ${gameOverlayHtml(g)}
    </section>`;
}

/* ---------- 純模板：頒獎台 ---------- */

function placeLabel(rank: number, tie: boolean): string {
  if (rank === 1) return tie ? "並列冠軍" : "冠軍";
  return rank === 2 ? "亞軍" : `第 ${rank} 名`;
}

function podiumPlaceHtml(entry: PodiumEntry, index: number, slot: number, tie: boolean): string {
  const pose: TvSpritePose = entry.rank === 1 ? "correct" : "idle";
  const rankClass = Math.min(entry.rank, 3);
  return `
    <div class="podium-place rank-${rankClass} slot-${slot} team-${entry.id.toLowerCase()}" data-rank="${entry.rank}" data-slot="${slot}" style="grid-column:${slot};animation-delay:${100 + index * 150}ms">
      <img class="podium-mascot" src="${tvTeamSprite(entry.id, pose)}" alt="" decoding="async">
      <div class="podium-base">
        <span class="podium-score">${entry.score}<small>分</small></span>
        <span class="podium-block">${placeLabel(entry.rank, tie)}</span>
      </div>
      <div class="podium-team team-${entry.id.toLowerCase()}">${escHtml(entry.name)}</div>
      <div class="podium-sub">正確 ${entry.correct} · 犯規 ${entry.foul} · 跳過 ${entry.skip}</div>
    </div>`;
}

function renderResultHtml(g: TvGame): string {
  const entries = buildPodium(g.teams);
  const tie = entries.length >= 2 && entries[0]!.rank === entries[1]!.rank;
  const champion = tie && entries[1]
    ? `${entries[0]!.name} 與 ${entries[1]!.name} 並列冠軍！`
    : `${entries[0]!.name} 勝出！`;
  const slots = podiumSlots(entries);
  const places = entries.map((entry, index) => podiumPlaceHtml(entry, index, slots[index] ?? 1, tie)).join("");
  const totalScore = g.teams.reduce((sum, team) => sum + team.score, 0);
  const totalCorrect = g.teams.reduce((sum, team) => sum + team.correct, 0);
  return `
    <section class="screen result-screen" aria-label="結算頒獎台">
      <img class="res-logo" src="${ART.logoMarquee}" alt="百獸台" decoding="async">
      <header class="res-head">
        <div class="eyebrow result-eyebrow">${escHtml(g.bank.name)} · 每回合 ${g.roundSeconds} 秒</div>
        <img class="res-crown" src="${ART.trophyCrown}" alt="冠軍誕生" width="1024" height="585" decoding="async">
        <h1 class="sr-only">最終頒獎台</h1>
        <p class="result-champion">${escHtml(champion)}</p>
        <p class="result-sub" id="rSub">全場答對 ${totalCorrect} 題 · 總分 ${totalScore}</p>
      </header>
      <main class="podium-wrap">
        <div class="podium" data-count="${entries.length >= 3 ? 3 : Math.max(2, slots.length)}">${places}</div>
      </main>
      <div class="result-actions">
        <button type="button" class="tv-btn primary btn-gold btn-big" data-focus-id="tv-result-again" data-action="result-again">再玩一局</button>
        <button type="button" class="tv-btn btn-glass btn-big" data-focus-id="tv-result-home" data-action="result-home">返回主頁</button>
      </div>
    </section>`;
}

/* ================= 狀態控制器（每個方法只負責一件事） ================= */

class TvAppController {
  private screen: TvScreen = "home";
  private banks: TvBank[] | null = null;
  private banksLoading = false;
  private selectedBankId = "";
  private difficulty: TvDifficulty = "all";
  private roundSeconds: TvRoundSeconds = DEFAULT_ROUND_SECONDS;
  private game: TvGame | null = null;
  private focusId: string | null = HOME_FOCUS_LAYOUT.defaultFocus;
  private gameLoop: number | null = null;
  private lastTickAt = 0;
  private soundOn: boolean;
  private confetti: ConfettiController | null = null;
  private confettiTimer: number | null = null;
  private localConfig: TvLocalConfig = cloneTvLocalConfig();
  /** 遊戲進行期間收到嘅非音效設定：留住等離開遊戲畫面先套用。 */
  private pendingConfig: Record<string, unknown> | null = null;

  constructor(
    private readonly doc: Document,
    private readonly win: Window,
    private readonly root: HTMLElement,
    private readonly stage: HTMLElement,
  ) {
    this.localConfig = loadLocalConfigFromBridge(win, readSoundPreference(win));
    this.soundOn = this.localConfig.soundOn;
    this.difficulty = this.localConfig.difficulty;
    this.roundSeconds = this.localConfig.turnSeconds;
    this.selectedBankId = this.localConfig.bankId;
    this.persistSoundPreference();
  }

  start(): void {
    this.installConfigBridge();
    this.win.addEventListener("resize", () => this.syncScale());
    this.win.addEventListener("orientationchange", () => this.syncScale());
    this.syncScale();
    this.stage.addEventListener("click", (event) => this.onStageClick(event));
    this.stage.addEventListener("focusin", (event) => this.onStageFocusIn(event));
    this.doc.addEventListener("keydown", (event) => this.handleKeyDown(event), true);
    this.renderScreen();
  }

  /* ---------- 純本地設定 Bridge（window.BeastTvLocal） ---------- */

  private installConfigBridge(): void {
    try {
      (this.win as TvLocalWindow).__onBeastTvConfigUpdate = (config) => this.onConfigUpdate(config);
    } catch {
      /* 非可寫 Window 替身：略過 */
    }
  }

  private saveLocalConfig(): void {
    saveBridgeConfigJson(this.win, this.localConfig);
  }

  private persistSoundPreference(): void {
    try {
      this.win.localStorage.setItem(SOUND_KEY, this.soundOn ? "1" : "0");
    } catch {
      /* ignore */
    }
  }

  private refreshSoundButton(): void {
    const button = this.stage.querySelector<HTMLElement>('[data-focus-id="tv-home-sound"]');
    if (!button) return;
    const label = soundLabel(this.soundOn);
    button.innerHTML = icon(this.soundOn ? "volume" : "mute");
    button.setAttribute("aria-pressed", String(this.soundOn));
    button.setAttribute("aria-label", label);
    button.setAttribute("title", label);
  }

  private setSoundOn(next: boolean, options: { persistConfig?: boolean; playTap?: boolean } = {}): void {
    const changed = next !== this.soundOn;
    this.soundOn = next;
    this.localConfig = { ...this.localConfig, soundOn: next };
    this.persistSoundPreference();
    this.refreshSoundButton();
    if (changed && options.playTap && next) this.playSfx("tap");
    if (changed && options.persistConfig) this.saveLocalConfig();
  }

  private toggleSound(): void {
    this.setSoundOn(!this.soundOn, { persistConfig: true, playTap: true });
  }

  /**
   * 手機送嚟嘅即時更新：soundOn 任何畫面都即時套用並重繪音效掣；
   * 其餘設定喺 home／banks／result 即時套用，遊戲進行中只存 pending，
   * 等回到非遊戲畫面（finishToResult／goHome／enterBanks／restartFromResult）先套用。
   */
  private onConfigUpdate(patch: unknown): void {
    const record = asRecord(patch);
    if (!record) return;
    const rest: Record<string, unknown> = { ...record };
    if (typeof rest.soundOn === "boolean") {
      const soundOn = rest.soundOn;
      delete rest.soundOn;
      this.setSoundOn(soundOn, { playTap: false, persistConfig: false });
    }
    if (Object.keys(rest).length === 0) return;
    if (this.screen === "game") {
      this.pendingConfig = { ...(this.pendingConfig ?? {}), ...rest };
      return;
    }
    this.applyConfigPatch(rest, true);
  }

  private applyConfigPatch(patch: unknown, rerender: boolean): void {
    const source = asRecord(patch);
    if (!source) return;
    const next = normalizeTvLocalConfig(source, this.localConfig);
    this.localConfig = next;
    if (next.soundOn !== this.soundOn) {
      this.setSoundOn(next.soundOn, { playTap: false, persistConfig: false });
    }
    this.difficulty = next.difficulty;
    this.roundSeconds = next.turnSeconds;
    if (typeof source.bankId === "string") this.selectedBankId = next.bankId;
    if (rerender && (this.screen === "home" || this.screen === "banks")) {
      if (this.screen === "banks" && !this.banksLoading && this.banks && typeof source.bankId === "string") {
        if (this.banks.some((bank) => bank.id === this.selectedBankId)) {
          this.focusId = this.bankFocusForSelection(this.banks);
        }
      }
      this.renderScreen();
    }
  }

  /** 離開遊戲畫面時，一次過套用遊戲期間暫存嘅設定（由呼叫者負責之後重繪）。 */
  private flushPendingConfig(): void {
    if (!this.pendingConfig) return;
    const pending = this.pendingConfig;
    this.pendingConfig = null;
    this.applyConfigPatch(pending, false);
  }

  private localControlUrl(): string {
    return readBridgeControlUrl(this.win);
  }

  /* ---------- 縮放／音效 ---------- */

  private syncScale(): void {
    applyStageScale(this.root, this.win.innerWidth, this.win.innerHeight);
  }

  private playSfx(name: SfxName): void {
    if (!this.soundOn) return;
    try {
      const audio = new Audio(SFX_FILES[name]);
      audio.volume = name === "champion" ? 0.5 : 0.65;
      const promise = audio.play();
      if (promise && typeof promise.catch === "function") promise.catch(() => {});
    } catch {
      /* 沒有音效裝置或瀏覽器阻擋自動播放：靜默忽略 */
    }
  }

  /* ---------- 焦點 ---------- */

  private focusLayoutNow(): FocusLayout | null {
    if (this.screen === "home") return HOME_FOCUS_LAYOUT;
    if (this.screen === "banks") {
      if (this.banksLoading || !this.banks) return null;
      return buildBankFocusLayout(
        this.banks.map((_, index) => bankFocusId(index)),
        BANK_TIME_FOCUS_ID,
        BANK_DIFFICULTY_FOCUS_ID,
      );
    }
    if (this.screen === "game") return this.gameFocusLayout();
    return RESULT_FOCUS_LAYOUT;
  }

  private gameFocusLayout(): FocusLayout | null {
    if (!this.game) return null;
    if (this.game.phase === "paused") return PAUSE_FOCUS_LAYOUT;
    if (this.game.phase === "turnEnd") return TURN_END_FOCUS_LAYOUT;
    return null;
  }

  private focusElement(id: string): void {
    const el = this.stage.querySelector<HTMLElement>(`[data-focus-id="${id}"]`);
    if (!el) return;
    try {
      el.focus({ preventScroll: true });
    } catch {
      try {
        el.focus();
      } catch {
        /* ignore */
      }
    }
    this.focusId = id;
  }

  private blurActive(): void {
    const active = this.doc.activeElement as HTMLElement | null;
    if (active && typeof active.blur === "function") active.blur();
  }

  private focusCurrentLayout(): void {
    const layout = this.focusLayoutNow();
    if (!layout) {
      this.blurActive();
      return;
    }
    const target = this.focusId && layoutContainsId(layout, this.focusId)
      ? this.focusId
      : layout.defaultFocus;
    this.focusId = target;
    this.focusElement(target);
  }

  private currentFocusId(layout: FocusLayout): string {
    const active = this.doc.activeElement as HTMLElement | null;
    const activeId = active && typeof active.getAttribute === "function"
      ? active.getAttribute("data-focus-id")
      : null;
    if (activeId && layoutContainsId(layout, activeId)) return activeId;
    if (this.focusId && layoutContainsId(layout, this.focusId)) return this.focusId;
    return layout.defaultFocus;
  }

  private activateFocusId(id: string): void {
    const el = this.stage.querySelector<HTMLElement>(`[data-focus-id="${id}"]`);
    if (el && typeof (el as HTMLButtonElement).click === "function") {
      (el as HTMLButtonElement).click();
    }
  }

  private moveFocus(layout: FocusLayout, currentId: string, direction: TvDirection): void {
    const next = nextFocusId(layout, currentId, direction);
    this.focusId = next;
    this.focusElement(next);
  }

  /* ---------- 渲染 ---------- */

  private currentScreenHtml(): string {
    const localQrUrl = this.screen === "home" || this.screen === "banks" ? this.localControlUrl() : "";
    if (this.screen === "home") return renderHomeHtml(this.soundOn, this.localConfig, localQrUrl);
    if (this.screen === "banks") {
      return renderBanksHtml(this.banks, this.banksLoading, this.roundSeconds, this.difficulty, {
        config: this.localConfig,
        selectedBankId: this.selectedBankId,
        localQrUrl,
      });
    }
    if (this.screen === "game" && this.game) return renderGameHtml(this.game);
    if (this.game) return renderResultHtml(this.game);
    return "";
  }

  private renderScreen(): void {
    this.stage.dataset.screen = this.screen;
    this.stage.dataset.phase = this.screen === "game" && this.game ? this.game.phase : "";
    if (this.screen !== "result") this.stopResultEffects();
    this.stage.innerHTML = this.currentScreenHtml();
    this.focusCurrentLayout();
    if (this.screen === "game" && this.game) this.updateTimerDisplay();
    if (this.screen === "result") this.startResultEffects();
  }

  /* ---------- 頒獎台彩帶 ---------- */

  private startResultEffects(): void {
    this.stopResultEffects();
    const screen = this.stage.querySelector<HTMLElement>(".result-screen");
    if (!screen) return;
    this.confetti = launchConfetti(screen, { reducedMotion: false, count: 170 });
    if (typeof this.win.setTimeout === "function") {
      this.confettiTimer = this.win.setTimeout(() => {
        this.confettiTimer = null;
        if (this.screen !== "result") return;
        const latest = this.stage.querySelector<HTMLElement>(".result-screen");
        if (latest) this.confetti = launchConfetti(latest, { reducedMotion: false, count: 130 });
      }, 900);
    }
  }

  private stopResultEffects(): void {
    if (this.confettiTimer !== null && typeof this.win.clearTimeout === "function") {
      this.win.clearTimeout(this.confettiTimer);
    }
    this.confettiTimer = null;
    if (this.confetti) {
      this.confetti.stop();
      this.confetti = null;
    }
  }

  /* ---------- 遊戲計時迴圈 ---------- */

  private stopGameLoop(): void {
    if (this.gameLoop !== null) {
      this.win.clearInterval(this.gameLoop);
      this.gameLoop = null;
    }
  }

  private startGameLoop(): void {
    this.stopGameLoop();
    this.lastTickAt = Date.now();
    this.gameLoop = this.win.setInterval(() => this.onGameLoopTick(), 100);
  }

  private onGameLoopTick(): void {
    const game = this.game;
    if (!game || this.screen !== "game") return;
    const now = Date.now();
    const delta = Math.max(0, now - this.lastTickAt);
    this.lastTickAt = now;
    const before = game.phase;
    if (before !== "ready" && before !== "playing") return;
    const changed = game.tick(delta);
    if (before === "ready") this.afterReadyTick(changed);
    else this.afterPlayingTick(changed);
  }

  private afterReadyTick(changed: boolean): void {
    if (!changed) {
      this.updateReadyCount();
      return;
    }
    this.focusId = null;
    this.renderScreen();
    this.playSfx("whoosh");
  }

  private afterPlayingTick(changed: boolean): void {
    if (!changed) {
      this.updateTimerDisplay();
      return;
    }
    this.focusId = TURN_END_FOCUS_LAYOUT.defaultFocus;
    this.renderScreen();
    this.playSfx("whistle");
  }

  private updateReadyCount(): void {
    if (!this.game) return;
    const el = this.doc.getElementById("tv-ready-count");
    if (!el) return;
    const text = String(this.game.readySeconds);
    if (el.textContent !== text) el.textContent = text;
  }

  /** 用 src/shared/ui/ring.ts 更新大型三態倒數環（藍 → 橘 <=15s → 紅 <=5s）。 */
  private updateTimerDisplay(): void {
    const game = this.game;
    if (!game) return;
    const ring = this.doc.getElementById("tv-timer");
    if (!ring) return;
    const progress = this.doc.getElementById("tv-ring-prog");
    const clock = this.doc.getElementById("tv-timer-value");
    const remaining = game.phase === "ready" ? game.roundSeconds : game.remainingMs / 1000;
    renderRing(ring, {
      remaining,
      total: game.roundSeconds,
      paused: game.phase === "paused",
      progressEl: progress,
      clockEl: clock,
      pausedMarkup: icon("play"),
    });
    const screen = this.stage.querySelector<HTMLElement>(".game-screen");
    if (screen) screen.dataset.ringState = ring.getAttribute("data-ring-state") ?? "blue";
  }

  /* ---------- 分數／題目／閃光更新 ---------- */

  private updateScores(): void {
    if (!this.game) return;
    for (const team of this.game.teams) {
      const el = this.doc.getElementById(`tv-score-${team.id.toLowerCase()}`);
      if (el) el.textContent = String(team.score);
    }
  }

  private triggerFlash(action: JudgeAction): void {
    const flash = this.doc.getElementById("tv-flash");
    if (!flash) return;
    flash.className = "flash-layer";
    void (flash as HTMLElement).offsetWidth;
    const kind = action === "ok" ? "correct" : action === "foul" ? "foul" : "skip";
    flash.classList.add("flash-on", `flash-${kind}`);
  }

  private updateAfterJudge(action: JudgeAction): void {
    if (!this.game) return;
    const word = this.doc.getElementById("tv-question-word");
    if (word) {
      word.textContent = this.game.currentQuestion.text;
      word.className = `question-word ${questionSizeClass(this.game.currentQuestion.text)}`;
    }
    const serial = this.doc.getElementById("tv-question-serial");
    if (serial) serial.textContent = String(this.game.questionSerial);
    const card = this.doc.getElementById("tv-question-card");
    if (card) {
      card.classList.remove("flip-in");
      void (card as HTMLElement).offsetWidth;
      card.classList.add("flip-in");
    }
    this.updateScores();
    this.updateMascotReaction(action);
    this.triggerFlash(action);
  }

  /** 答對／跳過／犯規：換對應動物表情圖、重播彈跳動畫並加上卡片回饋 class。 */
  private updateMascotReaction(action: JudgeAction): void {
    if (!this.game) return;
    const mascot = this.doc.getElementById("tv-game-mascot");
    const card = this.doc.getElementById("tv-question-card");
    const pose: TvSpritePose = action === "ok" ? "correct" : action === "foul" ? "foul" : "skip";
    if (mascot) {
      mascot.setAttribute("src", tvTeamSprite(this.game.currentTeam.id, pose));
      mascot.classList.remove("react-correct", "react-skip", "react-foul");
      void (mascot as HTMLElement).offsetWidth;
      mascot.classList.add(`react-${pose}`);
    }
    if (card) {
      card.classList.remove("fx-right", "fx-left", "fx-down");
      void (card as HTMLElement).offsetWidth;
      card.classList.add(action === "ok" ? "fx-right" : action === "foul" ? "fx-left" : "fx-down");
    }
  }

  /* ---------- 流程操作 ---------- */

  private bankFocusForSelection(list: readonly TvBank[]): string {
    const index = Math.max(0, list.findIndex((bank) => bank.id === this.selectedBankId));
    return bankFocusId(index);
  }

  private goHome(): void {
    this.stopGameLoop();
    this.stopResultEffects();
    this.screen = "home";
    this.flushPendingConfig();
    this.game = null;
    this.focusId = HOME_FOCUS_LAYOUT.defaultFocus;
    this.renderScreen();
    this.playSfx("tap");
  }

  private enterBanks(): void {
    this.stopGameLoop();
    this.screen = "banks";
    this.flushPendingConfig();
    this.game = null;
    this.focusId = null;
    if (this.banks && this.banks.length) {
      this.focusId = this.bankFocusForSelection(this.banks);
      this.renderScreen();
      return;
    }
    void this.loadBanksAndRender();
  }

  private async loadBanksAndRender(): Promise<void> {
    this.banksLoading = true;
    this.renderScreen();
    try {
      const loaded = await loadTvBanks();
      this.banks = (loaded.length ? loaded : builtinBanks()).slice(0, MAX_TV_BANKS);
    } catch {
      this.banks = builtinBanks().slice(0, MAX_TV_BANKS);
    }
    this.banksLoading = false;
    if (this.screen !== "banks") return;
    this.focusId = this.bankFocusForSelection(this.banks ?? []);
    this.renderScreen();
  }

  private finishToResult(): void {
    if (!this.game) return;
    this.stopGameLoop();
    this.screen = "result";
    this.flushPendingConfig();
    this.focusId = RESULT_FOCUS_LAYOUT.defaultFocus;
    this.renderScreen();
    this.playSfx("champion");
  }

  private startGame(bank: TvBank): void {
    this.game = new TvGame(bank, this.roundSeconds, Math.random, {
      rounds: this.localConfig.rounds,
      teamCount: this.localConfig.teamCount,
      teamNames: this.localConfig.teamNames,
      skipLimit: this.localConfig.skipLimit,
      foulPenalty: this.localConfig.foulPenalty,
    });
    this.screen = "game";
    this.focusId = null;
    this.startGameLoop();
    this.renderScreen();
    this.playSfx("whoosh");
  }

  private selectBank(index: number): void {
    const bank = this.banks?.[index];
    if (!bank) return;
    const filtered = filterBankByDifficulty(bank, this.difficulty);
    if (!filtered.questions.length) {
      this.playSfx("foul");
      return;
    }
    this.selectedBankId = bank.id;
    if (this.localConfig.bankId !== bank.id) {
      this.localConfig = { ...this.localConfig, bankId: bank.id };
    }
    this.saveLocalConfig();
    this.startGame({
      ...filtered,
      deckKey: tvDeckKey(bank.id),
    });
  }

  /* ---------- 題庫畫面：難度／時間選項 ---------- */

  private refreshBankOptions(): void {
    const banks = this.banks ?? [];
    const label = DIFFICULTY_LABELS[this.difficulty];
    const diffValue = this.doc.getElementById("tv-difficulty-value");
    if (diffValue) diffValue.textContent = label;
    const diffButton = this.stage.querySelector<HTMLElement>(`[data-focus-id="${BANK_DIFFICULTY_FOCUS_ID}"]`);
    if (diffButton) diffButton.setAttribute("aria-label", `難度：${label}，左右鍵切換`);
    this.stage.querySelectorAll("[data-difficulty]").forEach((pip) => {
      const el = pip as HTMLElement;
      el.classList.toggle("is-on", el.getAttribute("data-difficulty") === this.difficulty);
    });
    let total = 0;
    for (let index = 0; index < banks.length; index += 1) {
      const bank = banks[index]!;
      const count = difficultyCount(bank, this.difficulty);
      total += count;
      const card = this.stage.querySelector<HTMLElement>(`[data-bank-index="${index}"]`);
      if (!card) continue;
      const countEl = card.querySelector<HTMLElement>(".bank-card-count");
      if (countEl) countEl.textContent = `${count} 題`;
      card.classList.toggle("is-empty", count === 0);
      card.setAttribute("aria-label", `${bank.name}，${count} 題`);
    }
    const foot = this.doc.getElementById("tv-bank-foot");
    if (foot) foot.textContent = `目前篩選：${label} · ${banks.length} 類 · 共 ${total} 題`;
    this.syncRoundOption();
  }

  private syncRoundOption(): void {
    const value = this.doc.getElementById("tv-time-value");
    if (value) value.textContent = String(this.roundSeconds);
    const button = this.stage.querySelector<HTMLElement>(`[data-focus-id="${BANK_TIME_FOCUS_ID}"]`);
    if (button) {
      button.setAttribute("aria-label", `回合時間 ${this.roundSeconds} 秒，左右切換 ${ROUND_OPTIONS.join(" / ")} 秒`);
    }
    this.stage.querySelectorAll("[data-time]").forEach((pip) => {
      const el = pip as HTMLElement;
      el.classList.toggle("is-on", el.getAttribute("data-time") === String(this.roundSeconds));
    });
  }

  private setDifficulty(next: TvDifficulty): void {
    const normalized = normalizeDifficulty(next);
    if (normalized === this.difficulty) return;
    this.difficulty = normalized;
    this.localConfig = { ...this.localConfig, difficulty: normalized };
    this.refreshBankOptions();
    this.saveLocalConfig();
    this.playSfx("tick");
  }

  private setRoundSeconds(next: TvRoundSeconds): void {
    if (next === this.roundSeconds) return;
    this.roundSeconds = next;
    this.localConfig = { ...this.localConfig, turnSeconds: next };
    this.syncRoundOption();
    this.saveLocalConfig();
    this.playSfx("tick");
  }

  private judge(action: JudgeAction): void {
    if (!this.game || this.game.phase !== "playing") return;
    if (!this.game.judge(action)) return;
    this.updateAfterJudge(action);
    if (action === "ok") this.playSfx("dingdong");
    else if (action === "foul") this.playSfx("foul");
    else this.playSfx("tick");
  }

  private pauseGame(): void {
    if (!this.game) return;
    if (!this.game.pause()) return;
    this.focusId = PAUSE_FOCUS_LAYOUT.defaultFocus;
    this.renderScreen();
    this.playSfx("tap");
  }

  private resumeFromPause(): void {
    if (!this.game) return;
    if (!this.game.resume()) return;
    this.focusId = null;
    this.renderScreen();
    this.playSfx("tap");
  }

  private startPlayingNow(): void {
    if (!this.game || !this.game.skipReady()) return;
    this.focusId = null;
    this.renderScreen();
    this.playSfx("whoosh");
  }

  private continueAfterTurnEnd(): void {
    if (!this.game) return;
    const result = this.game.advanceTurn();
    if (result === "finished") {
      this.finishToResult();
    } else if (result === "next") {
      this.focusId = null;
      this.renderScreen();
      this.playSfx("whoosh");
    }
  }

  private quitToResult(): void {
    if (!this.game) return;
    this.game.endGame();
    this.finishToResult();
  }

  private restartFromResult(): void {
    this.stopGameLoop();
    this.stopResultEffects();
    this.screen = "banks";
    this.flushPendingConfig();
    this.game = null;
    this.focusId = this.bankFocusForSelection(this.banks ?? []);
    this.renderScreen();
    this.playSfx("tap");
  }

  private pickBankFromTarget(target: HTMLElement): void {
    const index = Number(target.dataset.bankIndex);
    if (Number.isInteger(index) && index >= 0) this.selectBank(index);
  }

  private handleAction(action: string, target: HTMLElement): void {
    switch (action) {
      case "home-start":
        this.playSfx("tap");
        this.enterBanks();
        break;
      case "banks-back":
        this.goHome();
        break;
      case "toggle-sound":
        this.toggleSound();
        break;
      case "pick-bank":
        this.pickBankFromTarget(target);
        break;
      case "cycle-difficulty":
        this.setDifficulty(cycleDifficulty(this.difficulty, "right"));
        break;
      case "toggle-time":
        this.setRoundSeconds(toggleRoundSeconds(this.roundSeconds));
        break;
      case "pause-game":
        this.pauseGame();
        break;
      case "ready-start":
        this.startPlayingNow();
        break;
      case "judge-foul":
        this.judge("foul");
        break;
      case "judge-skip":
        this.judge("skip");
        break;
      case "judge-ok":
        this.judge("ok");
        break;
      case "turn-next":
        this.continueAfterTurnEnd();
        break;
      case "pause-resume":
        this.resumeFromPause();
        break;
      case "pause-quit":
        this.quitToResult();
        break;
      case "result-again":
        this.restartFromResult();
        break;
      case "result-home":
        this.goHome();
        break;
      default:
        break;
    }
  }

  /* ---------- 鍵盤處理 ---------- */

  private handleBack(event: KeyboardEvent): void {
    if (this.screen === "home") return; // 留給 Android TV 外殼處理，Back 可退出 App
    event.preventDefault();
    if (this.screen === "banks" || this.screen === "result") this.goHome();
  }

  private handleGameKey(
    event: KeyboardEvent,
    direction: TvDirection | null,
    confirm: boolean,
    back: boolean,
  ): void {
    const game = this.game;
    if (!game) return;
    if (back) {
      event.preventDefault();
      if (game.phase === "paused") this.resumeFromPause();
      else if (game.phase !== "finished") this.pauseGame();
      return;
    }
    if (game.phase === "paused" || game.phase === "turnEnd") {
      this.handleOverlayKey(event, direction, confirm);
      return;
    }
    if (game.phase === "ready") {
      this.handleReadyKey(event, direction, confirm);
      return;
    }
    if (game.phase === "playing") this.handlePlayingKey(event, direction, confirm);
  }

  private handleOverlayKey(
    event: KeyboardEvent,
    direction: TvDirection | null,
    confirm: boolean,
  ): void {
    const layout = this.focusLayoutNow();
    if (!layout) return;
    const current = this.currentFocusId(layout);
    if (confirm) {
      event.preventDefault();
      this.activateFocusId(current);
      return;
    }
    if (direction) {
      event.preventDefault();
      this.moveFocus(layout, current, direction);
    }
  }

  private handleReadyKey(
    event: KeyboardEvent,
    direction: TvDirection | null,
    confirm: boolean,
  ): void {
    if (confirm) {
      event.preventDefault();
      this.startPlayingNow();
      return;
    }
    if (direction) event.preventDefault();
  }

  private handlePlayingKey(
    event: KeyboardEvent,
    direction: TvDirection | null,
    confirm: boolean,
  ): void {
    if (confirm) {
      event.preventDefault();
      this.judge("ok");
      return;
    }
    if (direction === "right") {
      event.preventDefault();
      this.judge("skip");
      return;
    }
    if (direction === "left") {
      event.preventDefault();
      this.judge("foul");
      return;
    }
    if (direction) event.preventDefault();
  }

  private ignoreKeyEvent(event: KeyboardEvent): boolean {
    return event.defaultPrevented || event.isComposing
      || event.altKey || event.ctrlKey || event.metaKey;
  }

  private handleNavigationKey(
    event: KeyboardEvent,
    layout: FocusLayout,
    current: string,
    direction: TvDirection,
  ): void {
    event.preventDefault();
    if (this.screen === "banks" && (direction === "left" || direction === "right")) {
      if (current === BANK_DIFFICULTY_FOCUS_ID) {
        this.setDifficulty(cycleDifficulty(this.difficulty, direction));
        return;
      }
      if (current === BANK_TIME_FOCUS_ID) {
        this.setRoundSeconds(adjustRoundSeconds(direction, this.roundSeconds));
        return;
      }
    }
    this.moveFocus(layout, current, direction);
  }

  private handleKeyDown(event: KeyboardEvent): void {
    if (this.ignoreKeyEvent(event)) return;

    const direction = directionFromKey(event.key, event.keyCode);
    const confirm = isConfirmKey(event.key, event.keyCode);
    const back = isBackKey(event.key, event.keyCode);
    if (event.repeat && (confirm || back || this.screen === "game")) return;

    if (this.screen === "game" && this.game) {
      this.handleGameKey(event, direction, confirm, back);
      return;
    }
    if (back) {
      this.handleBack(event);
      return;
    }
    if (!direction && !confirm) return;

    const layout = this.focusLayoutNow();
    if (!layout) return;
    const current = this.currentFocusId(layout);

    if (confirm) {
      event.preventDefault();
      this.activateFocusId(current);
      return;
    }
    if (direction) this.handleNavigationKey(event, layout, current, direction);
  }

  private onStageClick(event: MouseEvent): void {
    const target = event.target as HTMLElement | null;
    const actionEl = target && typeof target.closest === "function"
      ? target.closest<HTMLElement>("[data-action]")
      : null;
    if (!actionEl) return;
    const action = actionEl.dataset.action;
    if (action) this.handleAction(action, actionEl);
  }

  private onStageFocusIn(event: FocusEvent): void {
    const target = event.target as HTMLElement | null;
    const id = target && target.dataset ? target.dataset.focusId : null;
    if (id) this.focusId = id;
  }
}

export function bootTvApp(doc: Document = document, win: Window = window): void {
  const root = doc.getElementById("tv-root");
  if (!root) return;
  root.innerHTML = '<div class="tv-stage" id="tv-stage"></div>';
  const stage = root.querySelector<HTMLElement>("#tv-stage");
  if (!stage) return;
  new TvAppController(doc, win, root, stage).start();
}

/* 只有真正的瀏覽器文件才自動啟動；Node 單元測試 import 本檔時不會執行 DOM 碼。 */
if (typeof document !== "undefined" && typeof window !== "undefined") {
  bootTvApp(document, window);
}
