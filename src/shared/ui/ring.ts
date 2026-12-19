/**
 * 共用倒數環（UI Kit 三段狀態）
 *
 * 60s 預設藍 → <=15s 橘色（外圍光暈）→ <=5s 紅色（脈動＋微震動）。
 * 純 DOM 更新、不依賴框架或計時器，方便網頁版（app.ts）與日後 TV 版重用。
 *
 * 用法：
 *   renderRing(ringRoot, {
 *     remaining: 28.4,
 *     total: 60,
 *     paused: false,
 *     progressEl: ringProg,
 *     clockEl: clockText,
 *     pausedMarkup: icon("play"),
 *   });
 *
 * 只傳 root 都可以：會自動搵 `.ring-prog` / `.clock` 更新。
 */

export type RingTone = "blue" | "orange" | "red";

export interface RingThresholds {
  /** <= 此秒數轉橘色，預設 15 */
  warnSeconds?: number;
  /** <= 此秒數轉紅色，預設 5 */
  urgentSeconds?: number;
  /** SVG 圓半徑（r），預設 16 */
  radius?: number;
}

export interface RingStateInput {
  remaining?: number;
  total?: number;
  paused?: boolean;
}

export interface RingState {
  tone: RingTone;
  seconds: number;
  remaining: number;
  total: number;
  progress: number;
  circumference: number;
  dashOffset: number;
  dashOffsetText: string;
  /** 向後相容：橘色警示（舊 .ring.warn） */
  warn: boolean;
  /** 向後相容：紅色倒數（舊 .ring.dead） */
  dead: boolean;
  paused: boolean;
}

export interface RenderRingOptions extends RingStateInput, RingThresholds {
  /** 進度圓圈（SVG circle）；省略時由 root 找 `.ring-prog` 或 `#ringProg` */
  progressEl?: Element | SVGElement | null;
  /** 秒數顯示元素；省略時由 root 找 `.clock` 或 `#pClock`；明確傳 null 可停用 */
  clockEl?: Element | HTMLElement | null;
  /** 暫停時顯示既內容（例如 app.ts 的 icon("play")） */
  pausedMarkup?: string;
  /** 自訂時鐘文字；有提供時取代預設秒數 */
  clockText?: string;
}

export const RING_WARN_SECONDS = 15;
export const RING_URGENT_SECONDS = 5;
export const RING_RADIUS = 16;
export const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

const STATE_CLASSES = ["ring-blue", "ring-orange", "ring-red", "warn", "dead", "paused"] as const;

function finiteNumber(value: unknown, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function setClass(el: Element, name: string, enabled: boolean): void {
  const classList = (el as Element & { classList?: DOMTokenList }).classList;
  if (!classList) return;
  if (enabled) classList.add(name);
  else classList.remove(name);
}

function setAttr(el: Element, name: string, value: string): void {
  if (typeof (el as Element).setAttribute === "function") el.setAttribute(name, value);
}

function setStyleProperty(el: Element, name: string, value: string): void {
  const style = (el as HTMLElement).style as CSSStyleDeclaration | undefined;
  if (!style) return;
  if (typeof style.setProperty === "function") style.setProperty(name, value);
  else (style as unknown as Record<string, string>)[name] = value;
}

/**
 * 純計算：由剩餘秒數／總秒數得出 UI Kit 三段狀態、進度同圓弧 offset。
 * 不讀寫 DOM；數值異常時安全降級（NaN／負數／總數 0）。
 */
export function ringState(input: RingStateInput = {}, thresholds: RingThresholds = {}): RingState {
  const remaining = Math.max(0, finiteNumber(input.remaining, 0));
  const total = Math.max(0, finiteNumber(input.total, 0));
  const paused = input.paused === true;
  const warnSeconds = Math.max(0, finiteNumber(thresholds.warnSeconds, RING_WARN_SECONDS));
  const urgentSeconds = clamp(
    finiteNumber(thresholds.urgentSeconds, RING_URGENT_SECONDS),
    0,
    warnSeconds,
  );
  const radius = Math.max(0.1, finiteNumber(thresholds.radius, RING_RADIUS));
  const circumference = 2 * Math.PI * radius;

  let tone: RingTone = "blue";
  if (remaining <= urgentSeconds) tone = "red";
  else if (remaining <= warnSeconds) tone = "orange";

  const progress = total > 0 ? clamp(remaining / total, 0, 1) : 0;
  const dashOffset = circumference * (1 - progress);
  const dashOffsetText = dashOffset.toFixed(1);

  return {
    tone,
    seconds: Math.max(0, Math.ceil(remaining)),
    remaining,
    total,
    progress,
    circumference,
    dashOffset,
    dashOffsetText,
    warn: tone === "orange",
    dead: tone === "red",
    paused,
  };
}

/**
 * 將倒數狀態寫入現有 DOM（class、data-ring-state、進度圓弧、時鐘文字）。
 * 回傳計算出嘅 RingState，方便呼叫方／測試核對。
 */
export function renderRing(root: Element | null, options: RenderRingOptions = {}): RingState {
  const state = ringState(options, {
    warnSeconds: options.warnSeconds,
    urgentSeconds: options.urgentSeconds,
    radius: options.radius,
  });

  if (!root) return state;

  for (const cls of STATE_CLASSES) setClass(root, cls, false);
  setClass(root, `ring-${state.tone}`, true);
  setClass(root, "warn", state.warn);
  setClass(root, "dead", state.dead);
  setClass(root, "paused", state.paused);
  setAttr(root, "data-ring-state", state.tone);
  setAttr(root, "data-ring-paused", state.paused ? "true" : "false");
  setStyleProperty(root, "--ring-progress", state.progress.toFixed(4));

  const query = typeof root.querySelector === "function" ? root.querySelector.bind(root) : null;
  const progressEl = options.progressEl !== undefined
    ? options.progressEl
    : (query ? (query<Element>(".ring-prog") ?? query<Element>("#ringProg")) : null);
  if (progressEl) {
    const style = (progressEl as SVGElement).style as CSSStyleDeclaration | undefined;
    if (style) {
      style.strokeDashoffset = state.dashOffsetText;
      style.strokeDasharray = state.circumference.toFixed(1);
    }
    setStyleProperty(progressEl, "--ring-progress", state.progress.toFixed(4));
    setAttr(progressEl, "data-ring-state", state.tone);
  }

  const clockEl = options.clockEl !== undefined
    ? options.clockEl
    : (query ? (query<Element>(".clock") ?? query<Element>("#pClock")) : null);
  if (clockEl) {
    if (state.paused && options.pausedMarkup !== undefined) {
      (clockEl as HTMLElement).innerHTML = options.pausedMarkup;
    } else if (options.clockText !== undefined) {
      clockEl.textContent = options.clockText;
    } else if (!state.paused) {
      clockEl.textContent = String(state.seconds);
    }
  }

  return state;
}

export default renderRing;
