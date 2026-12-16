/**
 * 診斷環形緩衝模組
 *
 * 從 app.js 抽取（原 DIAG / diagPush / reportProblem 相關緩衝）。每次出題記一筆，
 * 回報時可一併送出最近紀錄，方便追查空白題等問題。
 */

const MAX_DIAG = 24;

export interface DiagContext {
  phase?: string;
  turn?: number;
  team?: string;
}

export interface DiagEntry {
  t: string;
  len: number;
  at: string;
  fs: string;
  op: string;
  vis: string;
  sw: number;
  sh: number;
  cw: number;
  ch: number;
  mw: string;
  team: string;
  turn: number;
  phase: string;
}

const DIAG: DiagEntry[] = [];

/**
 * 記錄一筆出題診斷。
 */
export function diagPush(text: string | null, el: HTMLElement | null, ctx: DiagContext = {}): void {
  try {
    const value = text ?? "";
    const card = el?.parentElement;
    const cs = el && typeof getComputedStyle !== "undefined" ? getComputedStyle(el) : null;
    DIAG.push({
      t: value.slice(0, 40),
      len: value.length,
      at: new Date().toISOString(),
      fs: cs?.fontSize ?? "",
      op: cs?.opacity ?? "",
      vis: cs?.visibility ?? "",
      sw: el?.scrollWidth ?? 0,
      sh: el?.scrollHeight ?? 0,
      cw: card?.clientWidth ?? 0,
      ch: card?.clientHeight ?? 0,
      mw: el?.style?.maxWidth ?? "",
      team: ctx.team ?? "",
      turn: ctx.turn ?? -1,
      phase: ctx.phase ?? ""
    });
    if (DIAG.length > MAX_DIAG) DIAG.shift();
  } catch (_e) {
    /* 診斷記錄只供除錯，量測或 push 失敗時刻意忽略，不能影響遊戲流程 */
  }
}

/** 取得診斷緩衝（原始陣列，與舊版 __bigtv.diag 行為一致）。 */
export function getDiag(): DiagEntry[] {
  return DIAG;
}

/** 取得最近 n 筆診斷紀錄的複本。 */
export function getDiagLog(n = MAX_DIAG): DiagEntry[] {
  return DIAG.slice(-n);
}

/** 清空診斷緩衝（主要供測試使用）。 */
export function clearDiag(): void {
  DIAG.length = 0;
}
