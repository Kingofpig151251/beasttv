/**
 * 跨局防重複洗牌袋（純邏輯 + localStorage）
 *
 * 目的：同一題庫跨局／跨回合出題時，未出過的新題優先（洗牌），
 * 全部出過後再依「上次出題時間由舊到新」循環，避免短期內重複同一題。
 *
 * 儲存契約
 * ────────
 * - localStorage 鍵名：`beasttv.seen.<bankKey>`（bankKey 省略時用 "default"）。
 * - 值為 JSON 陣列（由舊到新）：`[{ "w": 題目文字, "t": 最後出題時間(ms) }]`。
 * - TTL 12 小時：任何讀取（洗牌／計數／標記）都會先清掉已過期記錄；
 *   全部過期時直接移除該鍵。
 * - 上限 3,000 筆：超出時由最舊記錄開始淘汰。
 * - localStorage 不可用或拋錯（隱私模式／Node／配額）時，靜默退回同一分頁的
 *   記憶體後備，所有函式不拋錯。
 *
 * 題目比對：以 trim 後的字串完全比對（與 parseBank 輸出的 `t` 一致）。
 */

/** 單一題庫已出題記錄的 localStorage 前綴。 */
export const SEEN_KEY_PREFIX = "beasttv.seen.";

/** 出題記錄有效期：12 小時（毫秒）。 */
export const SEEN_TTL_MS = 12 * 60 * 60 * 1000;

/** 每個題庫最多保留的已出題記錄數。 */
export const SEEN_MAX = 3000;

export interface SeenEntry {
  /** 題目文字 */
  w: string;
  /** 最後出題時間（epoch ms） */
  t: number;
}

export interface PoolItem {
  t: string;
}

type SeenItemLike = PoolItem | string;

/** localStorage 不可用時的分頁內後備（鍵 → 原始 JSON 字串）。 */
const memoryStore = new Map<string, string>();

function storageKey(bankKey: unknown): string {
  const key = typeof bankKey === "string" ? bankKey.trim() : "";
  return SEEN_KEY_PREFIX + (key || "default");
}

function getStorage(): Storage | null {
  try {
    const storage = globalThis.localStorage;
    return storage && typeof storage.getItem === "function" ? storage : null;
  } catch {
    return null;
  }
}

function readRaw(key: string): string | null {
  try {
    const storage = getStorage();
    if (storage) {
      const stored = storage.getItem(key);
      if (stored !== null) return stored;
    }
  } catch {
    /* 隱私模式／被封鎖：改用記憶體後備 */
  }
  return memoryStore.has(key) ? memoryStore.get(key)! : null;
}

function writeRaw(key: string, value: string): void {
  try {
    const storage = getStorage();
    if (storage) {
      storage.setItem(key, value);
      memoryStore.delete(key);
      return;
    }
  } catch {
    /* 配額或封鎖：改用記憶體後備 */
  }
  memoryStore.set(key, value);
}

function removeRaw(key: string): void {
  memoryStore.delete(key);
  try {
    getStorage()?.removeItem(key);
  } catch {
    /* 靜默降級 */
  }
}

function parseEntries(raw: string | null): SeenEntry[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];

  const entries: SeenEntry[] = [];
  for (const row of data) {
    if (row && typeof row === "object" && !Array.isArray(row)) {
      const { w, t } = row as { w?: unknown; t?: unknown };
      if (typeof w === "string" && w && typeof t === "number" && Number.isFinite(t)) {
        entries.push({ w, t });
      }
    }
  }
  return entries;
}

function pruneEntries(entries: SeenEntry[], now: number): SeenEntry[] {
  const cutoff = now - SEEN_TTL_MS;
  return entries.filter((entry) => entry.t > cutoff);
}

/**
 * 讀取指定題庫的有效（未過期）記錄；若清掉了過期或損壞資料，順手寫回／移除鍵。
 */
function loadActive(bankKey: unknown, now: number): SeenEntry[] {
  const key = storageKey(bankKey);
  const raw = readRaw(key);
  const parsed = parseEntries(raw);
  const active = pruneEntries(parsed, now);

  if (raw !== null) {
    if (active.length === 0) {
      removeRaw(key);
    } else if (raw !== JSON.stringify(active)) {
      // 有過期或損壞項目：把清理後的記錄寫回，之後讀取不再重複整理
      writeRaw(key, JSON.stringify(active));
    }
  }
  return active;
}

function itemWord(item: SeenItemLike): string {
  if (typeof item === "string") return item.trim();
  if (item && typeof item === "object" && "t" in item) {
    return String((item as PoolItem).t ?? "").trim();
  }
  return "";
}

function shuffleInPlace<T>(arr: T[], rng: () => number): void {
  const rand = typeof rng === "function" ? rng : Math.random;
  for (let i = arr.length - 1; i > 0; i--) {
    const value = Number(rand());
    const j = Number.isFinite(value)
      ? Math.min(i, Math.max(0, Math.floor(value * (i + 1))))
      : 0;
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
}

/**
 * 排出題庫池順序（不修改傳入陣列）：
 *   1. 未出過的新題：以 Fisher–Yates 洗牌後排前。
 *   2. 已出過的題目：依最後出題時間由舊到新排後（同時間保持原相對順序）。
 *
 * @param items 題目陣列（至少要有 `t` 欄位，通常是 parseBank 的結果）
 * @param bankKey 題庫識別（localStorage 鍵為 beasttv.seen.<bankKey>）
 * @param rng 隨機函式，預設 Math.random；注入固定序列方便測試
 */
export function buildOrderedPool<T extends PoolItem>(
  items: readonly T[],
  bankKey: string,
  rng: () => number = Math.random,
): T[] {
  const list = Array.isArray(items) ? items.slice() : [];
  const active = loadActive(bankKey, Date.now());
  const seenAt = new Map<string, number>();
  for (const entry of active) seenAt.set(entry.w, entry.t);

  const unseen: T[] = [];
  const seen: { item: T; at: number; index: number }[] = [];

  list.forEach((item, index) => {
    const word = itemWord(item);
    const at = word ? seenAt.get(word) : undefined;
    if (at === undefined) unseen.push(item);
    else seen.push({ item, at, index });
  });

  shuffleInPlace(unseen, rng);
  seen.sort((a, b) => a.at - b.at || a.index - b.index);

  return unseen.concat(seen.map((entry) => entry.item));
}

/**
 * 標記一道題目已出過（記錄至目前時間，或測試注入的 now）。
 * 同一題重複標記會更新時間並移到最新；空字串會被忽略。
 * @returns 是否成功記錄（空字串回 false）
 */
export function markSeen(bankKey: string, word: string, now: number = Date.now()): boolean {
  const normalized = typeof word === "string" ? word.trim() : "";
  if (!normalized) return false;

  const key = storageKey(bankKey);
  const stamp = Number.isFinite(now) ? now : Date.now();
  const active = loadActive(bankKey, stamp).filter((entry) => entry.w !== normalized);
  active.push({ w: normalized, t: stamp });
  const trimmed = active.length > SEEN_MAX ? active.slice(active.length - SEEN_MAX) : active;
  writeRaw(key, JSON.stringify(trimmed));
  return true;
}

/** 清空指定題庫的所有已出題記錄。 */
export function resetSeen(bankKey: string): void {
  removeRaw(storageKey(bankKey));
}

/**
 * 題庫中有多少題已被標記為出過（只計算目前仍未過期的記錄）。
 * items 可傳題目物件（{ t }）或字串。
 */
export function getSeenCount(items: readonly SeenItemLike[], bankKey: string): number {
  const list = Array.isArray(items) ? items : [];
  const active = loadActive(bankKey, Date.now());
  if (active.length === 0) return 0;
  const seen = new Set(active.map((entry) => entry.w));
  let count = 0;
  for (const item of list) {
    const word = itemWord(item);
    if (word && seen.has(word)) count += 1;
  }
  return count;
}

export default {
  SEEN_KEY_PREFIX,
  SEEN_TTL_MS,
  SEEN_MAX,
  buildOrderedPool,
  markSeen,
  resetSeen,
  getSeenCount,
};
