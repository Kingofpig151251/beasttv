/**
 * 百獸台 · Android TV 10-foot 客廳版前端
 *
 * 獨立於網頁版 app.ts / src/，只服務 tv.html。
 * - 1920×1080 固定設計稿，等比置中縮放；所有操作介面保持一致的安全邊距。
 * - 四個畫面：首頁 → 選題庫／回合時間 → 遊戲 → 結算頒獎台。
 * - 宣告式焦點導航：每個畫面用明確的 focus id 列（FocusLayout.rows）同少量 overrides，
 *   完全唔用 getBoundingClientRect 幾何最近鄰。
 * - /api/tv/banks 失敗、格式唔啱或冇題目時，fallback 內建離線題庫 JSON。
 * - 所有動畫只用 transform / opacity / filter，唔受 prefers-reduced-motion 影響。
 */

/* ================= 設計稿與常數 ================= */

export const DESIGN_WIDTH = 1920;
export const DESIGN_HEIGHT = 1080;
export const SAFE_MARGIN_RATIO = 0.05;

export const TV_BANKS_ENDPOINT = "/api/tv/banks";
export const BANKS_TIMEOUT_MS = 2500;
export const MAX_TV_BANKS = 8;

export const ROUND_OPTIONS = [60, 90] as const;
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
export type TvTeamId = "A" | "B";
export type TvAnimalId = "bunny" | "bear";
export type TvSpritePose = "idle" | "correct" | "skip" | "foul";

/** 客廳版固定動物隊伍：沿用 art/team 的兔兔與棕熊素材，唔使打字改名。 */
export interface TvTeamConfig {
  id: TvTeamId;
  animal: TvAnimalId;
  name: string;
  color: string;
}

export const TV_TEAMS: readonly TvTeamConfig[] = [
  { id: "A", animal: "bunny", name: "兔兔隊", color: "#F472B6" },
  { id: "B", animal: "bear", name: "棕熊隊", color: "#E0A15A" },
];

const TEAM_CONFIG_BY_ID: Record<TvTeamId, TvTeamConfig> = {
  A: TV_TEAMS[0]!,
  B: TV_TEAMS[1]!,
};

export function tvTeamConfig(teamId: TvTeamId): TvTeamConfig {
  return TEAM_CONFIG_BY_ID[teamId];
}

/** 圓形大頭照（隊伍膠囊、分數板、選隊提示用）。 */
export function tvTeamIcon(teamId: TvTeamId): string {
  return `/art/team/${tvTeamConfig(teamId).animal}.webp`;
}

/** 動作精靈圖：idle / correct / skip / foul。 */
export function tvTeamSprite(teamId: TvTeamId, pose: TvSpritePose = "idle"): string {
  return `/art/team/${tvTeamConfig(teamId).animal}-${pose}.webp`;
}

export interface TvQuestion {
  id: string;
  text: string;
}

export interface TvBank {
  id: string;
  name: string;
  subtitle: string;
  questions: TvQuestion[];
  source: "api" | "offline";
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

/* ================= 內建離線題庫 JSON ================= */

/** 與 /api/tv/banks 相同形狀（id / name / words），供離線 fallback 使用。 */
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

function normalizeQuestions(raw: unknown, bankId: string): TvQuestion[] {
  let entries: unknown[] = [];
  if (Array.isArray(raw)) entries = raw;
  else if (typeof raw === "string") entries = raw.split(/\r?\n/);

  const seen = new Set<string>();
  const out: TvQuestion[] = [];
  for (const entry of entries) {
    const text = questionText(entry);
    if (!text || text.startsWith("#")) continue;
    const key = text.replace(/\s+/g, "").toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id: `${bankId}-q${out.length + 1}`, text: text.slice(0, 60) });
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
 * 接受以下形狀：
 * - 陣列：[{ id, name, words }] （/api/tv/banks 實際回傳）
 * - 包裝物件：{ banks | categories | items | data: [...] } 或 { ok:true, banks:[...] }
 * - 題目欄位可用 words / questions / text / entries；元素可為字串或 { text | t | word | ... }
 */
export function parseBanksResponse(payload: unknown): TvBank[] {
  const list = extractBankList(payload);
  const out: TvBank[] = [];
  const usedIds = new Set<string>();
  list.forEach((entry, index) => {
    const record = asRecord(entry);
    if (!record) return;
    const rawId = pickString(record, ["id", "slug", "key"]) || `bank-${index + 1}`;
    let id = normalizeBankId(rawId, index);
    if (usedIds.has(id)) {
      let suffix = 2;
      while (usedIds.has(`${id}-${suffix}`)) suffix += 1;
      id = `${id}-${suffix}`;
    }
    const name = (pickString(record, ["name", "title", "label"]) || id).slice(0, 40);
    const subtitle = pickString(record, ["subtitle", "description", "desc"]).slice(0, 80);
    const questions = normalizeQuestions(rawQuestions(record), id);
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
 * 先讀 /api/tv/banks；任何網絡錯誤、逾時、非 2xx、JSON 解析失敗、空清單或冇有效題目，
 * 一律 fallback 內建離線題庫。永不 reject。
 */
export async function loadTvBanks(
  fetchImpl?: typeof fetch,
  timeoutMs = BANKS_TIMEOUT_MS,
): Promise<TvBank[]> {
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
        const banks = parseBanksResponse(payload);
        if (banks.length) return banks;
      }
    } catch {
      /* 網絡／逾時／解析失敗 → 用離線題庫 */
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  }
  return offlineBanks();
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

/* ================= 宣告式焦點順序 ================= */

export interface FocusLayout {
  defaultFocus: string;
  /** 明確焦點列；同一列由左至右，上下列對齊同一欄（短列夾到最右）。 */
  rows: string[][];
  /** 少量例外：例如始終由最後一列跳去時間掣。 */
  overrides?: Record<string, Partial<Record<TvDirection, string>>>;
}

export const BANK_TIME_FOCUS_ID = "tv-bank-time";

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
 * 題庫畫面：題庫卡每 2 張一列；時間掣放第一列最右；任何右欄題庫卡按右會跳去時間掣。
 * 時間掣的左右鍵由控制器用來切換 60/90 秒，所以 layout 的 left/right 留在原地；
 * 上／下就返去題庫卡（上 → 第一列右欄、下 → 最後一張）等用家唔會困在時間掣。
 */
export function buildBankFocusLayout(
  bankIds: readonly string[],
  timeId: string = BANK_TIME_FOCUS_ID,
): FocusLayout {
  const rows: string[][] = [];
  for (let i = 0; i < bankIds.length; i += 2) {
    rows.push(bankIds.slice(i, i + 2));
  }
  if (rows.length === 0) rows.push([timeId]);
  else rows[0]!.push(timeId);

  const firstRight = bankIds[Math.min(1, bankIds.length - 1)];
  const lastBank = bankIds[bankIds.length - 1];
  const overrides: Record<string, Partial<Record<TvDirection, string>>> = {
    [timeId]: {
      left: timeId,
      right: timeId,
      up: firstRight ?? timeId,
      down: lastBank ?? firstRight ?? timeId,
    },
  };
  for (let i = 1; i < bankIds.length; i += 2) {
    overrides[bankIds[i]!] = { ...(overrides[bankIds[i]!] ?? {}), right: timeId };
  }
  return { defaultFocus: bankIds[0] ?? timeId, rows, overrides };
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
  return value === 90 ? 90 : 60;
}

/** 左右鍵：左揀 60 秒、右揀 90 秒。 */
export function adjustRoundSeconds(direction: "left" | "right"): TvRoundSeconds {
  return direction === "left" ? 60 : 90;
}

/** Enter／OK 在時間掣上：60 ↔ 90 互換。 */
export function toggleRoundSeconds(current: number): TvRoundSeconds {
  return current === 90 ? 60 : 90;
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

export class TvGame {
  readonly bank: TvBank;
  readonly roundSeconds: TvRoundSeconds;
  readonly totalTurns = TOTAL_TURNS;
  readonly teams: [TvTeamState, TvTeamState];

  turnIndex = 0;
  phase: TvPhase = "ready";
  remainingMs: number;
  readyRemainingMs = READY_COUNTDOWN_MS;
  questionSerial = 1;
  currentQuestion: TvQuestion;
  turnStats: TurnStats = { correct: 0, skip: 0, foul: 0 };

  private pausedFrom: "ready" | "playing" | "turnEnd" | null = null;
  private deck: number[];
  private deckPos = 0;
  private readonly rng: () => number;

  constructor(
    bank: TvBank,
    roundSeconds: number = DEFAULT_ROUND_SECONDS,
    rng: () => number = Math.random,
  ) {
    if (!bank.questions.length) throw new Error("TvGame requires a bank with at least one question");
    this.bank = bank;
    this.roundSeconds = normalizeRoundSeconds(roundSeconds);
    this.remainingMs = this.roundSeconds * 1000;
    this.rng = rng;
    this.teams = [
      { id: "A", name: tvTeamConfig("A").name, score: 0, correct: 0, skip: 0, foul: 0 },
      { id: "B", name: tvTeamConfig("B").name, score: 0, correct: 0, skip: 0, foul: 0 },
    ];
    this.deck = this.shuffleIndexes();
    this.currentQuestion = this.bank.questions[this.deck[0]!]!;
  }

  private shuffleIndexes(): number[] {
    const indexes = this.bank.questions.map((_, index) => index);
    for (let i = indexes.length - 1; i > 0; i -= 1) {
      const random = Math.min(0.999999999, Math.max(0, this.rng()));
      const j = Math.floor(random * (i + 1));
      const current = indexes[i]!;
      indexes[i] = indexes[j]!;
      indexes[j] = current;
    }
    return indexes;
  }

  private beginPlaying(): void {
    this.remainingMs = this.roundSeconds * 1000;
    this.turnStats = { correct: 0, skip: 0, foul: 0 };
    this.phase = "playing";
  }

  private advanceQuestion(): void {
    this.deckPos += 1;
    if (this.deckPos >= this.deck.length) {
      this.deck = this.shuffleIndexes();
      this.deckPos = 0;
    }
    this.currentQuestion = this.bank.questions[this.deck[this.deckPos]!]!;
  }

  get currentTeamIndex(): number {
    return this.turnIndex % 2;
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

  /** 判定：正確 +1、犯規 -1、跳過 0；每次判定都會換下一題。 */
  judge(action: JudgeAction): boolean {
    if (this.phase !== "playing") return false;
    const team = this.currentTeam;
    if (action === "ok") {
      team.score += SCORE.correct;
      team.correct += 1;
      this.turnStats.correct += 1;
    } else if (action === "skip") {
      team.score += SCORE.skip;
      team.skip += 1;
      this.turnStats.skip += 1;
    } else {
      team.score += SCORE.foul;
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

function readSoundPreference(win: Window): boolean {
  try {
    return win.localStorage.getItem(SOUND_KEY) !== "0";
  } catch {
    return true;
  }
}

/* ---------- 純模板：首頁／題庫 ---------- */

function hintBar(items: readonly string[]): string {
  return `<footer class="hint-bar">${items.map((item) => `<span class="hint-item">${item}</span>`).join("")}</footer>`;
}

function renderHomeHtml(soundOn: boolean): string {
  return `
    <section class="screen home-screen" aria-label="百獸台主頁">
      <div class="home-hero">
        <div class="home-kicker">BEAST TV · 客廳版</div>
        <div class="home-mascots" aria-hidden="true">
          <img class="home-mascot mascot-fox" src="/art/team/fox-idle.webp" alt="" decoding="async">
          <img class="home-mascot mascot-frog" src="/art/team/frog-idle.webp" alt="" decoding="async">
          <img class="home-mascot mascot-lead team-a" src="${tvTeamSprite("A")}" alt="" decoding="async">
          <img class="home-mascot mascot-lead team-b" src="${tvTeamSprite("B")}" alt="" decoding="async">
          <img class="home-mascot mascot-penguin" src="/art/team/penguin-idle.webp" alt="" decoding="async">
          <img class="home-mascot mascot-chick" src="/art/team/chick-idle.webp" alt="" decoding="async">
        </div>
        <img class="home-logo" src="/art/ui/logo-marquee.webp" alt="" decoding="async">
        <h1 class="home-title">百獸台</h1>
        <p class="home-sub">遙控器一按即玩 · 派對猜詞主持台</p>
        <div class="home-teams">
          <span class="home-team-chip team-a"><img src="${tvTeamIcon("A")}" alt="" decoding="async">${escHtml(tvTeamConfig("A").name)}</span>
          <span class="home-vs">VS</span>
          <span class="home-team-chip team-b"><img src="${tvTeamIcon("B")}" alt="" decoding="async">${escHtml(tvTeamConfig("B").name)}</span>
        </div>
      </div>
      <div class="home-actions">
        <button type="button" class="tv-btn primary home-start" data-focus-id="tv-home-start" data-action="home-start">開始遊戲</button>
        <button type="button" class="tv-btn ghost home-sound" data-focus-id="tv-home-sound" data-action="toggle-sound" aria-pressed="${soundOn}">音效：${soundOn ? "開" : "關"}</button>
      </div>
      ${hintBar(["<kbd>↑ ↓</kbd> 選擇", "<kbd>OK</kbd> 確認"])}
    </section>`;
}

function renderBanksLoadingHtml(): string {
  return `
    <section class="screen banks-screen banks-loading" aria-label="載入題庫">
      <div class="loading-box">
        <div class="loading-spinner" aria-hidden="true"></div>
        <div class="eyebrow">BEAST TV · 客廳版</div>
        <h1>正在載入題庫…</h1>
        <p>連線失敗時會自動使用內建離線題庫。</p>
      </div>
      ${hintBar(["<kbd>Back</kbd> 返回"])}
    </section>`;
}

function bankCardHtml(bank: TvBank, index: number): string {
  const focus = bankFocusId(index);
  const sub = bank.subtitle || "快問快答";
  return `<button type="button" class="tv-btn bank-card" data-focus-id="${focus}" data-action="pick-bank" data-bank-index="${index}" data-bank-id="${escHtml(bank.id)}">
    <span class="bank-card-name">${escHtml(bank.name)}</span>
    <span class="bank-card-sub">${escHtml(sub)}</span>
    <span class="bank-card-meta">${bank.questions.length} 題</span>
  </button>`;
}

function renderBanksContentHtml(banks: readonly TvBank[], roundSeconds: TvRoundSeconds): string {
  const allOffline = banks.every((bank) => bank.source === "offline");
  const cards = banks.map((bank, index) => bankCardHtml(bank, index)).join("");
  return `
    <section class="screen banks-screen" aria-label="選擇題庫">
      <header class="screen-head">
        <div>
          <div class="eyebrow">第 1 步 · 選擇題庫</div>
          <h1>揀一卷題庫</h1>
        </div>
        <div class="source-badge ${allOffline ? "is-offline" : "is-online"}">${allOffline ? "離線題庫" : "線上題庫"} · ${banks.length} 類</div>
      </header>
      <main class="banks-layout">
        <div class="bank-grid" role="group" aria-label="題庫分類">
          ${cards}
        </div>
        <aside class="time-panel" aria-label="回合時間設定">
          <div class="eyebrow">每隊回合時間</div>
          <button type="button" class="tv-btn time-toggle" data-focus-id="${BANK_TIME_FOCUS_ID}" data-action="toggle-time" aria-label="回合時間 ${roundSeconds} 秒，左右切換 60 或 90 秒">
            <span class="time-value" id="tv-time-value">${roundSeconds}</span>
            <span class="time-unit">秒</span>
            <span class="time-hint">← → 切換 60 / 90</span>
          </button>
          <ul class="bank-rules">
            <li>兩隊固定為 ${escHtml(tvTeamConfig("A").name)}、${escHtml(tvTeamConfig("B").name)}</li>
            <li>每隊輪流挑戰 ${TURNS_PER_TEAM} 回合</li>
            <li>正確 +1 · 犯規 −1 · 跳過 0</li>
          </ul>
        </aside>
      </main>
      ${hintBar([
        "<kbd>↑ ↓ ← →</kbd> 移動",
        "<kbd>OK</kbd> 開始所選題庫",
        "<kbd>← →</kbd> 時間切換",
        "<kbd>Back</kbd> 返回",
      ])}
    </section>`;
}

function renderBanksHtml(
  banks: TvBank[] | null,
  banksLoading: boolean,
  roundSeconds: TvRoundSeconds,
): string {
  if (banksLoading || !banks) return renderBanksLoadingHtml();
  return renderBanksContentHtml(banks, roundSeconds);
}

/* ---------- 純模板：遊戲中 ---------- */

function scorePillHtml(team: TvTeamState, active: boolean): string {
  return `
    <div class="score-pill team-${team.id.toLowerCase()}${active ? " is-active" : ""}">
      <img class="score-avatar" src="${tvTeamIcon(team.id)}" alt="" decoding="async">
      <span class="score-team-name">${escHtml(team.name)}</span>
      <b class="score-value" id="tv-score-${team.id.toLowerCase()}">${team.score}</b>
    </div>`;
}

function readyOverlayHtml(g: TvGame): string {
  const team = g.currentTeam;
  return `<div class="game-overlay overlay-ready" role="dialog" aria-modal="true" aria-label="準備開始">
    <div class="overlay-card ready-card team-${team.id.toLowerCase()}">
      <img class="overlay-avatar ready-avatar" src="${tvTeamSprite(team.id)}" alt="" decoding="async">
      <div class="ready-team">${escHtml(team.name)}</div>
      <div class="ready-label">第 ${g.turnIndex + 1} / ${g.totalTurns} 回合 · 準備好未？</div>
      <div class="ready-count" id="tv-ready-count">${g.readySeconds}</div>
      <div class="ready-tip">3 秒後自動開始，按 OK 立即開始</div>
    </div>
  </div>`;
}

function pausedOverlayHtml(g: TvGame): string {
  const team = g.currentTeam;
  return `<div class="game-overlay overlay-paused" role="dialog" aria-modal="true" aria-label="已暫停">
    <div class="overlay-card team-${team.id.toLowerCase()}">
      <img class="overlay-avatar" src="${tvTeamSprite(team.id)}" alt="" decoding="async">
      <div class="overlay-kicker">已暫停</div>
      <h2 class="overlay-title">${escHtml(team.name)} · 第 ${g.turnIndex + 1} / ${g.totalTurns} 回合</h2>
      <p class="overlay-note">計時已暫停，按 Back 可以繼續。</p>
      <div class="overlay-actions vertical">
        <button type="button" class="tv-btn primary" data-focus-id="tv-pause-resume" data-action="pause-resume">繼續遊戲</button>
        <button type="button" class="tv-btn ghost" data-focus-id="tv-pause-quit" data-action="pause-quit">結束本局</button>
      </div>
    </div>
  </div>`;
}

function turnEndOverlayHtml(g: TvGame): string {
  const team = g.currentTeam;
  return `<div class="game-overlay overlay-turn-end" role="dialog" aria-modal="true" aria-label="回合結束">
    <div class="overlay-card team-${team.id.toLowerCase()}">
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
      <button type="button" class="tv-btn primary overlay-main-btn" data-focus-id="tv-turn-next" data-action="turn-next">${g.isLastTurn ? "查看頒獎台" : "下一隊準備"}</button>
    </div>
  </div>`;
}

function gameOverlayHtml(g: TvGame): string {
  if (g.phase === "ready") return readyOverlayHtml(g);
  if (g.phase === "paused") return pausedOverlayHtml(g);
  if (g.phase === "turnEnd") return turnEndOverlayHtml(g);
  return "";
}

function gameHintHtml(g: TvGame): string {
  if (g.phase === "ready") return hintBar(["<kbd>OK</kbd> 立即開始"]);
  if (g.phase === "playing") {
    return hintBar([
      "<kbd>OK</kbd> 正確",
      "<kbd>→</kbd> 跳過",
      "<kbd>←</kbd> 犯規",
      "<kbd>Back</kbd> 暫停",
    ]);
  }
  if (g.phase === "paused") return hintBar(["<kbd>↑ ↓</kbd> 選擇", "<kbd>OK</kbd> 確認", "<kbd>Back</kbd> 繼續"]);
  if (g.phase === "turnEnd") return hintBar(["<kbd>OK</kbd> 繼續", "<kbd>Back</kbd> 暫停"]);
  return "";
}

function renderGameHtml(g: TvGame): string {
  const team = g.currentTeam;
  const urgent = g.phase === "playing" && g.remainingSeconds <= URGENT_SECONDS;
  const timerText = g.phase === "ready" ? g.roundSeconds : g.remainingSeconds;
  return `
    <section class="screen game-screen team-${team.id.toLowerCase()}" data-team="${team.id}" data-phase="${g.phase}" aria-label="遊戲進行中">
      <header class="game-top">
        <div class="turn-badge">
          <img class="turn-avatar" src="${tvTeamSprite(team.id)}" alt="" decoding="async">
          <span class="turn-team">${escHtml(team.name)}</span>
          <span class="turn-round">第 ${g.turnIndex + 1} / ${g.totalTurns} 回合</span>
        </div>
        <div class="timer${urgent ? " is-urgent" : ""}" id="tv-timer" aria-label="剩餘時間">
          <span id="tv-timer-value">${timerText}</span><small>秒</small>
        </div>
      </header>
      <main class="game-stage">
        <div class="score-strip" aria-label="比數">
          ${scorePillHtml(g.teams[0], g.currentTeamIndex === 0)}
          ${scorePillHtml(g.teams[1], g.currentTeamIndex === 1)}
        </div>
        <div class="play-row">
          <div class="mascot-panel" aria-hidden="true">
            <div class="mascot-bubble" id="tv-mascot-bubble">加油！</div>
            <img class="game-mascot" id="tv-game-mascot" src="${tvTeamSprite(team.id)}" alt="" decoding="async">
          </div>
          <div class="question-card${g.phase === "playing" ? " flip-in" : ""}" id="tv-question-card">
            <div class="question-meta">
              <span class="question-bank">${escHtml(g.bank.name)}</span>
              <span class="question-count">第 <b id="tv-question-serial">${g.questionSerial}</b> 題</span>
            </div>
            <div class="question-word ${questionSizeClass(g.currentQuestion.text)}" id="tv-question-word">${escHtml(g.currentQuestion.text)}</div>
            <div class="question-sub">${escHtml(team.name)} 用動作或語言描述，等隊友估中！</div>
          </div>
        </div>
      </main>
      ${gameHintHtml(g)}
      <div class="flash-layer" id="tv-flash" aria-hidden="true"></div>
      ${gameOverlayHtml(g)}
    </section>`;
}

/* ---------- 純模板：頒獎台 ---------- */

function placeLabel(rank: number, tie: boolean): string {
  if (rank === 1) return tie ? "並列冠軍" : "冠軍";
  return rank === 2 ? "亞軍" : `第 ${rank} 名`;
}

function podiumPlaceHtml(entry: PodiumEntry, index: number, tie: boolean): string {
  const pose: TvSpritePose = entry.rank === 1 ? "correct" : "idle";
  return `
    <div class="podium-place rank-${entry.rank}" style="animation-delay:${index * 110}ms">
      <div class="podium-mascot-wrap team-${entry.id.toLowerCase()}">
        <img class="podium-mascot" src="${tvTeamSprite(entry.id, pose)}" alt="" decoding="async">
      </div>
      <div class="podium-team team-${entry.id.toLowerCase()}">${escHtml(entry.name)}</div>
      <div class="podium-score">${entry.score}<small>分</small></div>
      <div class="podium-sub">正確 ${entry.correct} · 犯規 ${entry.foul} · 跳過 ${entry.skip}</div>
      <div class="podium-block">${placeLabel(entry.rank, tie)}</div>
    </div>`;
}

function renderResultHtml(g: TvGame): string {
  const entries = buildPodium(g.teams);
  const tie = entries.length >= 2 && entries[0]!.rank === entries[1]!.rank;
  const champion = tie && entries[1]
    ? `${entries[0]!.name} 與 ${entries[1].name} 並列冠軍！`
    : `${entries[0]!.name} 勝出！`;
  const places = entries.map((entry, index) => podiumPlaceHtml(entry, index, tie)).join("");
  return `
    <section class="screen result-screen" aria-label="結算頒獎台">
      <header class="result-head">
        <div class="eyebrow">${escHtml(g.bank.name)} · 每回合 ${g.roundSeconds} 秒</div>
        <h1>最終頒獎台</h1>
        <p class="result-champion">${escHtml(champion)}</p>
      </header>
      <main class="podium-wrap">
        <div class="podium">${places}</div>
      </main>
      <div class="result-actions">
        <button type="button" class="tv-btn primary" data-focus-id="tv-result-again" data-action="result-again">再玩一局</button>
        <button type="button" class="tv-btn ghost" data-focus-id="tv-result-home" data-action="result-home">返回主頁</button>
      </div>
      ${hintBar(["<kbd>← →</kbd> 選擇", "<kbd>OK</kbd> 確認", "<kbd>Back</kbd> 返回主頁"])}
    </section>`;
}

/* ================= 狀態控制器（每個方法只負責一件事） ================= */

class TvAppController {
  private screen: TvScreen = "home";
  private banks: TvBank[] | null = null;
  private banksLoading = false;
  private selectedBankId = "";
  private roundSeconds: TvRoundSeconds = DEFAULT_ROUND_SECONDS;
  private game: TvGame | null = null;
  private focusId: string | null = HOME_FOCUS_LAYOUT.defaultFocus;
  private gameLoop: number | null = null;
  private lastTickAt = 0;
  private soundOn: boolean;

  constructor(
    private readonly doc: Document,
    private readonly win: Window,
    private readonly root: HTMLElement,
    private readonly stage: HTMLElement,
  ) {
    this.soundOn = readSoundPreference(win);
  }

  start(): void {
    this.win.addEventListener("resize", () => this.syncScale());
    this.win.addEventListener("orientationchange", () => this.syncScale());
    this.syncScale();
    this.stage.addEventListener("click", (event) => this.onStageClick(event));
    this.stage.addEventListener("focusin", (event) => this.onStageFocusIn(event));
    this.doc.addEventListener("keydown", (event) => this.handleKeyDown(event), true);
    this.renderScreen();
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

  private toggleSound(): void {
    this.soundOn = !this.soundOn;
    try {
      this.win.localStorage.setItem(SOUND_KEY, this.soundOn ? "1" : "0");
    } catch {
      /* ignore */
    }
    const button = this.stage.querySelector<HTMLElement>('[data-focus-id="tv-home-sound"]');
    if (button) {
      button.textContent = this.soundOn ? "音效：開" : "音效：關";
      button.setAttribute("aria-pressed", String(this.soundOn));
    }
    if (this.soundOn) this.playSfx("tap");
  }

  /* ---------- 焦點 ---------- */

  private focusLayoutNow(): FocusLayout | null {
    if (this.screen === "home") return HOME_FOCUS_LAYOUT;
    if (this.screen === "banks") {
      if (this.banksLoading || !this.banks) return null;
      return buildBankFocusLayout(this.banks.map((_, index) => bankFocusId(index)));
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
    if (this.screen === "home") return renderHomeHtml(this.soundOn);
    if (this.screen === "banks") {
      return renderBanksHtml(this.banks, this.banksLoading, this.roundSeconds);
    }
    if (this.screen === "game" && this.game) return renderGameHtml(this.game);
    if (this.game) return renderResultHtml(this.game);
    return "";
  }

  private renderScreen(): void {
    this.stage.dataset.screen = this.screen;
    this.stage.dataset.phase = this.screen === "game" && this.game ? this.game.phase : "";
    this.stage.innerHTML = this.currentScreenHtml();
    this.focusCurrentLayout();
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

  private updateTimerDisplay(): void {
    if (!this.game) return;
    const timer = this.doc.getElementById("tv-timer");
    const value = this.doc.getElementById("tv-timer-value");
    const seconds = this.game.remainingSeconds;
    if (value && value.textContent !== String(seconds)) value.textContent = String(seconds);
    if (timer) timer.classList.toggle("is-urgent", this.game.phase === "playing" && seconds <= URGENT_SECONDS);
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

  /** 答對／跳過／犯規：換對應動物表情圖、重播彈跳動畫並更新對話泡泡。 */
  private updateMascotReaction(action: JudgeAction): void {
    if (!this.game) return;
    const mascot = this.doc.getElementById("tv-game-mascot");
    const bubble = this.doc.getElementById("tv-mascot-bubble");
    const pose: TvSpritePose = action === "ok" ? "correct" : action === "foul" ? "foul" : "skip";
    if (mascot) {
      mascot.setAttribute("src", tvTeamSprite(this.game.currentTeam.id, pose));
      mascot.classList.remove("react-correct", "react-skip", "react-foul");
      void (mascot as HTMLElement).offsetWidth;
      mascot.classList.add(`react-${pose}`);
    }
    if (bubble) {
      bubble.textContent = action === "ok" ? "太棒了！" : action === "foul" ? "哎呀！" : "跳過～";
      bubble.className = `mascot-bubble bubble-${pose}`;
    }
  }

  /* ---------- 流程操作 ---------- */

  private bankFocusForSelection(list: readonly TvBank[]): string {
    const index = Math.max(0, list.findIndex((bank) => bank.id === this.selectedBankId));
    return bankFocusId(index);
  }

  private goHome(): void {
    this.stopGameLoop();
    this.game = null;
    this.screen = "home";
    this.focusId = HOME_FOCUS_LAYOUT.defaultFocus;
    this.renderScreen();
    this.playSfx("tap");
  }

  private enterBanks(): void {
    this.stopGameLoop();
    this.game = null;
    this.screen = "banks";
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
      this.banks = (loaded.length ? loaded : offlineBanks()).slice(0, MAX_TV_BANKS);
    } catch {
      this.banks = offlineBanks().slice(0, MAX_TV_BANKS);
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
    this.focusId = RESULT_FOCUS_LAYOUT.defaultFocus;
    this.renderScreen();
    this.playSfx("champion");
  }

  private startGame(bank: TvBank): void {
    this.game = new TvGame(bank, this.roundSeconds);
    this.screen = "game";
    this.focusId = null;
    this.startGameLoop();
    this.renderScreen();
    this.playSfx("whoosh");
  }

  private selectBank(index: number): void {
    const bank = this.banks?.[index];
    if (!bank) return;
    this.selectedBankId = bank.id;
    this.startGame(bank);
  }

  private setRoundSeconds(next: TvRoundSeconds): void {
    if (next === this.roundSeconds) return;
    this.roundSeconds = next;
    const value = this.doc.getElementById("tv-time-value");
    if (value) value.textContent = String(this.roundSeconds);
    const button = this.stage.querySelector<HTMLElement>(`[data-focus-id="${BANK_TIME_FOCUS_ID}"]`);
    if (button) button.setAttribute("aria-label", `回合時間 ${this.roundSeconds} 秒，左右切換 60 或 90 秒`);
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
    this.game = null;
    this.screen = "banks";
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
      case "toggle-sound":
        this.toggleSound();
        break;
      case "pick-bank":
        this.pickBankFromTarget(target);
        break;
      case "toggle-time":
        this.setRoundSeconds(toggleRoundSeconds(this.roundSeconds));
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
      this.handleReadyKey(event, game, direction, confirm);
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
    game: TvGame,
    direction: TvDirection | null,
    confirm: boolean,
  ): void {
    if (confirm) {
      event.preventDefault();
      if (game.skipReady()) {
        this.focusId = null;
        this.renderScreen();
        this.playSfx("whoosh");
      }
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
    if (
      this.screen === "banks"
      && current === BANK_TIME_FOCUS_ID
      && (direction === "left" || direction === "right")
    ) {
      this.setRoundSeconds(adjustRoundSeconds(direction));
      return;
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
