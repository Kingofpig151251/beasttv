/**
 * Android TV 遙控器方向鍵導航
 *
 * 設計
 * ────
 * 1. 只於 TV 模式生效：URL 有 `?tv=1`，或 UA 同時含 Android 與 TV/SmartTV。
 * 2. 非遊戲畫面（v-home / v-setup / v-result，或任何已開啟的 modal/sheet）
 *    才掃描可聚焦元素；v-play 沒有開啟面板時完全不攔截，方向鍵照舊交給遊戲判定。
 * 3. 方向鍵以 getBoundingClientRect 的中心點做最近鄰（primary + 2 × perpendicular），
 *    同分時取 DOM 順序較前者，唔會跳去反方向或零尺寸元素。
 * 4. Enter（含 TV 遙控器的 OK / Select）對目前焦點元素呼叫 click()。
 * 5. 所有 DOM 存取都經由傳入的 document / window，唔依賴模組頂層全域，
 *    方便在 Node 單元測試以假 DOM 驗證。
 */

export type TvDirection = "up" | "down" | "left" | "right";

export interface TvRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

/** 可被 TV 方向鍵選中的元素（掃描時會補上 tabindex=0）。 */
export const FOCUSABLE_SELECTOR = [
  "[data-focusable]",
  "button",
  "a[href]",
  'input:not([type="hidden"])',
  "select",
  "textarea",
  "summary",
  ".step-pill",
  ".animal",
  ".animal-opt",
  ".animal-btn",
  '[role="button"]',
  '[role="tab"]',
  '[role="switch"]',
  '[role="link"]',
  "[tabindex]",
].join(", ");

const OPEN_OVERLAY_SELECTOR = '.sheet-wrap.on, .sheet.on, .modal.on, dialog[open], [role="dialog"].on';
const ACTIVE_VIEW_SELECTOR = "#v-home.active, #v-setup.active, #v-result.active";

/**
 * 判斷是否進入 TV 模式。
 * @param search location.search（可帶或不帶開頭的 ?）
 * @param userAgent navigator.userAgent
 */
export function isTvMode(search: string, userAgent: string): boolean {
  let tvParam = "";
  try {
    tvParam = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search).get("tv") ?? "";
  } catch {
    tvParam = "";
  }
  if (tvParam === "1") return true;
  return /Android/i.test(userAgent) && /TV/i.test(userAgent);
}

function dims(rect: TvRect): { width: number; height: number } {
  const width = Number.isFinite(rect.width) ? rect.width : rect.right - rect.left;
  const height = Number.isFinite(rect.height) ? rect.height : rect.bottom - rect.top;
  return { width, height };
}

/**
 * 在候選矩形中找出指定方向最近的一個。
 * 分數 = 沿方向距離 + 2 × 垂直方向偏差；只考慮中心點確實位於該方向的候選。
 * @returns 候選索引，找不到回 -1
 */
export function nearestTargetIndex(
  direction: TvDirection,
  origin: TvRect,
  candidates: readonly TvRect[],
): number {
  const originSize = dims(origin);
  if (originSize.width <= 0 || originSize.height <= 0) return -1;

  const originX = (origin.left + origin.right) / 2;
  const originY = (origin.top + origin.bottom) / 2;
  let best = -1;
  let bestScore = Number.POSITIVE_INFINITY;

  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i]!;
    const size = dims(candidate);
    if (size.width <= 0 || size.height <= 0) continue;

    const cx = (candidate.left + candidate.right) / 2;
    const cy = (candidate.top + candidate.bottom) / 2;
    let primary: number;
    let perpendicular: number;
    switch (direction) {
      case "left":
        primary = originX - cx;
        perpendicular = Math.abs(cy - originY);
        break;
      case "right":
        primary = cx - originX;
        perpendicular = Math.abs(cy - originY);
        break;
      case "up":
        primary = originY - cy;
        perpendicular = Math.abs(cx - originX);
        break;
      case "down":
        primary = cy - originY;
        perpendicular = Math.abs(cx - originX);
        break;
    }
    if (primary <= 0.5) continue;

    const score = primary + perpendicular * 2;
    if (score < bestScore - 1e-9) {
      best = i;
      bestScore = score;
    }
  }
  return best;
}

function readRect(el: Element): TvRect | null {
  if (typeof el.getBoundingClientRect !== "function") return null;
  const raw = el.getBoundingClientRect();
  if (!raw) return null;
  const width = Number.isFinite(raw.width) ? raw.width : raw.right - raw.left;
  const height = Number.isFinite(raw.height) ? raw.height : raw.bottom - raw.top;
  return {
    left: raw.left,
    top: raw.top,
    right: raw.right,
    bottom: raw.bottom,
    width,
    height,
  };
}

function blockedByAncestor(el: Element): boolean {
  let node: Element | null = el;
  while (node) {
    if (node.hasAttribute("hidden")) return true;
    if (node.hasAttribute("inert")) return true;
    if (node.getAttribute("aria-hidden") === "true") return true;
    node = node.parentElement;
  }
  return false;
}

function isEligibleFocusable(el: HTMLElement): boolean {
  if (el.hidden) return false;
  if ((el as HTMLButtonElement).disabled) return false;
  if (el.getAttribute("aria-disabled") === "true") return false;

  const tabindex = el.getAttribute("tabindex");
  if (tabindex !== null && tabindex.trim() !== "" && Number(tabindex) < 0) return false;
  if (blockedByAncestor(el)) return false;

  const view = el.ownerDocument?.defaultView;
  if (view && typeof view.getComputedStyle === "function") {
    const style = view.getComputedStyle(el);
    if (style && (style.visibility === "hidden" || style.display === "none" || style.pointerEvents === "none")) {
      return false;
    }
  }

  const rect = readRect(el);
  if (!rect) return false;
  const size = dims(rect);
  return size.width > 0 && size.height > 0;
}

/**
 * 掃描目前 TV 可操作範圍：
 * - 有已開啟的 modal/sheet → 只掃最上層那一個；
 * - 否則只掃 active 的 v-home / v-setup / v-result；
 * - v-play active 且沒有開啟面板 → 回空陣列（遊戲方向鍵不被搶走）。
 * 同時替未設定 tabindex 的合格元素補上 tabindex="0"。
 */
export function scanTvFocusables(doc: Document): HTMLElement[] {
  if (!doc || typeof doc.querySelectorAll !== "function") return [];

  const overlays = Array.from(doc.querySelectorAll<HTMLElement>(OPEN_OVERLAY_SELECTOR));
  const roots: HTMLElement[] = overlays.length
    ? [overlays[overlays.length - 1]!]
    : Array.from(doc.querySelectorAll<HTMLElement>(ACTIVE_VIEW_SELECTOR));
  if (roots.length === 0) return [];

  const result: HTMLElement[] = [];
  const seen = new Set<HTMLElement>();
  for (const root of roots) {
    if (!root || typeof root.querySelectorAll !== "function") continue;
    const matches = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
    for (const el of matches) {
      if (seen.has(el) || !isEligibleFocusable(el)) continue;
      seen.add(el);
      const rawTabindex = el.getAttribute("tabindex");
      if (rawTabindex === null || rawTabindex.trim() === "" || Number.isNaN(Number(rawTabindex))) {
        el.setAttribute("tabindex", "0");
      }
      result.push(el);
    }
  }
  return result;
}

function focusTarget(el: HTMLElement): void {
  try {
    el.focus({ preventScroll: true });
  } catch {
    try {
      el.focus();
    } catch {
      /* 舊版或精簡環境沒有 focus：忽略 */
    }
  }
  if (typeof el.scrollIntoView === "function") {
    try {
      el.scrollIntoView({ block: "nearest", inline: "nearest" });
    } catch {
      /* 舊瀏覽器不支援 scroll options：忽略 */
    }
  }
}

function directionOf(event: KeyboardEvent): TvDirection | null {
  switch (event.key) {
    case "ArrowUp": return "up";
    case "ArrowDown": return "down";
    case "ArrowLeft": return "left";
    case "ArrowRight": return "right";
    default: break;
  }
  switch (event.keyCode) {
    case 38: return "up";
    case 40: return "down";
    case 37: return "left";
    case 39: return "right";
    default: return null;
  }
}

const ENTER_KEYS: ReadonlySet<string> = new Set(["Enter", "Select", "OK", "Accept"]);

function isEnterEvent(event: KeyboardEvent): boolean {
  return ENTER_KEYS.has(event.key) || event.keyCode === 13;
}

/** 文字輸入控制項：Enter 要交還控件／瀏覽器處理，TV 導航唔攔截。 */
function isTextEntryTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as HTMLElement;
  const tag = typeof el.tagName === "string" ? el.tagName.toUpperCase() : "";
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (el.isContentEditable === true) return true;
  const editable = typeof el.getAttribute === "function" ? el.getAttribute("contenteditable") : null;
  return editable === "" || editable === "true" || editable === "plaintext-only";
}

function stopEvent(event: KeyboardEvent): void {
  event.preventDefault();
  event.stopPropagation();
  if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
}

function handleTvKeyDown(doc: Document, event: KeyboardEvent): void {
  if (event.defaultPrevented || event.isComposing) return;
  if (event.altKey || event.ctrlKey || event.metaKey) return;

  const direction = directionOf(event);
  const isEnter = direction === null && isEnterEvent(event);
  if (direction === null && !isEnter) return;

  const activeElement = doc.activeElement as HTMLElement | null;
  if (isEnter && (isTextEntryTarget(activeElement) || isTextEntryTarget(event.target))) return;

  const focusables = scanTvFocusables(doc);
  if (focusables.length === 0) return;

  const activeIndex = activeElement ? focusables.indexOf(activeElement) : -1;

  if (direction) {
    stopEvent(event);
    if (activeIndex < 0) {
      focusTarget(focusables[0]!);
      return;
    }
    const origin = readRect(activeElement!);
    if (!origin) return;
    const rects: TvRect[] = focusables.map(
      (el) => readRect(el) ?? { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 },
    );
    const nextIndex = nearestTargetIndex(direction, origin, rects);
    if (nextIndex >= 0) focusTarget(focusables[nextIndex]!);
    return;
  }

  if (activeIndex < 0) return;
  stopEvent(event);
  if (event.repeat) return;
  const target = focusables[activeIndex]!;
  if (typeof target.click === "function") target.click();
}

const boundDocs = new WeakSet<Document>();
let activeDoc: Document | null = null;

/**
 * 初始化 TV 導航。非 TV 模式不做任何事（唔加 class、唔掛 listener）。
 * @returns 是否處於 TV 模式
 */
export function initTvNav(
  doc: Document | null | undefined,
  win: Window | null | undefined,
): boolean {
  if (!doc || !doc.body) {
    activeDoc = null;
    return false;
  }
  const search = typeof win?.location?.search === "string" ? win.location.search : "";
  const userAgent = typeof win?.navigator?.userAgent === "string" ? win.navigator.userAgent : "";
  if (!isTvMode(search, userAgent)) {
    activeDoc = null;
    return false;
  }

  doc.body.classList.add("tv");
  activeDoc = doc;
  if (!boundDocs.has(doc)) {
    boundDocs.add(doc);
    const listener: EventListener = (event) => handleTvKeyDown(doc, event as KeyboardEvent);
    doc.addEventListener("keydown", listener, true);
  }
  scanTvFocusables(doc);
  return true;
}

/** 每次 view / sheet / 步驟切換後重新掃描目前 TV 範圍，補上 tabindex。 */
export function refreshTvNav(): HTMLElement[] {
  const doc = activeDoc;
  if (!doc || !doc.body || !doc.body.classList.contains("tv")) return [];
  return scanTvFocusables(doc);
}

export default {
  isTvMode,
  nearestTargetIndex,
  scanTvFocusables,
  initTvNav,
  refreshTvNav,
};
