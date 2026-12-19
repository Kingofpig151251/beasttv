/**
 * 題庫純核心：解析、篩選與摘要（不碰 DOM／localStorage）
 *
 * 題目格式：{ t: 題目文字, c: 分類, d: 難度 }
 *   t — 題目文字（trim、最長 60 字元，與舊 parseText 一致）
 *   c — 分類名稱，預設 "其他"
 *   d — 難度 "easy" | "medium" | "hard"，預設 "medium"
 *
 * 題庫文字格式：
 *   每行一題；空白行與 `#` 開頭註解行會略過。
 *   `#cat <分類名>` 之後的題目歸入該分類，直到下一個 `#cat`。
 *   `#lv easy|medium|hard` 之後的題目套用該難度，直到下一個 `#lv`。
 *   沒有任何標記的純文字題庫完全相容：全部歸入 "其他" / "medium"。
 *   指令不分大小寫，`#cat` 與 `#` 之間可有空白；無效的 `#lv` 值會被忽略，
 *   空白的 `#cat` / `#lv` 會重設回預設值。
 *
 * 純文字舊題庫的去重規則沿用舊 parseText：
 *   忽略空白與大小寫後相同的行只保留第一條（先出現者為準，跨分類亦然）。
 */

export type BankLevel = "easy" | "medium" | "hard";

export interface BankItem {
  t: string;
  c: string;
  d: BankLevel;
}

export const BANK_LEVELS = Object.freeze(["easy", "medium", "hard"] as const);

export const DEFAULT_CATEGORY = "其他";
export const DEFAULT_LEVEL: BankLevel = "medium";

/** 題目文字上限，與舊 parseText 的 slice(0, 60) 一致。 */
export const MAX_WORD_LENGTH = 60;

export function isBankLevel(value: unknown): value is BankLevel {
  return value === "easy" || value === "medium" || value === "hard";
}

/** 與舊 parseText 相同的去重鍵：去掉所有空白並轉小寫。 */
function dedupeKey(line: string): string {
  return line.replace(/\s+/g, "").toLowerCase();
}

interface Directive {
  name: "cat" | "lv";
  value: string;
}

function parseDirective(line: string): Directive | null {
  const m = /^#\s*(cat|lv)(?:\s+(.*))?$/i.exec(line);
  if (!m) return null;
  return {
    name: m[1].toLowerCase() as Directive["name"],
    value: (m[2] ?? "").trim(),
  };
}

/**
 * 解析題庫文字為結構化題目陣列。
 * 非字串輸入（null／undefined／數字等）回傳空陣列，不拋錯。
 */
export function parseBank(text: string): BankItem[] {
  const source = typeof text === "string" ? text : "";
  const items: BankItem[] = [];
  const seen = new Set<string>();
  let category: string = DEFAULT_CATEGORY;
  let level: BankLevel = DEFAULT_LEVEL;

  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith("#")) {
      const directive = parseDirective(line);
      if (!directive) continue;
      if (directive.name === "cat") {
        category = directive.value || DEFAULT_CATEGORY;
      } else if (!directive.value) {
        level = DEFAULT_LEVEL;
      } else if (isBankLevel(directive.value.toLowerCase())) {
        level = directive.value.toLowerCase() as BankLevel;
      }
      continue;
    }

    const key = dedupeKey(line);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    items.push({
      t: line.slice(0, MAX_WORD_LENGTH),
      c: category,
      d: level,
    });
  }

  return items;
}

export interface BankFilter {
  /** 只保留這些分類；省略／null／空陣列＝不限分類。 */
  categories?: readonly string[] | null;
  /** 只保留這些難度；省略／null／空陣列＝不限難度。 */
  levels?: readonly string[] | null;
}

function toFilterSet(values: readonly string[] | null | undefined): Set<string> | null {
  if (!Array.isArray(values) || values.length === 0) return null;
  return new Set(values.map((value) => String(value)));
}

function categoryOf(item: BankItem): string {
  return typeof item?.c === "string" && item.c ? item.c : DEFAULT_CATEGORY;
}

function levelOf(item: BankItem): BankLevel {
  return isBankLevel(item?.d) ? item.d : DEFAULT_LEVEL;
}

/**
 * 依分類／難度篩選題目（兩者同時提供時取交集），不修改原陣列。
 * 未提供的條件或空陣列代表不限制；舊格式缺少 c／d 的題目視為預設值。
 */
export function filterBank(items: readonly BankItem[], filter: BankFilter = {}): BankItem[] {
  const list = Array.isArray(items) ? items : [];
  const categories = toFilterSet(filter?.categories);
  const levels = toFilterSet(filter?.levels);
  if (!categories && !levels) return list.slice();

  return list.filter((item) => {
    if (categories && !categories.has(categoryOf(item))) return false;
    if (levels && !levels.has(levelOf(item))) return false;
    return true;
  });
}

export interface BankCategoryCount {
  name: string;
  count: number;
}

export interface BankSummary {
  total: number;
  /** 各分類題數，依分類在題庫中首次出現的順序排列。 */
  categories: BankCategoryCount[];
  /** 各難度題數（固定三個鍵，沒有題目時為 0）。 */
  levels: Record<BankLevel, number>;
}

/**
 * 統計題庫：分類題數陣列（首次出現順序）＋三個難度計數＋總題數。
 */
export function summarizeBank(items: readonly BankItem[]): BankSummary {
  const list = Array.isArray(items) ? items : [];
  const byCategory = new Map<string, BankCategoryCount>();
  const categories: BankCategoryCount[] = [];
  const levels: Record<BankLevel, number> = { easy: 0, medium: 0, hard: 0 };

  for (const item of list) {
    const name = categoryOf(item);
    let entry = byCategory.get(name);
    if (!entry) {
      entry = { name, count: 0 };
      byCategory.set(name, entry);
      categories.push(entry);
    }
    entry.count += 1;
    levels[levelOf(item)] += 1;
  }

  return { total: list.length, categories, levels };
}

export default {
  BANK_LEVELS,
  DEFAULT_CATEGORY,
  DEFAULT_LEVEL,
  MAX_WORD_LENGTH,
  isBankLevel,
  parseBank,
  filterBank,
  summarizeBank,
};
