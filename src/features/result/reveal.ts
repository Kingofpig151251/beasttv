/**
 * 五幕結算儀式編排器
 *
 * 時間線（總長 9 秒，可隨時 skip 到終局）：
 *   1.  0.0–1.1s  落幕暗場 + 聚光燈
 *   2.  1.1–4.3s  由後往前升台、非冠軍分數滾動計數
 *   3.  4.3–5.9s  冠軍停頓懸念（充能卡）
 *   4.  5.9–7.9s  爆發：升頂、吉祥物跳起、紙花噴發、震動一次、皇冠
 *   5.  7.9–9.0s  數據統計與 MVP 小卡定格
 *
 * 邊界：
 * - 同分 → 並列冠軍（全部 rank 1）、唔用單一冠軍頒獎台；
 * - 只有一隊 → skipPodium，唔套用 podium；
 * - reduced-motion → 直接套用最終狀態、唔開紙花／唔震動；
 * - OK / Enter / 點擊 → 立即跳到第 5 幕終局（未爆發過就先噴一次紙花）。
 *
 * 模組只依賴標準 DOM；所有 DOM 圖層由模組自己建立，唔需要改 index.html。
 */

import {
  launchConfetti,
  isTvLite,
  prefersReducedMotion,
  type ConfettiController,
  type ConfettiOptions,
} from "../../shared/confetti.ts";

export type RevealAct = 1 | 2 | 3 | 4 | 5;
export type RevealLang = "zh" | "en";

export interface RevealTeamInput {
  id?: string;
  name: string;
  color?: string;
  score: number;
  ok?: number;
  skip?: number;
  foul?: number;
}

export interface RevealTeam {
  id: string;
  name: string;
  color: string;
  score: number;
  ok: number;
  skip: number;
  foul: number;
  rank: number;
  isChampion: boolean;
}

export interface RevealStats {
  teamCount: number;
  totalScore: number;
  totalOk: number;
  totalSkip: number;
  totalFoul: number;
  championNames: string[];
  mvpNames: string[];
  mvpTeamIds: string[];
  mvpScore: number;
}

export interface RevealPlan {
  /** 已按分數排序（同分再按答對數、原本次序） */
  teams: RevealTeam[];
  champions: RevealTeam[];
  hasTie: boolean;
  /** 只有一隊：唔行頒獎台 */
  skipPodium: boolean;
  /** 可套用單一冠軍三級頒獎台（>=2 隊、只有一位冠軍） */
  podium: boolean;
  stats: RevealStats;
  reducedMotion: boolean;
}

export interface RevealLabels {
  statsTitle: string;
  mvpTitle: string;
  champion: string;
  tieChampion: string;
  totalScore: string;
  correct: string;
  skipped: string;
  fouls: string;
  points: string;
}

export interface RevealScheduler {
  setTimeout: (handler: () => void, ms: number) => number;
  clearTimeout: (id: number) => void;
  requestAnimationFrame?: (callback: (time: number) => void) => number;
  cancelAnimationFrame?: (id: number) => void;
  now?: () => number;
}

export interface RevealOptions {
  reducedMotion?: boolean;
  lite?: boolean;
  lang?: RevealLang;
  /** 已渲染好的 .rk 列；預設由 root.querySelectorAll(".rk") 取得 */
  rows?: ArrayLike<HTMLElement>;
  rankList?: HTMLElement | null;
  actions?: HTMLElement | null;
  scheduler?: Partial<RevealScheduler>;
  document?: Document | null;
  /** 點擊快轉目標；預設 root */
  clickTarget?: HTMLElement | null;
  /** 鍵盤 OK 目標；預設 ownerDocument（document keydown） */
  keyTarget?: EventTarget | null;
  /** false = 唔自動掛 click / keydown 快轉 listener */
  autoBind?: boolean;
  /** false = 唔噴紙花；function = 自訂 launcher（測試用） */
  confetti?: false | ((container: HTMLElement, options: ConfettiOptions) => ConfettiController);
  labels?: Partial<RevealLabels>;
  /** 非冠軍列升起（第 2 幕）／冠軍列揭曉（第 4 幕）時逐隊回調（畀音效層用） */
  onRowReveal?: (team: RevealTeam, index: number) => void;
  onAct?: (act: RevealAct, plan: RevealPlan) => void;
  onDone?: (plan: RevealPlan) => void;
}

export interface RevealController {
  readonly plan: RevealPlan;
  readonly act: RevealAct;
  readonly done: boolean;
  /** 即時快轉到第 5 幕終局 */
  skip(): void;
  /** skip() 別名 */
  finish(): void;
  /** 清除所有 timers / RAF / listeners / 由模組建立嘅 DOM，還原 root class */
  destroy(): void;
}

export const REVEAL_TIMINGS = Object.freeze({
  act1: 0,
  act2: 1_100,
  act3: 4_300,
  act4: 5_900,
  act5: 7_900,
  end: 9_000,
});

const LABELS_ZH: RevealLabels = Object.freeze({
  statsTitle: "數據統計",
  mvpTitle: "MVP",
  champion: "冠軍",
  tieChampion: "並列冠軍",
  totalScore: "總分",
  correct: "答對",
  skipped: "跳過",
  fouls: "犯規",
  points: "分",
});

const LABELS_EN: RevealLabels = Object.freeze({
  statsTitle: "Match stats",
  mvpTitle: "MVP",
  champion: "Champion",
  tieChampion: "Co-champions",
  totalScore: "Total points",
  correct: "Correct",
  skipped: "Skipped",
  fouls: "Fouls",
  points: "pts",
});

export function revealLabels(lang: RevealLang = "zh", overrides: Partial<RevealLabels> = {}): RevealLabels {
  return { ...(lang === "en" ? LABELS_EN : LABELS_ZH), ...overrides };
}

function finiteStat(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** 純計算：排序、名次（同分並列）、冠軍、頒獎台資格、統計與 MVP。 */
export function buildRevealPlan(
  teams: readonly RevealTeamInput[],
  options: { reducedMotion?: boolean } = {},
): RevealPlan {
  const normalized = teams.map((team, index) => {
    const rawName = typeof team.name === "string" ? team.name.trim() : "";
    const rawId = typeof team.id === "string" ? team.id.trim() : "";
    const id = rawId || `team-${index + 1}`;
    const color = typeof team.color === "string" && team.color.trim() ? team.color.trim() : "#FFD24C";
    return {
      id,
      name: rawName || id,
      color,
      score: finiteStat(team.score),
      ok: finiteStat(team.ok),
      skip: finiteStat(team.skip),
      foul: finiteStat(team.foul),
      order: index,
    };
  }).sort((left, right) =>
    right.score - left.score || right.ok - left.ok || left.order - right.order);

  const ranked: RevealTeam[] = [];
  let rank = 0;
  let previousScore: number | null = null;
  normalized.forEach((team, index) => {
    if (previousScore === null || team.score !== previousScore) {
      rank = index + 1;
      previousScore = team.score;
    }
    ranked.push({
      id: team.id,
      name: team.name,
      color: team.color,
      score: team.score,
      ok: team.ok,
      skip: team.skip,
      foul: team.foul,
      rank,
      isChampion: rank === 1,
    });
  });

  const champions = ranked.filter((team) => team.isChampion);
  const hasTie = champions.length > 1;
  const skipPodium = ranked.length < 2;
  const topScore = ranked[0]?.score ?? 0;
  const mvpTeams = ranked.filter((team) => team.score === topScore);
  const stats: RevealStats = {
    teamCount: ranked.length,
    totalScore: ranked.reduce((sum, team) => sum + team.score, 0),
    totalOk: ranked.reduce((sum, team) => sum + team.ok, 0),
    totalSkip: ranked.reduce((sum, team) => sum + team.skip, 0),
    totalFoul: ranked.reduce((sum, team) => sum + team.foul, 0),
    championNames: champions.map((team) => team.name),
    mvpNames: mvpTeams.map((team) => team.name),
    mvpTeamIds: mvpTeams.map((team) => team.id),
    mvpScore: topScore,
  };

  return {
    teams: ranked,
    champions,
    hasTie,
    skipPodium,
    podium: !skipPodium && !hasTie,
    stats,
    reducedMotion: Boolean(options.reducedMotion),
  };
}

function resolveScheduler(input?: Partial<RevealScheduler>): RevealScheduler {
  const injected = input ?? {};
  const hasRaf = typeof requestAnimationFrame === "function";
  const hasCancelRaf = typeof cancelAnimationFrame === "function";
  return {
    setTimeout: injected.setTimeout ?? ((handler, ms) => setTimeout(handler, ms)),
    clearTimeout: injected.clearTimeout ?? ((id) => clearTimeout(id)),
    requestAnimationFrame: injected.requestAnimationFrame
      ?? (hasRaf ? (callback) => requestAnimationFrame(callback) : undefined),
    cancelAnimationFrame: injected.cancelAnimationFrame
      ?? (hasCancelRaf ? (id) => cancelAnimationFrame(id) : undefined),
    now: injected.now ?? (() => (
      typeof performance !== "undefined" && typeof performance.now === "function"
        ? performance.now()
        : Date.now()
    )),
  };
}

function joinNames(names: readonly string[], lang: RevealLang): string {
  const separator = lang === "en" ? ", " : "、";
  return names.join(separator);
}

function labelColon(lang: RevealLang): string {
  return lang === "en" ? ": " : "：";
}

function createEl(doc: Document | null, tag: string, className: string, text?: string): HTMLElement | null {
  if (!doc || typeof doc.createElement !== "function") {
    return null;
  }
  const node = doc.createElement(tag);
  node.className = className;
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function appendNode(parent: HTMLElement | null, child: HTMLElement | null): void {
  if (parent && child && typeof parent.appendChild === "function") {
    parent.appendChild(child);
  }
}

function removeNode(node: HTMLElement | null): void {
  if (!node) {
    return;
  }
  const parent = node.parentNode;
  if (parent && typeof parent.removeChild === "function") {
    parent.removeChild(node);
  } else if (typeof node.remove === "function") {
    node.remove();
  }
}

function buildSummary(
  doc: Document | null,
  plan: RevealPlan,
  labels: RevealLabels,
  lang: RevealLang,
): HTMLElement | null {
  const summary = createEl(doc, "div", "rv-summary");
  if (!summary) {
    return null;
  }
  summary.setAttribute("aria-hidden", "true");
  summary.setAttribute("aria-live", "polite");

  const statsCard = createEl(doc, "div", "rv-card rv-stats");
  if (statsCard) {
    appendNode(statsCard, createEl(doc, "div", "rv-card-kicker", labels.statsTitle));
    const championLabel = plan.hasTie ? labels.tieChampion : labels.champion;
    const championNames = plan.stats.championNames.length
      ? joinNames(plan.stats.championNames, lang)
      : "—";
    appendNode(
      statsCard,
      createEl(doc, "div", "rv-champion", `${championLabel}${labelColon(lang)}${championNames}`),
    );
    const grid = createEl(doc, "div", "rv-stats-grid");
    const statDefs: Array<[string, number]> = [
      [labels.totalScore, plan.stats.totalScore],
      [labels.correct, plan.stats.totalOk],
      [labels.skipped, plan.stats.totalSkip],
      [labels.fouls, plan.stats.totalFoul],
    ];
    for (const [label, value] of statDefs) {
      const item = createEl(doc, "div", "rv-stat");
      appendNode(item, createEl(doc, "b", "rv-stat-value", String(value)));
      appendNode(item, createEl(doc, "span", "rv-stat-label", label));
      appendNode(grid, item);
    }
    appendNode(statsCard, grid);
    appendNode(summary, statsCard);
  }

  const mvpCard = createEl(doc, "div", "rv-card rv-mvp");
  if (mvpCard) {
    if (plan.stats.mvpNames.length > 1) {
      mvpCard.classList.add("is-tie");
    }
    appendNode(mvpCard, createEl(doc, "div", "rv-card-kicker", labels.mvpTitle));
    appendNode(
      mvpCard,
      createEl(
        doc,
        "div",
        "rv-mvp-names",
        plan.stats.mvpNames.length ? joinNames(plan.stats.mvpNames, lang) : "—",
      ),
    );
    appendNode(mvpCard, createEl(doc, "div", "rv-mvp-score", `${plan.stats.mvpScore} ${labels.points}`));
    appendNode(summary, mvpCard);
  }
  return summary;
}

function confettiPalette(plan: RevealPlan): string[] {
  const base = ["#FFD24C", "#FFE57F", "#FFAA1D", "#FFF7DB", "#3898FF", "#38BDF8"];
  const teamColors = plan.teams.map((team) => team.color);
  return Array.from(new Set([...base, ...teamColors])).slice(0, 16);
}

/**
 * 在 `root`（通常係 `#v-result`）起動五幕結算儀式。
 * 回傳 controller：可用 `skip()` 快轉、`destroy()` 清理。
 */
export function startReveal(
  root: HTMLElement | null,
  teams: readonly RevealTeamInput[],
  options: RevealOptions = {},
): RevealController {
  const ownerDoc = options.document !== undefined
    ? options.document
    : (root?.ownerDocument ?? (typeof document !== "undefined" ? document : null));
  const view = ownerDoc?.defaultView ?? (typeof window !== "undefined" ? window : null);
  const reduced = options.reducedMotion ?? prefersReducedMotion(view);
  const plan = buildRevealPlan(teams, { reducedMotion: reduced });
  const lang = options.lang ?? "zh";
  const labels = revealLabels(lang, options.labels);
  const sched = resolveScheduler(options.scheduler);
  const liteMode = options.lite ?? isTvLite(ownerDoc);

  if (!root) {
    return {
      plan,
      act: 5,
      done: true,
      skip() {},
      finish() {},
      destroy() {},
    };
  }

  const clickTarget = options.clickTarget ?? root;
  const keyTarget = options.keyTarget ?? ownerDoc;
  const actions = options.actions !== undefined
    ? options.actions
    : (typeof root.querySelector === "function" ? root.querySelector<HTMLElement>(".result-actions") : null);
  const rankList = options.rankList !== undefined
    ? options.rankList
    : (typeof root.querySelector === "function" ? root.querySelector<HTMLElement>(".rank") : null);
  const domRows: HTMLElement[] = options.rows
    ? Array.from(options.rows)
    : (typeof root.querySelectorAll === "function" ? Array.from(root.querySelectorAll<HTMLElement>(".rk")) : []);
  const teamRows: Array<HTMLElement | null> = plan.teams.map((team, index) => {
    const matched = domRows.find((row) => row.dataset?.team === team.id);
    return matched ?? domRows[index] ?? null;
  });
  const championRows = plan.teams
    .map((team, index) => (team.isChampion ? teamRows[index] ?? null : null))
    .filter((row): row is HTMLElement => row !== null);

  const timerIds: number[] = [];
  const rafIds = new Set<number>();
  const crowns: HTMLElement[] = [];
  let curtain: HTMLElement | null = null;
  let aura: HTMLElement | null = null;
  let flash: HTMLElement | null = null;
  let summary: HTMLElement | null = null;
  let confetti: ConfettiController | null = null;
  let act: RevealAct = 1;
  let done = false;
  let destroyed = false;
  let burstDone = false;
  let listenersBound = false;

  const onRootClick = (event: Event): void => {
    const target = event.target as Element | null;
    if (target) {
      const tag = typeof target.tagName === "string" ? target.tagName.toLowerCase() : "";
      if (["button", "a", "input", "textarea", "select"].includes(tag)) {
        return;
      }
      if (typeof target.closest === "function" && target.closest("button,a,input,textarea,select")) {
        return;
      }
    }
    skipToEnd();
  };

  const onKeyDown = (event: Event): void => {
    const keyboard = event as KeyboardEvent;
    if (keyboard.key !== "Enter" && keyboard.key !== " " && keyboard.key !== "Spacebar") {
      return;
    }
    if (keyboard.repeat) {
      return;
    }
    if (typeof keyboard.preventDefault === "function") {
      keyboard.preventDefault();
    }
    skipToEnd();
  };

  function bindListeners(): void {
    if (listenersBound || options.autoBind === false) {
      return;
    }
    listenersBound = true;
    if (clickTarget && typeof clickTarget.addEventListener === "function") {
      clickTarget.addEventListener("click", onRootClick);
    }
    if (keyTarget && typeof keyTarget.addEventListener === "function") {
      keyTarget.addEventListener("keydown", onKeyDown);
    }
  }

  function detachListeners(): void {
    if (!listenersBound) {
      return;
    }
    listenersBound = false;
    if (clickTarget && typeof clickTarget.removeEventListener === "function") {
      clickTarget.removeEventListener("click", onRootClick);
    }
    if (keyTarget && typeof keyTarget.removeEventListener === "function") {
      keyTarget.removeEventListener("keydown", onKeyDown);
    }
  }

  function later(ms: number, callback: () => void): void {
    const id = sched.setTimeout(() => {
      if (destroyed || done) {
        return;
      }
      callback();
    }, ms);
    timerIds.push(id);
  }

  function clearTimers(): void {
    for (const id of timerIds) {
      sched.clearTimeout(id);
    }
    timerIds.length = 0;
  }

  function cancelRafs(): void {
    for (const id of rafIds) {
      sched.cancelAnimationFrame?.(id);
    }
    rafIds.clear();
  }

  function setAct(next: RevealAct): void {
    act = next;
    root!.setAttribute("data-rv-act", String(next));
  }

  function notifyAct(next: RevealAct): void {
    options.onAct?.(next, plan);
  }

  function scoreOf(row: HTMLElement | null): HTMLElement | null {
    if (!row || typeof row.querySelector !== "function") {
      return null;
    }
    return row.querySelector<HTMLElement>(".pt");
  }

  function countScore(row: HTMLElement | null, to: number, durationMs: number): void {
    const score = scoreOf(row);
    if (!score) {
      return;
    }
    if (plan.reducedMotion || !sched.requestAnimationFrame) {
      score.textContent = String(to);
      return;
    }
    const raf = sched.requestAnimationFrame;
    const start = sched.now?.() ?? 0;
    const tick = (time: number): void => {
      if (destroyed || done) {
        return;
      }
      const elapsed = Math.max(0, time - start);
      const progress = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      score.textContent = String(Math.round(to * eased));
      if (progress < 1) {
        const nextId = raf(tick);
        rafIds.add(nextId);
      }
    };
    const firstId = raf(tick);
    rafIds.add(firstId);
  }

  function ensureCrowns(): void {
    if (!ownerDoc) {
      return;
    }
    for (const row of championRows) {
      if (crowns.some((crown) => crown.parentNode === row)) {
        continue;
      }
      const crown = createEl(ownerDoc, "span", "rv-crown");
      if (!crown) {
        continue;
      }
      crown.setAttribute("aria-hidden", "true");
      appendNode(row, crown);
      crowns.push(crown);
    }
  }

  function ensureSummary(): HTMLElement | null {
    if (summary) {
      return summary;
    }
    summary = buildSummary(ownerDoc, plan, labels, lang);
    appendNode(root!, summary);
    return summary;
  }

  function showSummary(): void {
    const node = ensureSummary();
    if (node) {
      node.classList.add("on");
      node.setAttribute("aria-hidden", "false");
    }
    if (actions && actions.classList) {
      actions.classList.add("on");
    }
  }

  function launchBurst(): void {
    if (burstDone || plan.reducedMotion) {
      return;
    }
    burstDone = true;
    const launcher = options.confetti === false ? null : (options.confetti ?? launchConfetti);
    if (!launcher) {
      return;
    }
    try {
      confetti = launcher(root!, {
        colors: confettiPalette(plan),
        lite: liteMode,
        reducedMotion: false,
        scheduler: options.scheduler,
      });
    } catch {
      confetti = null;
    }
  }

  function applyFinalRows(): void {
    for (const row of teamRows) {
      if (!row) {
        continue;
      }
      row.classList.remove("charging", "rv-charging", "rv-jump", "rv-rise-in");
      row.classList.add("in");
    }
    for (const row of championRows) {
      row.classList.add("is-champ", "flipped", "rv-revealed", "rv-ascend");
    }
    ensureCrowns();
    plan.teams.forEach((team, index) => {
      const score = scoreOf(teamRows[index] ?? null);
      if (score) {
        score.textContent = String(team.score);
      }
    });
  }

  function markDone(): void {
    if (done) {
      return;
    }
    done = true;
    clearTimers();
    cancelRafs();
    detachListeners();
    options.onDone?.(plan);
  }

  function skipToEnd(): void {
    if (done || destroyed) {
      return;
    }
    clearTimers();
    cancelRafs();
    root!.classList.remove("rv-suspense", "rv-burst", "rv-shake");
    flash?.classList.remove("on");
    root!.classList.add("rv-finale");
    applyFinalRows();
    showSummary();
    launchBurst();
    if (act !== 5) {
      setAct(5);
      notifyAct(5);
    } else {
      root!.setAttribute("data-rv-act", "5");
    }
    markDone();
  }

  function enterAct3(): void {
    if (destroyed || done) {
      return;
    }
    root!.classList.add("rv-suspense");
    for (const row of championRows) {
      row.classList.add("is-champ", "charging", "rv-charging");
    }
    setAct(3);
    notifyAct(3);
  }

  function enterAct4(): void {
    if (destroyed || done) {
      return;
    }
    root!.classList.remove("rv-suspense");
    root!.classList.add("rv-burst", "rv-shake");
    flash?.classList.add("on");
    for (const row of championRows) {
      row.classList.remove("charging", "rv-charging");
      row.classList.add("flipped", "in", "rv-revealed", "rv-ascend", "rv-jump");
    }
    ensureCrowns();
    plan.teams.forEach((team, index) => {
      if (team.isChampion) {
        countScore(teamRows[index] ?? null, team.score, 720);
        options.onRowReveal?.(team, index);
      }
    });
    setAct(4);
    launchBurst();
    notifyAct(4);
  }

  function enterAct5(): void {
    if (destroyed || done) {
      return;
    }
    root!.classList.remove("rv-suspense", "rv-burst", "rv-shake");
    flash?.classList.remove("on");
    root!.classList.add("rv-finale");
    applyFinalRows();
    showSummary();
    setAct(5);
    notifyAct(5);
  }

  // ── 建立舞台圖層與重設狀態 ───────────────────────────────
  root.classList.remove(
    "rv-finale", "rv-suspense", "rv-burst", "rv-shake",
    "rv-reduced", "rv-tie", "rv-solo", "rv-podium",
  );
  root.classList.add("rv-ritual");
  if (plan.reducedMotion) {
    root.classList.add("rv-reduced");
  }
  if (plan.hasTie) {
    root.classList.add("rv-tie");
  }
  if (plan.skipPodium) {
    root.classList.add("rv-solo");
  }
  if (plan.podium) {
    root.classList.add("rv-podium");
  }
  if (rankList) {
    rankList.classList.toggle("podium", plan.podium);
    if (rankList.dataset) {
      rankList.dataset.count = String(plan.teams.length);
    }
  }

  for (const row of teamRows) {
    if (!row) {
      continue;
    }
    row.classList.remove(
      "in", "charging", "is-champ", "flipped",
      "rv-charging", "rv-revealed", "rv-ascend", "rv-jump", "rv-rise-in",
    );
  }
  for (const row of championRows) {
    row.classList.add("is-champ");
  }

  if (!plan.reducedMotion) {
    aura = createEl(ownerDoc, "div", "rv-aura");
    if (aura) {
      aura.setAttribute("aria-hidden", "true");
      appendNode(root, aura);
    }
    curtain = createEl(ownerDoc, "div", "rv-curtain");
    if (curtain) {
      curtain.setAttribute("aria-hidden", "true");
      appendNode(curtain, createEl(ownerDoc, "div", "rv-spotlight"));
      appendNode(root, curtain);
    }
    flash = createEl(ownerDoc, "div", "rv-flash");
    if (flash) {
      flash.setAttribute("aria-hidden", "true");
      appendNode(root, flash);
    }
    for (const row of teamRows) {
      const score = scoreOf(row);
      if (score) {
        score.textContent = "0";
      }
    }
  }

  // ── reduced-motion：直接最終定格 ─────────────────────────
  if (plan.reducedMotion) {
    root.classList.add("rv-finale");
    applyFinalRows();
    showSummary();
    setAct(5);
    notifyAct(5);
    markDone();
    return {
      plan,
      get act(): RevealAct {
        return act;
      },
      get done(): boolean {
        return done;
      },
      skip() {},
      finish() {},
      destroy,
    };
  }

  // ── 正常時間線：第 1 幕 ─────────────────────────────────
  setAct(1);
  notifyAct(1);
  bindListeners();

  later(REVEAL_TIMINGS.act2 - REVEAL_TIMINGS.act1, () => {
    setAct(2);
    notifyAct(2);
  });

  const nonChampions = plan.teams
    .map((team, index) => ({ team, index, row: teamRows[index] ?? null }))
    .filter(({ team }) => !team.isChampion);
  if (nonChampions.length > 0) {
    const step = Math.min(420, Math.max(160, Math.floor(2500 / nonChampions.length)));
    let order = 0;
    for (let index = nonChampions.length - 1; index >= 0; index -= 1) {
      const entry = nonChampions[index]!;
      const at = REVEAL_TIMINGS.act2 + 60 + order * step;
      order += 1;
      later(at, () => {
        if (!entry.row) {
          return;
        }
        entry.row.classList.add("in", "rv-rise-in");
        countScore(entry.row, entry.team.score, 650);
        options.onRowReveal?.(entry.team, entry.index);
      });
    }
  }

  later(REVEAL_TIMINGS.act3, enterAct3);
  later(REVEAL_TIMINGS.act4, enterAct4);
  later(REVEAL_TIMINGS.act5, enterAct5);
  later(REVEAL_TIMINGS.end, markDone);

  function destroy(): void {
    if (destroyed) {
      return;
    }
    destroyed = true;
    clearTimers();
    cancelRafs();
    detachListeners();
    if (confetti) {
      try {
        confetti.stop();
      } catch {
        // 清理失敗唔影響離開結果頁。
      }
      confetti = null;
    }
    for (const node of [summary, ...crowns, aura, curtain, flash]) {
      removeNode(node);
    }
    summary = null;
    crowns.length = 0;
    aura = null;
    curtain = null;
    flash = null;
    root!.classList.remove(
      "rv-ritual", "rv-finale", "rv-suspense", "rv-burst", "rv-shake",
      "rv-reduced", "rv-tie", "rv-solo", "rv-podium",
    );
    root!.removeAttribute("data-rv-act");
    for (const row of teamRows) {
      if (!row) {
        continue;
      }
      row.classList.remove(
        "in", "charging", "is-champ", "flipped",
        "rv-charging", "rv-revealed", "rv-ascend", "rv-jump", "rv-rise-in",
      );
    }
    if (rankList) {
      rankList.classList.remove("podium");
    }
    if (actions) {
      actions.classList.remove("on");
    }
  }

  return {
    plan,
    get act(): RevealAct {
      return act;
    },
    get done(): boolean {
      return done;
    },
    skip: skipToEnd,
    finish: skipToEnd,
    destroy,
  };
}
