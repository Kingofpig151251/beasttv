import assert from "node:assert/strict";
import { test } from "node:test";

import {
  CONFETTI_DEFAULT_COUNT,
  CONFETTI_DURATION_MS,
  CONFETTI_LITE_COUNT,
  isTvLite,
  launchConfetti,
  prefersReducedMotion,
} from "../src/shared/confetti.ts";
import {
  REVEAL_TIMINGS,
  buildRevealPlan,
  revealLabels,
  startReveal,
} from "../src/features/result/reveal.ts";

/* ---------------- 極簡 DOM / Canvas / Scheduler 測試替身 ---------------- */

class FakeClassList {
  constructor() {
    this.items = new Set();
  }
  add(...names) {
    for (const name of names) {
      if (name) this.items.add(name);
    }
  }
  remove(...names) {
    for (const name of names) this.items.delete(name);
  }
  contains(name) {
    return this.items.has(name);
  }
  toggle(name, force) {
    if (force === undefined) {
      if (this.items.has(name)) {
        this.items.delete(name);
        return false;
      }
      this.items.add(name);
      return true;
    }
    if (force) {
      this.items.add(name);
      return true;
    }
    this.items.delete(name);
    return false;
  }
  toString() {
    return [...this.items].join(" ");
  }
}

function makeContext() {
  const calls = [];
  return {
    calls,
    globalAlpha: 1,
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    lineCap: "butt",
    save() { calls.push(["save"]); },
    restore() { calls.push(["restore"]); },
    translate(x, y) { calls.push(["translate", x, y]); },
    rotate(angle) { calls.push(["rotate", angle]); },
    scale(x, y) { calls.push(["scale", x, y]); },
    clearRect(x, y, w, h) { calls.push(["clearRect", x, y, w, h]); },
    fillRect(x, y, w, h) { calls.push(["fillRect", x, y, w, h]); },
    beginPath() { calls.push(["beginPath"]); },
    moveTo(x, y) { calls.push(["moveTo", x, y]); },
    quadraticCurveTo(cpx, cpy, x, y) { calls.push(["quadraticCurveTo", cpx, cpy, x, y]); },
    ellipse(x, y, rx, ry) { calls.push(["ellipse", x, y, rx, ry]); },
    fill() { calls.push(["fill"]); },
    stroke() { calls.push(["stroke"]); },
    setTransform(...args) { calls.push(["setTransform", ...args]); },
  };
}

function matchesSelector(element, selector) {
  const trimmed = selector.trim();
  if (trimmed.startsWith(".")) {
    return element.classList.contains(trimmed.slice(1));
  }
  return element.tagName.toLowerCase() === trimmed.toLowerCase();
}

class FakeElement {
  constructor(doc, tagName = "div") {
    this.ownerDocument = doc;
    this.tagName = tagName.toUpperCase();
    this.classList = new FakeClassList();
    this.style = {};
    this.dataset = {};
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this.textContent = "";
    this.listeners = new Map();
  }
  get className() {
    return this.classList.toString();
  }
  set className(value) {
    this.classList.items = new Set(String(value).split(/\s+/).filter(Boolean));
  }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }
  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }
  removeAttribute(name) {
    this.attributes.delete(name);
  }
  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index >= 0) this.children.splice(index, 1);
    child.parentNode = null;
    return child;
  }
  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }
  addEventListener(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(handler);
  }
  removeEventListener(type, handler) {
    this.listeners.get(type)?.delete(handler);
  }
  dispatch(type, event = {}) {
    for (const handler of [...(this.listeners.get(type) ?? [])]) handler(event);
  }
  listenerCount(type) {
    return this.listeners.get(type)?.size ?? 0;
  }
  closest(selector) {
    const tokens = selector.split(",").map((token) => token.trim());
    const matches = (node) => tokens.some((token) =>
      token === node.tagName.toLowerCase() ||
      (token.startsWith(".") && node.classList.contains(token.slice(1))));
    if (matches(this)) return this;
    let current = this.parentNode;
    while (current) {
      if (matches(current)) return current;
      current = current.parentNode;
    }
    return null;
  }
  querySelectorAll(selector) {
    const results = [];
    const visit = (node) => {
      for (const child of node.children) {
        if (matchesSelector(child, selector)) results.push(child);
        visit(child);
      }
    };
    visit(this);
    return results;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  getBoundingClientRect() {
    return { width: 640, height: 360, top: 0, left: 0, right: 640, bottom: 360 };
  }
}

class FakeCanvas extends FakeElement {
  constructor(doc) {
    super(doc, "canvas");
    this.width = 300;
    this.height = 150;
    this.context = null;
  }
  getContext(kind) {
    if (kind !== "2d") return null;
    this.context ??= makeContext();
    return this.context;
  }
}

class FakeDocument {
  constructor() {
    this.documentElement = new FakeElement(this, "html");
    this.body = new FakeElement(this, "body");
    this.defaultView = null;
    this.listeners = new Map();
  }
  createElement(tagName) {
    if (String(tagName).toLowerCase() === "canvas") return new FakeCanvas(this);
    return new FakeElement(this, tagName);
  }
  addEventListener(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(handler);
  }
  removeEventListener(type, handler) {
    this.listeners.get(type)?.delete(handler);
  }
  dispatch(type, event = {}) {
    for (const handler of [...(this.listeners.get(type) ?? [])]) handler(event);
  }
  listenerCount(type) {
    return this.listeners.get(type)?.size ?? 0;
  }
}

function createView({ reducedMotion = false, tvLite = false } = {}) {
  const doc = new FakeDocument();
  doc.defaultView = {
    devicePixelRatio: 2,
    matchMedia(query) {
      return { matches: query.includes("prefers-reduced-motion") ? reducedMotion : false };
    },
  };
  if (tvLite) doc.documentElement.classList.add("tv-lite");
  return { doc, view: doc.defaultView };
}

function createClock() {
  let now = 0;
  let sequence = 1;
  const timers = new Map();
  const rafs = new Map();

  function advanceTo(target) {
    let guard = 0;
    while (now < target) {
      if ((guard += 1) > 100_000) throw new Error("fake clock runaway");
      let timerId = null;
      let timerAt = Infinity;
      for (const [id, timer] of timers) {
        if (timer.at <= target && timer.at < timerAt) {
          timerAt = timer.at;
          timerId = id;
        }
      }
      const frameAt = Math.floor(now / 16 + 1) * 16;
      if (timerId !== null && timerAt <= Math.min(frameAt, target)) {
        now = Math.max(now, timerAt);
        const timer = timers.get(timerId);
        timers.delete(timerId);
        timer.handler();
      } else if (frameAt <= target) {
        now = frameAt;
        if (rafs.size > 0) {
          const callbacks = [...rafs.values()];
          rafs.clear();
          for (const callback of callbacks) callback(now);
        }
      } else {
        now = target;
      }
    }
    if (now < target) now = target;
  }

  return {
    now: () => now,
    setTimeout(handler, ms) {
      const id = sequence++;
      timers.set(id, { at: now + Math.max(0, Number(ms) || 0), handler });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    requestAnimationFrame(callback) {
      const id = sequence++;
      rafs.set(id, callback);
      return id;
    },
    cancelAnimationFrame(id) {
      rafs.delete(id);
    },
    pendingTimers: () => timers.size,
    pendingRafs: () => rafs.size,
    advance(ms) {
      advanceTo(now + ms);
    },
    advanceTo,
  };
}

function seeded(seed = 123456789) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function setupConfettiContainer({ width = 640, height = 360, ...viewOptions } = {}) {
  const { doc, view } = createView(viewOptions);
  const container = new FakeElement(doc, "section");
  container.getBoundingClientRect = () => ({ width, height, top: 0, left: 0, right: width, bottom: height });
  container.clientWidth = width;
  container.clientHeight = height;
  return { doc, view, container };
}

function createConfettiStub() {
  const calls = [];
  let stopped = 0;
  const launcher = (container, options) => {
    calls.push({ container, options });
    const controller = {
      canvas: null,
      count: options.lite ? CONFETTI_LITE_COUNT : CONFETTI_DEFAULT_COUNT,
      running: true,
      stop() {
        stopped += 1;
        controller.running = false;
      },
    };
    return controller;
  };
  return {
    launcher,
    calls,
    get stopped() {
      return stopped;
    },
  };
}

function setupRevealFixture(teams, viewOptions = {}) {
  const { doc, view } = createView(viewOptions);
  const root = new FakeElement(doc, "section");
  root.id = "v-result";
  const rankList = new FakeElement(doc, "div");
  rankList.className = "rank";
  root.appendChild(rankList);
  const rows = [];
  for (const team of teams) {
    const row = new FakeElement(doc, "div");
    row.className = "rk";
    row.dataset.team = team.id ?? "";
    const score = new FakeElement(doc, "span");
    score.className = "pt";
    row.appendChild(score);
    rankList.appendChild(row);
    rows.push(row);
  }
  const actions = new FakeElement(doc, "div");
  actions.className = "result-actions";
  root.appendChild(actions);
  return { doc, view, root, rankList, rows, actions };
}

function allText(node) {
  const parts = [];
  if (node.textContent) parts.push(node.textContent);
  for (const child of node.children) parts.push(allText(child));
  return parts.join(" ");
}

const THREE_TEAMS = [
  { id: "a", name: "甲隊", color: "#3898FF", score: 12, ok: 5, skip: 0, foul: 1 },
  { id: "b", name: "乙隊", color: "#2EE06E", score: 8, ok: 3, skip: 1, foul: 0 },
  { id: "c", name: "丙隊", color: "#FFAA1D", score: 3, ok: 1, skip: 2, foul: 2 },
];

/* ---------------- src/confetti.ts ---------------- */

test("Confetti：reduced-motion 降級唔建立 canvas、唔噴粒子", () => {
  const { doc, container } = setupConfettiContainer({ reducedMotion: true });
  const controller = launchConfetti(container);
  assert.equal(controller.running, false);
  assert.equal(controller.count, 0);
  assert.equal(controller.canvas, null);
  assert.equal(container.children.length, 0);
  controller.stop();
  assert.equal(prefersReducedMotion(doc.defaultView), true);
  assert.equal(isTvLite(doc), false);

  const second = setupConfettiContainer({ reducedMotion: false });
  const explicit = launchConfetti(second.container, { reducedMotion: true });
  assert.equal(explicit.count, 0);
  assert.equal(second.container.children.length, 0);
  assert.equal(prefersReducedMotion(second.doc.defaultView), false);
});

test("Confetti：預設 150 粒、tv-lite 50 粒、自訂 count／色盤與粒子種類", () => {
  const first = setupConfettiContainer();
  const clock = createClock();
  const defaultRun = launchConfetti(first.container, { scheduler: clock, random: seeded() });
  assert.equal(defaultRun.count, CONFETTI_DEFAULT_COUNT);
  assert.equal(defaultRun.running, true);
  assert.equal(first.container.children.length, 1);
  assert.equal(defaultRun.canvas.parentNode, first.container);
  assert.equal(defaultRun.canvas.getAttribute("aria-hidden"), "true");
  assert.equal(defaultRun.canvas.style.pointerEvents, "none");
  assert.equal(defaultRun.canvas.width, 1280);
  assert.equal(defaultRun.canvas.height, 720);
  clock.advance(32);
  const ctx = defaultRun.canvas.getContext("2d");
  assert.ok(ctx.calls.some((call) => call[0] === "setTransform" && call[1] === 2));
  assert.ok(ctx.calls.some((call) => call[0] === "clearRect"));
  assert.ok(ctx.calls.some((call) => call[0] === "fillRect"));
  assert.ok(ctx.calls.some((call) => call[0] === "ellipse"));
  assert.ok(ctx.calls.some((call) => call[0] === "quadraticCurveTo"));
  defaultRun.stop();

  const lite = setupConfettiContainer();
  const liteRun = launchConfetti(lite.container, { scheduler: createClock(), lite: true, random: () => 0.5 });
  assert.equal(liteRun.count, CONFETTI_LITE_COUNT);
  assert.equal(liteRun.count, 50);
  liteRun.stop();

  const autoLite = setupConfettiContainer({ tvLite: true });
  assert.equal(isTvLite(autoLite.doc), true);
  const autoRun = launchConfetti(autoLite.container, {
    scheduler: createClock(),
    colors: ["#123456"],
    count: 7,
    dpr: 1,
  });
  assert.equal(autoRun.count, 7);
  assert.equal(autoRun.canvas.width, 640);
  autoRun.stop();

  const custom = setupConfettiContainer();
  const customRun = launchConfetti(custom.container, {
    scheduler: createClock(),
    count: 1,
    random: () => 0.9,
    colors: ["#123456"],
  });
  assert.equal(customRun.count, 1);
  customRun.stop();
});

test("Confetti：null container／count 0／無 2D context 安全返回 no-op", () => {
  const empty = launchConfetti(null);
  assert.equal(empty.running, false);
  assert.equal(empty.count, 0);
  assert.equal(empty.canvas, null);
  empty.stop();

  const { doc, container } = setupConfettiContainer();
  const zero = launchConfetti(container, { count: 0 });
  assert.equal(zero.running, false);
  assert.equal(zero.count, 0);
  assert.equal(container.children.length, 0);

  const originalCreate = doc.createElement.bind(doc);
  doc.createElement = (tag) => {
    if (String(tag).toLowerCase() === "canvas") {
      const canvas = new FakeElement(doc, "canvas");
      canvas.getContext = () => null;
      return canvas;
    }
    return originalCreate(tag);
  };
  const noContext = launchConfetti(container);
  assert.equal(noContext.running, false);
  assert.equal(noContext.count, 0);
  assert.equal(container.children.length, 0);
});

test("Confetti：3 秒後自動停止、清空並移除 canvas；手動 stop 可重複呼叫", () => {
  const { container } = setupConfettiContainer();
  const clock = createClock();
  const controller = launchConfetti(container, { scheduler: clock, random: seeded() });
  const canvas = controller.canvas;
  assert.equal(controller.running, true);
  assert.equal(container.children.length, 1);
  assert.equal(clock.pendingTimers(), 1);
  clock.advance(32);
  const ctx = canvas.getContext("2d");
  const drawCalls = () => ctx.calls.filter((call) =>
    call[0] === "fillRect" || call[0] === "ellipse" || call[0] === "quadraticCurveTo").length;
  assert.ok(drawCalls() > 0);
  clock.advance(CONFETTI_DURATION_MS - 48);
  assert.equal(controller.running, true);
  const beforeAutoStop = drawCalls();
  clock.advance(16);
  assert.equal(controller.running, false);
  assert.equal(container.children.length, 0);
  assert.equal(canvas.parentNode, null);
  assert.equal(ctx.calls.at(-1)[0], "clearRect");
  assert.ok(drawCalls() >= beforeAutoStop);
  assert.equal(clock.pendingTimers(), 0);
  assert.equal(clock.pendingRafs(), 0);
  controller.stop();
  assert.equal(controller.running, false);
  assert.equal(clock.pendingTimers(), 0);

  const manual = setupConfettiContainer();
  const manualRun = launchConfetti(manual.container, { scheduler: createClock() });
  manualRun.stop();
  manualRun.stop();
  assert.equal(manualRun.running, false);
  assert.equal(manual.container.children.length, 0);
});

/* ---------------- src/reveal.ts：純計算 ---------------- */

test("buildRevealPlan：排序、平手並列冠軍、MVP、單隊跳過頒獎台與統計", () => {
  const plan = buildRevealPlan([
    { id: "c", name: "阿丙", color: "#2EE06E", score: 7, ok: 3, skip: 1, foul: 0 },
    { id: "a", name: "阿甲", color: "#3898FF", score: 10, ok: 4, skip: 0, foul: 1 },
    { id: "d", name: "阿丁", score: 2, ok: 1, skip: 2, foul: 3 },
    { id: "b", name: "阿乙", score: 7, ok: 4, skip: 0, foul: 2 },
  ]);
  assert.deepEqual(plan.teams.map((team) => [team.id, team.rank]), [
    ["a", 1],
    ["b", 2],
    ["c", 2],
    ["d", 4],
  ]);
  assert.equal(plan.hasTie, false);
  assert.equal(plan.podium, true);
  assert.equal(plan.skipPodium, false);
  assert.deepEqual(plan.champions.map((team) => team.id), ["a"]);
  assert.deepEqual(plan.stats, {
    teamCount: 4,
    totalScore: 26,
    totalOk: 12,
    totalSkip: 3,
    totalFoul: 6,
    championNames: ["阿甲"],
    mvpNames: ["阿甲"],
    mvpTeamIds: ["a"],
    mvpScore: 10,
  });

  const tie = buildRevealPlan([
    { id: "x", name: "X 隊", score: 5 },
    { id: "y", name: "Y 隊", score: 5 },
  ]);
  assert.equal(tie.hasTie, true);
  assert.equal(tie.podium, false);
  assert.equal(tie.skipPodium, false);
  assert.deepEqual(tie.champions.map((team) => team.id), ["x", "y"]);
  assert.deepEqual(tie.teams.map((team) => team.rank), [1, 1]);
  assert.deepEqual(tie.stats.mvpTeamIds, ["x", "y"]);
  assert.deepEqual(tie.stats.championNames, ["X 隊", "Y 隊"]);

  const solo = buildRevealPlan([{ name: "獨行俠", score: 0 }]);
  assert.equal(solo.skipPodium, true);
  assert.equal(solo.podium, false);
  assert.equal(solo.hasTie, false);
  assert.equal(solo.champions.length, 1);
  assert.equal(solo.teams[0].id, "team-1");
  assert.equal(solo.stats.mvpNames[0], "獨行俠");

  const empty = buildRevealPlan([]);
  assert.equal(empty.stats.teamCount, 0);
  assert.equal(empty.skipPodium, true);
  assert.equal(empty.podium, false);
  assert.deepEqual(empty.champions, []);
  assert.equal(empty.stats.mvpScore, 0);

  assert.equal(revealLabels("zh").statsTitle, "數據統計");
  assert.equal(revealLabels("en").statsTitle, "Match stats");
  assert.equal(revealLabels("en", { mvpTitle: "Star" }).mvpTitle, "Star");
});

/* ---------------- src/reveal.ts：五幕時間線 ---------------- */

test("startReveal：null root 安全回傳已完成 no-op controller", () => {
  const controller = startReveal(null, THREE_TEAMS);
  assert.equal(controller.done, true);
  assert.equal(controller.act, 5);
  assert.equal(controller.plan.champions.length, 1);
  controller.skip();
  controller.finish();
  controller.destroy();
  assert.equal(controller.done, true);
});

test("startReveal：五幕時間線、由後往前升台、分數滾動、爆發與統計 MVP 定格", () => {
  assert.ok(REVEAL_TIMINGS.end >= 8_000 && REVEAL_TIMINGS.end <= 10_000);
  assert.ok(REVEAL_TIMINGS.act2 < REVEAL_TIMINGS.act3);
  assert.ok(REVEAL_TIMINGS.act3 < REVEAL_TIMINGS.act4);
  assert.ok(REVEAL_TIMINGS.act4 < REVEAL_TIMINGS.act5);
  assert.ok(REVEAL_TIMINGS.act5 < REVEAL_TIMINGS.end);

  const { doc, root, rankList, rows, actions } = setupRevealFixture(THREE_TEAMS);
  const clock = createClock();
  const confetti = createConfettiStub();
  const acts = [];
  const dones = [];
  const revealed = [];
  const controller = startReveal(root, THREE_TEAMS, {
    scheduler: clock,
    confetti: confetti.launcher,
    rows,
    rankList,
    actions,
    document: doc,
    onRowReveal: (team, index) => revealed.push([team.id, index]),
    onAct: (act) => acts.push(act),
    onDone: (plan) => dones.push(plan),
  });

  assert.equal(controller.act, 1);
  assert.equal(controller.done, false);
  assert.deepEqual(acts, [1]);
  assert.equal(root.classList.contains("rv-ritual"), true);
  assert.equal(root.classList.contains("rv-podium"), true);
  assert.equal(root.getAttribute("data-rv-act"), "1");
  assert.equal(rankList.classList.contains("podium"), true);
  assert.ok(root.querySelector(".rv-curtain"));
  assert.ok(root.querySelector(".rv-aura"));
  assert.ok(root.querySelector(".rv-flash"));
  assert.equal(actions.classList.contains("on"), false);
  assert.deepEqual(rows.map((row) => row.classList.contains("in")), [false, false, false]);
  assert.equal(rows[0].classList.contains("is-champ"), true);
  assert.equal(rows[1].classList.contains("is-champ"), false);
  assert.deepEqual(rows.map((row) => row.querySelector(".pt").textContent), ["0", "0", "0"]);
  assert.equal(root.listenerCount("click"), 1);
  assert.equal(doc.listenerCount("keydown"), 1);

  clock.advance(1_200);
  assert.equal(controller.act, 2);
  assert.deepEqual(acts, [1, 2]);
  assert.deepEqual(revealed, [["c", 2]]);
  // 丙隊（第 3 名）先升台；乙隊（第 2 名）要遲一步
  assert.equal(rows[2].classList.contains("in"), true);
  assert.equal(rows[2].classList.contains("rv-rise-in"), true);
  assert.equal(rows[1].classList.contains("in"), false);

  clock.advance(200); // t = 1400：丙隊分數滾動中（0 < 分 < 3）
  const cProgress = Number(rows[2].querySelector(".pt").textContent);
  assert.ok(cProgress > 0 && cProgress < 3, `丙隊滾動分數=${cProgress}`);
  assert.equal(rows[1].classList.contains("in"), false);

  clock.advance(300); // t = 1700：乙隊已升台並開始滾動
  assert.equal(rows[1].classList.contains("in"), true);
  assert.ok(Number(rows[1].querySelector(".pt").textContent) > 0);

  clock.advance(800); // t = 2500：兩隊滾動完畢，冠軍仲未揭曉
  assert.equal(rows[2].querySelector(".pt").textContent, "3");
  assert.equal(rows[1].querySelector(".pt").textContent, "8");
  assert.equal(rows[0].querySelector(".pt").textContent, "0");
  assert.equal(acts.includes(3), false);
  assert.equal(confetti.calls.length, 0);
  assert.deepEqual(revealed, [["c", 2], ["b", 1]]);

  clock.advance(1_900); // t = 4400：第 3 幕冠軍懸念
  assert.equal(controller.act, 3);
  assert.deepEqual(acts, [1, 2, 3]);
  assert.equal(root.classList.contains("rv-suspense"), true);
  assert.equal(rows[0].classList.contains("charging"), true);
  assert.equal(rows[0].classList.contains("rv-charging"), true);
  assert.equal(rows[0].querySelector(".pt").textContent, "0");
  assert.equal(confetti.calls.length, 0);

  clock.advance(1_700); // t = 6100：第 4 幕爆發
  assert.equal(controller.act, 4);
  assert.deepEqual(acts, [1, 2, 3, 4]);
  assert.equal(root.classList.contains("rv-burst"), true);
  assert.equal(root.classList.contains("rv-shake"), true);
  assert.equal(root.classList.contains("rv-suspense"), false);
  assert.equal(rows[0].classList.contains("charging"), false);
  assert.equal(rows[0].classList.contains("rv-charging"), false);
  assert.equal(rows[0].classList.contains("flipped"), true);
  assert.equal(rows[0].classList.contains("rv-revealed"), true);
  assert.equal(rows[0].classList.contains("rv-ascend"), true);
  assert.equal(rows[0].classList.contains("rv-jump"), true);
  assert.ok(rows[0].querySelector(".rv-crown"));
  const champProgress = Number(rows[0].querySelector(".pt").textContent);
  assert.ok(champProgress > 0 && champProgress < 12, `冠軍滾動分數=${champProgress}`);
  assert.equal(confetti.calls.length, 1);
  assert.equal(confetti.calls[0].container, root);
  assert.equal(confetti.calls[0].options.lite, false);
  assert.equal(confetti.calls[0].options.reducedMotion, false);
  assert.equal(confetti.calls[0].options.scheduler, clock);
  assert.ok(confetti.calls[0].options.colors.includes("#3898FF"));
  assert.ok(confetti.calls[0].options.colors.includes("#FFD24C"));
  assert.deepEqual(revealed, [["c", 2], ["b", 1], ["a", 0]]);

  clock.advance(900); // t = 7000：冠軍分數滾完
  assert.equal(rows[0].querySelector(".pt").textContent, "12");

  clock.advance(1_000); // t = 8000：第 5 幕數據統計 + MVP 小卡
  assert.equal(controller.act, 5);
  assert.deepEqual(acts, [1, 2, 3, 4, 5]);
  assert.equal(root.classList.contains("rv-finale"), true);
  assert.equal(root.classList.contains("rv-burst"), false);
  assert.equal(root.classList.contains("rv-shake"), false);
  assert.equal(actions.classList.contains("on"), true);
  const summary = root.querySelector(".rv-summary");
  assert.ok(summary);
  assert.equal(summary.classList.contains("on"), true);
  assert.equal(summary.getAttribute("aria-hidden"), "false");
  const summaryText = allText(summary);
  assert.match(summaryText, /數據統計/);
  assert.match(summaryText, /冠軍：甲隊/);
  assert.match(summaryText, /23 總分/);
  assert.match(summaryText, /9 答對/);
  assert.match(summaryText, /3 跳過/);
  assert.match(summaryText, /3 犯規/);
  assert.match(summaryText, /MVP 甲隊 12 分/);

  clock.advance(1_000); // t = 9000：時間線完結
  assert.equal(controller.done, true);
  assert.equal(dones.length, 1);
  assert.equal(dones[0], controller.plan);
  assert.equal(root.listenerCount("click"), 0);
  assert.equal(doc.listenerCount("keydown"), 0);
});

/* ---------------- 快轉 / OK / 點擊 ---------------- */

test("startReveal：skip() 隨時快轉到第 5 幕、清 timers、只噴一次紙花", () => {
  const { doc, root, rankList, rows, actions } = setupRevealFixture(THREE_TEAMS);
  const clock = createClock();
  const confetti = createConfettiStub();
  const acts = [];
  let doneCount = 0;
  const controller = startReveal(root, THREE_TEAMS, {
    scheduler: clock,
    confetti: confetti.launcher,
    rows,
    rankList,
    actions,
    document: doc,
    onAct: (act) => acts.push(act),
    onDone: () => { doneCount += 1; },
  });

  clock.advance(1_500); // 第 2 幕途中
  assert.equal(controller.act, 2);
  controller.skip();
  assert.equal(controller.done, true);
  assert.equal(controller.act, 5);
  assert.deepEqual(acts, [1, 2, 5]);
  assert.equal(doneCount, 1);
  assert.equal(root.getAttribute("data-rv-act"), "5");
  assert.equal(root.classList.contains("rv-finale"), true);
  assert.equal(root.classList.contains("rv-suspense"), false);
  assert.equal(root.classList.contains("rv-burst"), false);
  assert.equal(root.classList.contains("rv-shake"), false);
  assert.deepEqual(rows.map((row) => row.classList.contains("in")), [true, true, true]);
  for (const row of rows) {
    assert.equal(row.classList.contains("charging"), false);
    assert.equal(row.classList.contains("rv-jump"), false);
  }
  assert.equal(rows[0].classList.contains("flipped"), true);
  assert.equal(rows[0].classList.contains("rv-revealed"), true);
  assert.equal(rows[0].classList.contains("rv-ascend"), true);
  assert.ok(rows[0].querySelector(".rv-crown"));
  assert.deepEqual(rows.map((row) => row.querySelector(".pt").textContent), ["12", "8", "3"]);
  assert.equal(actions.classList.contains("on"), true);
  const summary = root.querySelector(".rv-summary");
  assert.ok(summary?.classList.contains("on"));
  assert.equal(confetti.calls.length, 1);
  assert.equal(clock.pendingTimers(), 0);
  assert.equal(clock.pendingRafs(), 0);
  assert.equal(root.listenerCount("click"), 0);
  assert.equal(doc.listenerCount("keydown"), 0);

  controller.skip();
  controller.finish();
  clock.advance(10_000);
  assert.equal(doneCount, 1);
  assert.equal(confetti.calls.length, 1);

  controller.destroy();
  controller.destroy();
  assert.equal(confetti.stopped, 1);
  assert.equal(root.querySelector(".rv-summary"), null);
  assert.equal(rows[0].querySelector(".rv-crown"), null);
  assert.equal(root.classList.contains("rv-ritual"), false);
  assert.equal(root.getAttribute("data-rv-act"), null);
  assert.equal(actions.classList.contains("on"), false);
});

test("startReveal：第 4 幕後 skip 唔會再噴第二次紙花", () => {
  const { doc, root, rankList, rows, actions } = setupRevealFixture(THREE_TEAMS);
  const clock = createClock();
  const confetti = createConfettiStub();
  let doneCount = 0;
  const controller = startReveal(root, THREE_TEAMS, {
    scheduler: clock,
    confetti: confetti.launcher,
    rows,
    rankList,
    actions,
    document: doc,
    onDone: () => { doneCount += 1; },
  });
  clock.advance(6_000);
  assert.equal(controller.act, 4);
  assert.equal(confetti.calls.length, 1);
  clock.advance(2_000); // t=8000 已入第 5 幕但未 done
  assert.equal(controller.act, 5);
  assert.equal(controller.done, false);
  controller.skip();
  assert.equal(controller.done, true);
  assert.equal(doneCount, 1);
  assert.equal(confetti.calls.length, 1);
  assert.equal(clock.pendingTimers(), 0);
});

test("startReveal：點擊與 OK（Enter）可快轉，按鈕點擊與 key repeat 會被忽略", () => {
  const clickFixture = setupRevealFixture(THREE_TEAMS);
  const clickClock = createClock();
  const clickController = startReveal(clickFixture.root, THREE_TEAMS, {
    scheduler: clickClock,
    confetti: createConfettiStub().launcher,
    rows: clickFixture.rows,
    rankList: clickFixture.rankList,
    actions: clickFixture.actions,
    document: clickFixture.doc,
  });
  const button = new FakeElement(clickFixture.doc, "button");
  clickFixture.root.dispatch("click", { target: button });
  assert.equal(clickController.done, false);
  const div = new FakeElement(clickFixture.doc, "div");
  clickFixture.root.dispatch("click", { target: div });
  assert.equal(clickController.done, true);
  assert.equal(clickController.act, 5);
  clickController.destroy();

  const keyFixture = setupRevealFixture(THREE_TEAMS);
  const keyClock = createClock();
  let prevented = 0;
  const keyController = startReveal(keyFixture.root, THREE_TEAMS, {
    scheduler: keyClock,
    confetti: createConfettiStub().launcher,
    rows: keyFixture.rows,
    rankList: keyFixture.rankList,
    actions: keyFixture.actions,
    document: keyFixture.doc,
  });
  keyFixture.doc.dispatch("keydown", { key: "Enter", repeat: true, preventDefault: () => { prevented += 1; } });
  assert.equal(keyController.done, false);
  assert.equal(prevented, 0);
  keyFixture.doc.dispatch("keydown", { key: "Enter", repeat: false, preventDefault: () => { prevented += 1; } });
  assert.equal(prevented, 1);
  assert.equal(keyController.done, true);
  assert.equal(keyController.act, 5);
  keyController.destroy();
});

/* ---------------- reduced-motion / 平手 / 單隊 / 清理 ---------------- */

test("startReveal：reduced-motion 直接定格第 5 幕、唔噴紙花、唔震動", () => {
  const { doc, root, rankList, rows, actions } = setupRevealFixture(THREE_TEAMS, { reducedMotion: true });
  const clock = createClock();
  const confetti = createConfettiStub();
  const acts = [];
  let doneCount = 0;
  const controller = startReveal(root, THREE_TEAMS, {
    scheduler: clock,
    confetti: confetti.launcher,
    rows,
    rankList,
    actions,
    document: doc,
    onAct: (act) => acts.push(act),
    onDone: () => { doneCount += 1; },
  });
  assert.equal(controller.plan.reducedMotion, true);
  assert.equal(controller.act, 5);
  assert.equal(controller.done, true);
  assert.deepEqual(acts, [5]);
  assert.equal(doneCount, 1);
  assert.equal(clock.pendingTimers(), 0);
  assert.equal(clock.pendingRafs(), 0);
  assert.equal(confetti.calls.length, 0);
  assert.equal(root.getAttribute("data-rv-act"), "5");
  assert.equal(root.classList.contains("rv-reduced"), true);
  assert.equal(root.classList.contains("rv-finale"), true);
  assert.equal(root.classList.contains("rv-shake"), false);
  assert.equal(root.querySelector(".rv-curtain"), null);
  assert.equal(root.querySelector(".rv-aura"), null);
  assert.equal(root.querySelector(".rv-flash"), null);
  assert.deepEqual(rows.map((row) => row.classList.contains("in")), [true, true, true]);
  assert.equal(rows[0].classList.contains("flipped"), true);
  assert.equal(rows[0].classList.contains("rv-revealed"), true);
  assert.equal(rows[0].classList.contains("rv-ascend"), true);
  assert.equal(rows[0].classList.contains("rv-jump"), false);
  assert.ok(rows[0].querySelector(".rv-crown"));
  assert.deepEqual(rows.map((row) => row.querySelector(".pt").textContent), ["12", "8", "3"]);
  const summary = root.querySelector(".rv-summary");
  assert.ok(summary?.classList.contains("on"));
  assert.match(allText(summary), /數據統計/);
  assert.match(allText(summary), /MVP 甲隊 12 分/);
  assert.equal(actions.classList.contains("on"), true);
  assert.equal(root.listenerCount("click"), 0);
  assert.equal(doc.listenerCount("keydown"), 0);

  controller.skip();
  assert.equal(doneCount, 1);
  controller.destroy();
  assert.equal(root.querySelector(".rv-summary"), null);
  assert.equal(root.classList.contains("rv-reduced"), false);
});

test("startReveal：平手並列冠軍（兩個冠軍一齊升台、戴冠、MVP 並列）", () => {
  const teams = [
    { id: "x", name: "X 隊", color: "#3898FF", score: 5, ok: 2, skip: 0, foul: 0 },
    { id: "y", name: "Y 隊", color: "#2EE06E", score: 5, ok: 2, skip: 1, foul: 1 },
  ];
  const { doc, root, rankList, rows, actions } = setupRevealFixture(teams);
  rankList.classList.add("podium");
  const clock = createClock();
  const confetti = createConfettiStub();
  let doneCount = 0;
  const controller = startReveal(root, teams, {
    scheduler: clock,
    confetti: confetti.launcher,
    rows,
    rankList,
    actions,
    document: doc,
    onDone: () => { doneCount += 1; },
  });
  assert.equal(controller.plan.hasTie, true);
  assert.equal(controller.plan.podium, false);
  assert.equal(root.classList.contains("rv-tie"), true);
  assert.equal(root.classList.contains("rv-podium"), false);
  assert.equal(rankList.classList.contains("podium"), false);

  clock.advance(4_400);
  assert.equal(controller.act, 3);
  assert.equal(rows[0].classList.contains("charging"), true);
  assert.equal(rows[1].classList.contains("charging"), true);

  clock.advance(1_600); // t=6000 act 4
  assert.equal(controller.act, 4);
  for (const row of rows) {
    assert.equal(row.classList.contains("charging"), false);
    assert.equal(row.classList.contains("flipped"), true);
    assert.equal(row.classList.contains("rv-revealed"), true);
    assert.ok(row.querySelector(".rv-crown"));
  }
  assert.equal(confetti.calls.length, 1);

  clock.advance(2_000); // t=8000 act 5
  const summary = root.querySelector(".rv-summary");
  assert.ok(summary);
  assert.match(allText(summary), /並列冠軍：X 隊、Y 隊/);
  assert.match(allText(summary), /MVP X 隊、Y 隊 5 分/);
  assert.equal(summary.querySelector(".rv-mvp").classList.contains("is-tie"), true);

  clock.advance(1_000); // t=9000
  assert.equal(controller.done, true);
  assert.equal(doneCount, 1);
  controller.destroy();
});

test("startReveal：單隊跳過頒獎台、仍完成五幕並顯示數據卡", () => {
  const teams = [{ id: "solo", name: "獨行隊", color: "#FFD24C", score: 4, ok: 1, skip: 0, foul: 0 }];
  const { doc, root, rankList, rows, actions } = setupRevealFixture(teams);
  rankList.classList.add("podium");
  const clock = createClock();
  const confetti = createConfettiStub();
  const acts = [];
  let doneCount = 0;
  const controller = startReveal(root, teams, {
    scheduler: clock,
    confetti: confetti.launcher,
    rows,
    rankList,
    actions,
    document: doc,
    onAct: (act) => acts.push(act),
    onDone: () => { doneCount += 1; },
  });
  assert.equal(controller.plan.skipPodium, true);
  assert.equal(controller.plan.podium, false);
  assert.equal(root.classList.contains("rv-solo"), true);
  assert.equal(root.classList.contains("rv-podium"), false);
  assert.equal(rankList.classList.contains("podium"), false);
  assert.equal(rankList.dataset.count, "1");

  clock.advance(4_400);
  assert.equal(rows[0].classList.contains("charging"), true);
  clock.advance(1_600);
  assert.equal(rows[0].classList.contains("flipped"), true);
  assert.ok(rows[0].querySelector(".rv-crown"));
  assert.equal(confetti.calls.length, 1);
  clock.advance(3_000);
  assert.equal(controller.done, true);
  assert.deepEqual(acts, [1, 2, 3, 4, 5]);
  assert.equal(doneCount, 1);
  const summaryText = allText(root.querySelector(".rv-summary"));
  assert.match(summaryText, /冠軍：獨行隊/);
  assert.match(summaryText, /MVP 獨行隊 4 分/);
  controller.destroy();
});

test("startReveal：destroy() 清除 timers／RAF／listeners／圖層與 class，之後唔再回調", () => {
  const { doc, root, rankList, rows, actions } = setupRevealFixture(THREE_TEAMS);
  const clock = createClock();
  const confetti = createConfettiStub();
  let doneCount = 0;
  const controller = startReveal(root, THREE_TEAMS, {
    scheduler: clock,
    confetti: confetti.launcher,
    rows,
    rankList,
    actions,
    document: doc,
    onDone: () => { doneCount += 1; },
  });
  clock.advance(1_300);
  assert.equal(root.listenerCount("click"), 1);
  assert.equal(doc.listenerCount("keydown"), 1);
  assert.ok(clock.pendingTimers() > 0);
  assert.ok(clock.pendingRafs() > 0);

  controller.destroy();
  assert.equal(root.classList.contains("rv-ritual"), false);
  assert.equal(root.classList.contains("rv-podium"), false);
  assert.equal(root.getAttribute("data-rv-act"), null);
  assert.equal(root.querySelector(".rv-curtain"), null);
  assert.equal(root.querySelector(".rv-aura"), null);
  assert.equal(root.querySelector(".rv-flash"), null);
  assert.equal(root.querySelector(".rv-summary"), null);
  for (const row of rows) {
    assert.equal(row.classList.contains("in"), false);
    assert.equal(row.classList.contains("is-champ"), false);
    assert.equal(row.classList.contains("rv-rise-in"), false);
  }
  assert.equal(rankList.classList.contains("podium"), false);
  assert.equal(root.listenerCount("click"), 0);
  assert.equal(doc.listenerCount("keydown"), 0);
  assert.equal(clock.pendingTimers(), 0);
  assert.equal(clock.pendingRafs(), 0);
  assert.equal(doneCount, 0);

  clock.advance(10_000);
  assert.equal(doneCount, 0);
  assert.equal(confetti.calls.length, 0);
});
