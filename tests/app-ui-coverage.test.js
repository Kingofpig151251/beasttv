/**
 * app.ts UI / 事件 handler 覆蓋測試
 *
 * 用真實的 app.ts（tests/helpers/load-app.js 的 compileApp）在 vm 沙箱內執行，
 * 配上最小但可互動的 fake DOM、fake timers、fake fetch，直接觸發 app.ts 的
 * 按鈕、規則開關、倒數、計時、結算、揭榜、退出面板、鍵盤快捷鍵與 boot 流程。
 */
import { test, describe, afterEach, after } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { compileApp, injectedGlobals } from "./helpers/load-app.js";

/* ---------- Node 全域 shim：給注入的 src/i18n.ts 用 ---------- */
if (typeof globalThis.document === "undefined") {
  Object.defineProperty(globalThis, "document", {
    value: {
      addEventListener() {},
      createTreeWalker() { return { nextNode: () => null }; },
      hidden: false,
      visibilityState: "visible",
    },
    configurable: true,
    writable: true,
  });
}
if (typeof globalThis.NodeFilter === "undefined") {
  Object.defineProperty(globalThis, "NodeFilter", {
    value: { SHOW_TEXT: 4 },
    configurable: true,
    writable: true,
  });
}

const ORIGINAL_FETCH = globalThis.fetch;
const ORIGINAL_LS_DESCRIPTOR = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
let activeRestore = null;

function restoreGlobals() {
  if (!activeRestore) return;
  activeRestore();
  activeRestore = null;
}

afterEach(() => { restoreGlobals(); });
after(() => { restoreGlobals(); });

function installGlobal(name, value) {
  try {
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  } catch {
    globalThis[name] = value;
  }
}

/* ---------- 小型 fake DOM ---------- */
function makeClassList() {
  const set = new Set();
  return {
    add(...names) {
      for (const name of names) {
        for (const part of String(name).split(/\s+/)) if (part) set.add(part);
      }
    },
    remove(...names) { for (const name of names) set.delete(name); },
    toggle(name, force) {
      const next = force === undefined ? !set.has(name) : !!force;
      if (next) set.add(name); else set.delete(name);
      return next;
    },
    contains(name) { return set.has(name); },
    get value() { return [...set].join(" "); },
    _set: set,
  };
}

function makeStyle() {
  const style = {
    setProperty(name, value) { style[name] = String(value); },
    getPropertyValue(name) { return style[name] ?? ""; },
    removeProperty(name) { delete style[name]; },
  };
  return style;
}

function camel(attr) {
  return attr.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
}

function attributeValue(el, name) {
  if (el.attributes.has(name)) return el.attributes.get(name);
  if (name === "id") return el.id;
  if (name.startsWith("data-") && el.dataset) {
    const key = camel(name.slice(5));
    if (key in el.dataset && el.dataset[key] !== undefined && el.dataset[key] !== null) {
      return String(el.dataset[key]);
    }
  }
  return null;
}

function matchesSimple(el, raw) {
  let selector = raw.trim();
  if (!selector) return false;
  const nots = [];
  selector = selector.replace(/:not\(([^)]*)\)/g, (_, inner) => {
    nots.push(inner);
    return "";
  });
  const tagMatch = selector.match(/^([a-zA-Z][\w-]*)/);
  if (tagMatch) {
    if (el.tagName !== tagMatch[1].toUpperCase()) return false;
    selector = selector.slice(tagMatch[0].length);
  }
  const tokenRe = /#([\w-]+)|\.([\w-]+)|\[([^\]]+)\]/g;
  let match;
  let consumed = 0;
  while ((match = tokenRe.exec(selector))) {
    consumed += match[0].length;
    if (match[1]) {
      if (el.id !== match[1]) return false;
    } else if (match[2]) {
      if (!el.classList.contains(match[2])) return false;
    } else {
      const expr = match[3];
      const attrMatch = expr.match(/^([\w-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\]]*)))?$/);
      if (!attrMatch) continue;
      const name = attrMatch[1];
      const expected = attrMatch[2] ?? attrMatch[3] ?? attrMatch[4];
      const actual = attributeValue(el, name);
      if (expected === undefined) {
        if (actual === null || actual === undefined) return false;
      } else if (String(actual) !== expected) {
        return false;
      }
    }
  }
  const stripped = selector.replace(tokenRe, "").trim();
  if (stripped !== "" || consumed === 0 && stripped !== "") return false;
  for (const inner of nots) {
    if (matchesSimple(el, inner)) return false;
  }
  return true;
}

function makeEvent(type = "click", props = {}) {
  const event = {
    type,
    target: null,
    currentTarget: null,
    defaultPrevented: false,
    propagationStopped: false,
    immediatePropagationStopped: false,
    key: "",
    code: "",
    shiftKey: false,
    repeat: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.propagationStopped = true; },
    stopImmediatePropagation() { this.propagationStopped = true; this.immediatePropagationStopped = true; },
    ...props,
  };
  return event;
}

class FakeElement {
  constructor(tagName, doc) {
    this.ownerDocument = doc;
    this.tagName = String(tagName).toUpperCase();
    this.nodeType = 1;
    this.id = "";
    this.parentElement = null;
    this.children = [];
    this.dataset = {};
    this.attributes = new Map();
    this.classList = makeClassList();
    this.style = makeStyle();
    this.listeners = new Map();
    this._textContent = "";
    this._innerHTML = "";
    this.hidden = false;
    this.disabled = false;
    this.value = "";
    this.type = "";
    this.onclick = null;
    this.onchange = null;
    this.offsetParent = {};
    this.offsetWidth = 80;
    this.offsetHeight = 30;
    this.clientWidth = 800;
    this.clientHeight = 520;
    this.scrollWidth = 100;
    this.scrollHeight = 40;
    this.scrollTop = 0;
    this.__tapAt = undefined;
  }

  get className() { return this.classList.value; }
  set className(value) {
    this.classList._set.clear();
    this.classList.add(value);
  }

  get textContent() {
    if (this._textContent !== "") return this._textContent;
    return this.children.map((child) => (typeof child === "string" ? child : child.textContent)).join("");
  }
  set textContent(value) {
    this._textContent = value === null || value === undefined ? "" : String(value);
    this.children = [];
  }

  get innerHTML() { return this._innerHTML; }
  set innerHTML(value) {
    this._innerHTML = value === null || value === undefined ? "" : String(value);
    this._textContent = "";
    this.children = [];
    this._parseInnerHTML();
  }

  _parseInnerHTML() {
    const html = this._innerHTML;
    const doc = this.ownerDocument;
    if (this.id === "nameList") {
      for (const match of html.matchAll(/<input data-name="(\d+)" value="([^"]*)"/g)) {
        const input = doc.createElement("input");
        input.dataset.name = match[1];
        input.value = match[2];
        this.appendChild(input);
      }
      for (const match of html.matchAll(/<button class="animal-btn" data-animal="(\d+)"/g)) {
        const button = doc.createElement("button");
        button.className = "animal-btn";
        button.dataset.animal = match[1];
        this.appendChild(button);
      }
    } else if (this.id === "animalGrid") {
      for (const chunk of html.split("<button ").slice(1)) {
        const cls = chunk.match(/^class="([^"]*)"/)?.[1] ?? "";
        if (!cls.includes("animal-opt")) continue;
        const button = doc.createElement("button");
        button.className = cls;
        const idMatch = chunk.match(/data-id="([^"]*)"/);
        if (idMatch) button.dataset.id = idMatch[1];
        for (const attr of ["aria-pressed", "aria-disabled", "tabindex"]) {
          const attrMatch = chunk.match(new RegExp(`${attr}="([^"]*)"`));
          if (attrMatch) button.setAttribute(attr, attrMatch[1]);
        }
        this.appendChild(button);
      }
    } else if (this.id === "rankList") {
      for (const chunk of html.split('<div class="rk"').slice(1)) {
        const row = doc.createElement("div");
        row.className = "rk";
        row.dataset.champ = chunk.match(/data-champ="([^"]*)"/)?.[1] ?? "0";
        const frontCard = doc.createElement("div");
        frontCard.className = "front-card";
        const pt = doc.createElement("div");
        pt.className = "pt";
        pt.dataset.score = chunk.match(/data-score="(-?\d+)"/)?.[1] ?? "0";
        pt.textContent = chunk.match(/<div class="pt"[^>]*>([^<]*)<\/div>/)?.[1] ?? "0";
        row.appendChild(frontCard);
        row.appendChild(pt);
        this.appendChild(row);
      }
    }
  }

  appendChild(child) {
    if (child && typeof child === "object") child.parentElement = this;
    this.children.push(child);
    return child;
  }

  append(...nodes) {
    for (const node of nodes) {
      if (typeof node === "string") this.children.push(node);
      else this.appendChild(node);
    }
  }

  remove() {
    if (!this.parentElement) return;
    const index = this.parentElement.children.indexOf(this);
    if (index >= 0) this.parentElement.children.splice(index, 1);
    this.parentElement = null;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name === "id") this.id = String(value);
    if (name === "class") this.className = String(value);
  }
  getAttribute(name) { return attributeValue(this, name); }
  hasAttribute(name) { return attributeValue(this, name) !== null; }
  removeAttribute(name) {
    this.attributes.delete(name);
    if (name.startsWith("data-") && this.dataset) delete this.dataset[camel(name.slice(5))];
  }
  toggleAttribute(name, force) {
    const next = force === undefined ? !this.hasAttribute(name) : !!force;
    if (next) this.setAttribute(name, ""); else this.removeAttribute(name);
    return next;
  }

  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  removeEventListener(type, fn) {
    const list = this.listeners.get(type);
    if (!list) return;
    const index = list.indexOf(fn);
    if (index >= 0) list.splice(index, 1);
  }
  fire(type, event = makeEvent(type, { target: this })) {
    if (event.target === null || event.target === undefined) event.target = this;
    event.currentTarget = this;
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn.call(this, event);
    return event;
  }
  click() {
    const event = makeEvent("click", { target: this });
    if (typeof this.onclick === "function") this.onclick(event);
    this.fire("click", event);
    return event;
  }

  matches(selector) {
    return String(selector).split(",").some((part) => matchesSimple(this, part));
  }
  closest(selector) {
    if (typeof this.matches === "function" && this.matches(selector)) return this;
    for (let parent = this.parentElement; parent; parent = parent.parentElement) {
      if (typeof parent.matches === "function" && parent.matches(selector)) return parent;
    }
    return null;
  }
  querySelectorAll(selector) {
    const out = [];
    const visit = (node) => {
      for (const child of node.children) {
        if (!child || typeof child === "string") continue;
        if (child.matches(selector)) out.push(child);
        visit(child);
      }
    };
    visit(this);
    return out;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }

  focus() { this.ownerDocument.activeElement = this; }
  blur() { if (this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = this.ownerDocument.body; }
  getBoundingClientRect() { return { top: 0, left: 0, width: 0, height: 0, bottom: 0, right: 0 }; }
}

class FakeDocument {
  constructor() {
    this.listeners = new Map();
    this.unique = new Map();
    this.lists = new Map();
    this.hidden = false;
    this.visibilityState = "visible";
    this.readyState = "complete";
    this.title = "";
    this.documentElement = new FakeElement("html", this);
    this.body = new FakeElement("body", this);
    this.documentElement.appendChild(this.body);
    this.activeElement = this.body;
  }
  createElement(tagName) {
    const el = new FakeElement(tagName, this);
    if (String(tagName).toLowerCase() === "canvas") {
      el.width = 0;
      el.height = 0;
      el._ctx = null;
      el.getContext = (kind) => {
        if (kind !== "2d") return null;
        el._ctx ??= {
          calls: [],
          globalAlpha: 1,
          fillStyle: "",
          strokeStyle: "",
          lineWidth: 1,
          lineCap: "butt",
          save() { this.calls.push("save"); },
          restore() { this.calls.push("restore"); },
          translate() {},
          rotate() {},
          scale() {},
          clearRect() { this.calls.push("clearRect"); },
          fillRect() { this.calls.push("fillRect"); },
          beginPath() {},
          moveTo() {},
          quadraticCurveTo() {},
          ellipse() {},
          fill() {},
          stroke() {},
          setTransform() { this.calls.push("setTransform"); },
        };
        return el._ctx;
      };
    }
    return el;
  }
  createTextNode(text) { return { nodeType: 3, textContent: String(text), nodeValue: String(text) }; }
  createTreeWalker() { return { nextNode: () => null }; }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  removeEventListener(type, fn) {
    const list = this.listeners.get(type);
    if (!list) return;
    const index = list.indexOf(fn);
    if (index >= 0) list.splice(index, 1);
  }
  fire(type, event = makeEvent(type, { target: this.body })) {
    if (event.target === null || event.target === undefined) event.target = this.body;
    event.currentTarget = this;
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn.call(this, event);
    return event;
  }
  getElementById(id) { return this.querySelector(`#${id}`); }
  ensure(selector) {
    if (this.unique.has(selector)) return this.unique.get(selector);
    if (selector.startsWith("#")) {
      const id = selector.slice(1);
      const tag = /Input$/.test(id) ? "input" : (/^btn|^sw|^sc|^keysReset$/.test(id) ? "button" : "div");
      const el = this.createElement(tag);
      el.id = id;
      this.unique.set(selector, el);
      return el;
    }
    if (selector.startsWith(".")) {
      const el = this.createElement("div");
      el.classList.add(selector.slice(1));
      this.unique.set(selector, el);
      return el;
    }
    return null;
  }
  resolveAll(selector) {
    const sel = selector.trim();
    if (this.unique.has(sel)) return [this.unique.get(sel)];
    if (this.lists.has(sel)) return this.lists.get(sel);
    if (sel === "#nameList input") {
      return this.ensure("#nameList").children.filter((c) => c && typeof c === "object" && c.tagName === "INPUT");
    }
    if (sel === "#nameList .animal-btn") {
      return this.ensure("#nameList").children.filter((c) => c && typeof c === "object" && c.classList.contains("animal-btn"));
    }
    if (sel === "#animalGrid .animal-opt") {
      return this.ensure("#animalGrid").children.filter((c) => c && typeof c === "object" && c.classList.contains("animal-opt"));
    }
    if (sel.startsWith("#animalGrid .animal-opt:not(")) {
      return this.resolveAll("#animalGrid .animal-opt").filter((c) => c.getAttribute("aria-disabled") !== "true");
    }
    if (sel === "#rankList .rk") {
      return this.ensure("#rankList").children.filter((c) => c && typeof c === "object" && c.classList.contains("rk"));
    }
    if (sel.includes(" ")) {
      const index = sel.indexOf(" ");
      const parents = this.resolveAll(sel.slice(0, index));
      const childSel = sel.slice(index + 1).trim();
      return parents.flatMap((p) => p.querySelectorAll(childSel));
    }
    if (sel.startsWith("#") || sel.startsWith(".")) return [this.ensure(sel)];
    if (sel.startsWith("[")) {
      const pool = new Set([
        ...this.unique.values(),
        ...[...this.lists.values()].flat(),
        ...this.body.querySelectorAll(sel),
      ]);
      return [...pool].filter((el) => el && typeof el === "object" && typeof el.matches === "function" && el.matches(sel));
    }
    return [];
  }
  querySelectorAll(selector) { return this.resolveAll(selector); }
  querySelector(selector) { return this.resolveAll(selector)[0] ?? null; }
}

function buildDocument() {
  const doc = new FakeDocument();
  const viewIds = ["v-home", "v-setup", "v-play", "v-result"];
  const views = {};
  for (const id of viewIds) {
    const el = doc.createElement("section");
    el.id = id;
    el.className = "view";
    if (id === "v-home") el.classList.add("active");
    doc.unique.set(`#${id}`, el);
    doc.body.appendChild(el);
    views[id] = el;
  }
  doc.lists.set(".view", viewIds.map((id) => views[id]));

  // 題目字卡：pText 需要 parentElement 與可量測的 scrollWidth / scrollHeight 讓 fitWord() 走完整迴圈
  const card = doc.createElement("div");
  card.className = "card";
  card.clientWidth = 800;
  card.clientHeight = 520;
  const pText = doc.createElement("div");
  pText.id = "pText";
  card.appendChild(pText);
  views["v-play"].appendChild(card);
  doc.unique.set("#pText", pText);
  Object.defineProperty(pText, "scrollWidth", {
    configurable: true,
    get() {
      const fontSize = Number.parseFloat(pText.style.fontSize) || 24;
      return (pText.textContent.length || 1) * fontSize * 0.9;
    },
  });
  Object.defineProperty(pText, "scrollHeight", {
    configurable: true,
    get() {
      const fontSize = Number.parseFloat(pText.style.fontSize) || 24;
      return fontSize * 1.2;
    },
  });

  // 設定頁：步驟、進度點、時間 chips
  const steps = [];
  for (let i = 0; i <= 1; i++) {
    const step = doc.createElement("section");
    step.className = "sstep";
    step.dataset.step = String(i);
    views["v-setup"].appendChild(step);
    steps.push(step);
  }
  doc.lists.set(".sstep", steps);
  const dots = doc.createElement("div");
  dots.id = "stepDots";
  const dotItems = [];
  for (let i = 0; i < 2; i++) {
    const dot = doc.createElement("i");
    dots.appendChild(dot);
    dotItems.push(dot);
  }
  views["v-setup"].appendChild(dots);
  doc.unique.set("#stepDots", dots);
  doc.lists.set("#stepDots i", dotItems);
  const secChips = doc.createElement("div");
  secChips.id = "secChips";
  const chips = [];
  for (const sec of [30, 60, 90, 120]) {
    const button = doc.createElement("button");
    button.dataset.sec = String(sec);
    secChips.appendChild(button);
    chips.push(button);
  }
  views["v-setup"].appendChild(secChips);
  doc.unique.set("#secChips", secChips);
  doc.lists.set("#secChips button", chips);

  // 隊伍數膠囊條（2／3／4／6／8 隊）
  const teamPresets = [];
  for (const n of [2, 3, 4, 6, 8]) {
    const button = doc.createElement("button");
    button.className = "team-preset";
    button.dataset.teams = String(n);
    views["v-setup"].appendChild(button);
    teamPresets.push(button);
  }
  doc.lists.set(".team-preset", teamPresets);

  // 判定按鈕（純圖示＋data-badge 角標；冇 .btn-label 文字）
  const judges = [];
  for (const [name, cls, labelText, badge] of [
    ["foul", "key-foul", "犯規", "−1"],
    ["skip", "key-pass", "跳過", "3/3"],
    ["ok", "key-ok", "正確", null],
  ]) {
    const button = doc.createElement("button");
    button.className = `key ${cls}`;
    button.dataset.judge = name;
    button.setAttribute("aria-label", labelText);
    button.setAttribute("title", labelText);
    if (badge) button.dataset.badge = badge;
    doc.unique.set(`.${cls}`, button);
    views["v-play"].appendChild(button);
    judges.push(button);
  }
  doc.lists.set("[data-judge]", judges);

  // 結算覆核：teStats 內有 skip 列，讓 showTurnEnd() 的 querySelector('[data-k="skip"]') 有結果
  const teStats = doc.createElement("div");
  teStats.id = "teStats";
  const skipRow = doc.createElement("div");
  skipRow.dataset.k = "skip";
  skipRow.hidden = true;
  teStats.appendChild(skipRow);
  views["v-play"].appendChild(teStats);
  doc.unique.set("#teStats", teStats);

  // 動物選擇面板（animalGrid 在 animalSheet 內，trapFocusables 才找得到）
  const animalSheet = doc.createElement("div");
  animalSheet.id = "animalSheet";
  const animalGrid = doc.createElement("div");
  animalGrid.id = "animalGrid";
  const animalCancel = doc.createElement("button");
  animalCancel.id = "animalCancel";
  animalSheet.appendChild(animalGrid);
  animalSheet.appendChild(animalCancel);
  doc.body.appendChild(animalSheet);
  doc.unique.set("#animalSheet", animalSheet);
  doc.unique.set("#animalGrid", animalGrid);
  doc.unique.set("#animalCancel", animalCancel);

  // 其他常用容器
  for (const id of ["nameList", "rankList", "launch", "gate", "exitSheet", "keyRows", "keysReset", "myBank", "btnEditHome", "btnLang"]) {
    const el = doc.createElement(/^btn|^keysReset$/.test(id) ? "button" : "div");
    el.id = id;
    doc.unique.set(`#${id}`, el);
    if (id === "btnLang") {
      const label = doc.createElement("span");
      label.className = "btn-label";
      label.textContent = "EN";
      el.appendChild(label);
    }
    if (id === "rankList") views["v-result"].appendChild(el);
    else if (id === "keyRows" || id === "keysReset" || id === "nameList") views["v-setup"].appendChild(el);
    else doc.body.appendChild(el);
  }
  // 管理抽屜的分享連結列（複製掣按一下會 link ⇄ check 切換圖示）
  const adminShareUrl = doc.createElement("input");
  adminShareUrl.id = "adminShareUrl";
  adminShareUrl.value = "https://example.test/b/demo";
  doc.unique.set("#adminShareUrl", adminShareUrl);
  doc.body.appendChild(adminShareUrl);
  const adminCopyShare = doc.createElement("button");
  adminCopyShare.id = "adminCopyShare";
  doc.unique.set("#adminCopyShare", adminCopyShare);
  doc.body.appendChild(adminCopyShare);
  const acts = doc.createElement("div");
  acts.className = "result-actions";
  views["v-result"].appendChild(acts);
  doc.unique.set("#v-result .result-actions", acts);

  // 設定頁控制台底邊四色規則徽章
  const rulesBanner = doc.createElement("div");
  rulesBanner.id = "rulesBanner";
  rulesBanner.className = "rules-banner readonly";
  views["v-setup"].appendChild(rulesBanner);
  doc.unique.set("#rulesBanner", rulesBanner);
  for (const [rule, cls, text] of [
    ["time", "rule-time", "90s"],
    ["rounds", "rule-rounds", "2回合/隊"],
    ["skips", "rule-skips", "×3"],
    ["penalty", "rule-penalty", "−1"],
  ]) {
    const chip = doc.createElement("span");
    chip.className = `rule-chip ${cls}`;
    chip.dataset.rule = rule;
    const value = doc.createElement("b");
    value.dataset.ruleValue = "";
    value.textContent = text;
    chip.appendChild(value);
    rulesBanner.appendChild(chip);
  }

  return { doc, views, pText, card, steps, dots, dotItems, chips, judges, teStats, skipRow, animalSheet, animalGrid, animalCancel };
}

/* ---------- fake timers ---------- */
function makeClock(start = 1_700_000_000_000) {
  let now = start;
  let seq = 1;
  const timers = new Map();
  const schedule = (fn, ms, repeat) => {
    const id = seq++;
    const delay = Math.max(0, Number(ms) || 0);
    timers.set(id, { id, fn, at: now + delay, step: repeat ? Math.max(1, delay) : 0 });
    return id;
  };
  const clear = (id) => { timers.delete(id); };
  const clock = {
    setTimeout(fn, ms = 0, ...args) { return schedule(() => fn(...args), ms, false); },
    setInterval(fn, ms = 0, ...args) { return schedule(() => fn(...args), ms, true); },
    clearTimeout: clear,
    clearInterval: clear,
    requestAnimationFrame(fn) { return schedule(() => fn(now - start), 16, false); },
    advance(ms) {
      const target = now + Math.max(0, Number(ms) || 0);
      let guard = 0;
      while (guard++ < 20000) {
        let best = null;
        for (const timer of timers.values()) {
          if (timer.at <= target && (!best || timer.at < best.at || (timer.at === best.at && timer.id < best.id))) best = timer;
        }
        if (!best) break;
        now = best.at;
        if (best.step) best.at = now + best.step;
        else timers.delete(best.id);
        best.fn();
      }
      now = target;
    },
    now: () => now,
    elapsed: () => now - start,
    pending: () => timers.size,
  };
  return clock;
}

/* ---------- fake fetch / storage ---------- */
function jsonResponse(data, ok = true, status = 200) {
  return { ok, status, json: async () => data };
}

function makeStorage(seed = {}) {
  const map = new Map(Object.entries(seed));
  return {
    getItem(key) { return map.has(key) ? map.get(key) : null; },
    setItem(key, value) { map.set(String(key), String(value)); },
    removeItem(key) { map.delete(key); },
    clear() { map.clear(); },
    key(index) { return [...map.keys()][index] ?? null; },
    get length() { return map.size; },
    _map: map,
  };
}

const DEFAULT_LINES = ["蘋果", "香蕉", "西瓜", "葡萄", "橙", "芒果"];
const DEFAULT_CFG = { teams: 2, sec: 30, roundsPer: 1, allowSkip: true, skipPenalty: false, foulPenalty: true, skipCap: 3 };

function flushAsync() {
  return new Promise((resolve) => setImmediate(resolve));
}

/**
 * 載入一份全新的 app.ts 沙箱。
 * @param {object} [options]
 */
async function createApp(options = {}) {
  restoreGlobals();
  const clock = makeClock();
  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(clock.now());
      else super(...args);
    }
    static now() { return clock.now(); }
  }

  const seed = { ...(options.seed ?? {}) };
  if (options.cfg) seed["beaststage.cfg.v3"] = JSON.stringify(options.cfg);
  if (options.token) seed["beasttv.token"] = options.token;
  if (options.lang) seed["beasttv.lang"] = options.lang;
  if (options.brand) seed["beastbrand.v1"] = JSON.stringify(options.brand);
  const storage = makeStorage(seed);

  const fetchCalls = [];
  const texts = options.lines ?? DEFAULT_LINES;
  const defaultHandler = (url) => {
    if (url.startsWith("/api/text")) {
      if (options.textResponse) return options.textResponse(url);
      const body = { text: texts.join("\n") };
      if (options.title !== undefined) body.title = options.title;
      if (options.subtitle !== undefined) body.subtitle = options.subtitle;
      return jsonResponse(body);
    }
    if (url === "/api/me") {
      if (options.accountResponse) return options.accountResponse(url);
      if (options.account) return jsonResponse(options.account);
      return jsonResponse({}, false, 401);
    }
    if (url === "/api/report") {
      return options.reportResponse ? options.reportResponse(url) : jsonResponse({}, true, 200);
    }
    if (url === "/api/logout") {
      return options.logoutResponse ? options.logoutResponse(url) : jsonResponse({}, true, 200);
    }
    return jsonResponse({}, false, 404);
  };
  const handler = options.fetch ?? defaultHandler;
  const fetchImpl = (url, init = {}) => {
    fetchCalls.push({ url: String(url), init });
    return Promise.resolve().then(() => handler(String(url), init));
  };

  installGlobal("fetch", fetchImpl);
  try {
    Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true, writable: true });
  } catch {
    globalThis.localStorage = storage;
  }
  activeRestore = () => {
    installGlobal("fetch", ORIGINAL_FETCH);
    if (ORIGINAL_LS_DESCRIPTOR) {
      try { Object.defineProperty(globalThis, "localStorage", ORIGINAL_LS_DESCRIPTOR); }
      catch { /* ignore */ }
    } else {
      try { delete globalThis.localStorage; } catch { /* ignore */ }
    }
  };

  const built = buildDocument();
  const { doc, views, pText, card, steps, dots, dotItems, chips, judges, teStats, skipRow, animalSheet, animalGrid, animalCancel } = built;
  const consoleLogs = [];
  const fakeConsole = {
    log(...args) { consoleLogs.push(args.join(" ")); },
    info(...args) { consoleLogs.push(args.join(" ")); },
    debug(...args) { consoleLogs.push(args.join(" ")); },
    warn(...args) { consoleLogs.push(args.join(" ")); },
    error(...args) { consoleLogs.push(args.join(" ")); },
  };
  const windowListeners = new Map();
  const location = {
    href: "http://localhost/",
    pathname: "/",
    search: "",
    origin: "http://localhost",
    hash: "",
    host: "localhost",
    hostname: "localhost",
    protocol: "http:",
    ...(options.location ?? {}),
  };
  const resizeObservers = [];
  class FakeResizeObserver {
    constructor(callback) { this.callback = callback; resizeObservers.push(this); }
    observe(target) { this.target = target; }
    disconnect() {}
  }
  const matchMedia = (query) => ({
    media: query,
    matches: query.includes("prefers-reduced-motion") ? !!options.reducedMotion : false,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  });
  const getComputedStyle = (el) => ({
    paddingLeft: "0px",
    paddingRight: "0px",
    paddingTop: "0px",
    paddingBottom: "0px",
    fontSize: el?.style?.fontSize || "16px",
    opacity: "1",
    visibility: "visible",
    height: "0px",
    lineHeight: "16px",
    alignItems: "center",
    padding: "0px",
    minHeight: "0px",
  });

  const sandbox = {
    console: fakeConsole,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    setInterval: clock.setInterval,
    clearInterval: clock.clearInterval,
    requestAnimationFrame: clock.requestAnimationFrame,
    Date: FakeDate,
    Math,
    JSON,
    URL,
    URLSearchParams,
    Intl,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    document: doc,
    localStorage: storage,
    fetch: fetchImpl,
    location,
    navigator: { userAgent: "node-test", standalone: false, language: "zh-HK" },
    innerWidth: 1280,
    innerHeight: 900,
    devicePixelRatio: 1,
    matchMedia,
    getComputedStyle,
    ResizeObserver: FakeResizeObserver,
    NodeFilter: { SHOW_TEXT: 4, SHOW_ELEMENT: 1, SHOW_ALL: 0xffffffff, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 },
    Node: { ELEMENT_NODE: 1, TEXT_NODE: 3, DOCUMENT_NODE: 9 },
    performance: { now: () => clock.elapsed() },
    alert() {},
    confirm() { return false; },
    prompt() { return null; },
    scrollTo() {},
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = windowListeners.get(type);
      if (!list) return;
      const index = list.indexOf(fn);
      if (index >= 0) list.splice(index, 1);
    },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  Object.assign(sandbox, injectedGlobals());
  const ctx = vm.createContext(sandbox);
  compileApp().runInContext(ctx, { timeout: 10000 });
  await flushAsync();
  await flushAsync();
  await flushAsync();
  await flushAsync();

  const run = (code) => vm.runInContext(code, ctx);
  const dispatchWindow = (type, event = makeEvent(type, { target: sandbox })) => {
    for (const fn of [...(windowListeners.get(type) ?? [])]) fn.call(sandbox, event);
    return event;
  };
  const dispatchDoc = (type, event = makeEvent(type, { target: doc.body })) => doc.fire(type, event);
  const trigger = (selector, event) => {
    const el = doc.querySelector(selector);
    if (!el) throw new Error(`missing element ${selector}`);
    return event ? el.fire(event.type ?? "click", event) : el.click();
  };
  const bigtv = sandbox.window.__bigtv;
  return {
    sandbox, ctx, doc, views, pText, card, steps, dots, dotItems, chips, judges, teStats, skipRow, animalSheet, animalGrid, animalCancel,
    clock, storage, fetchCalls, consoleLogs, location, resizeObservers, bigtv, run, dispatchWindow, dispatchDoc, trigger,
    query: (selector) => doc.querySelector(selector),
    queryAll: (selector) => doc.querySelectorAll(selector),
  };
}

function keydown(key, props = {}) {
  return makeEvent("keydown", { key, ...props });
}

function clickEvent(target, props = {}) {
  return makeEvent("click", { target, ...props });
}

/* ================= 測試 ================= */

describe("app.ts UI 覆蓋：設定頁與品牌", () => {
  test("boot 載入題庫、品牌與設定頁初始畫面", async () => {
    const app = await createApp({ title: "超長品牌名稱測試一下", subtitle: "派對主持台" });
    const { doc, bigtv, query, queryAll } = app;

    assert.equal(bigtv.lines.length, DEFAULT_LINES.length);
    assert.equal(doc.body.dataset.view, "home");
    assert.equal(query(".landing-title").textContent, "超長品牌名稱測試一下");
    assert.equal(query(".landing-sub").textContent, "派對主持台");
    assert.equal(query(".landing-title").dataset.len, "long");
    assert.ok(doc.title.includes("超長品牌名稱測試一下"));
    assert.equal(query("#qCount").innerHTML, `${DEFAULT_LINES.length}<span class="unit">題</span>`);
    assert.equal(query("#qHint").textContent, "一行一題，任何人皆可修改");
    assert.equal(queryAll("#secChips button").length, 4);
    assert.equal(query("#secChips button").getAttribute("aria-pressed"), "false");
    assert.equal(queryAll("#nameList input").length, 4);
    assert.equal(query("#btnEnter").textContent, "開始遊戲");
    assert.equal(query("#btnEditHome").getAttribute("href"), "/edit");
    assert.equal(query("#myBank").hidden, true);
    assert.equal(query(".key-foul").getAttribute("title"), "犯規 (←)");
    assert.equal(query(".key-pass").getAttribute("title"), "跳過 (↓)");
    assert.equal(query(".key-ok").getAttribute("title"), "正確 (→)");
    assert.equal(query(".key-foul").getAttribute("aria-label"), "犯規");
    assert.equal(query(".key-pass").getAttribute("aria-label"), "跳過");
    assert.equal(query(".key-ok").getAttribute("aria-label"), "正確");
    assert.equal(query(".key-foul").dataset.badge, "−1");
    assert.equal(query(".key-pass").dataset.badge, "3/3");
    assert.equal(query(".key-ok").dataset.badge, undefined);
    assert.ok(query("#btnUndo").getAttribute("title").includes("撤回"));
    assert.ok(query("#keyRows").innerHTML.includes("key-chip"));
    assert.equal(query("#teamInput").value, "4");
    assert.equal(query("#rpInput").value, "2");
    assert.equal(query("#roundSum").textContent, "4 隊 × 2 回合 = 共 8 回合");
    assert.equal(query("#swSkip").getAttribute("aria-checked"), "true");
    assert.equal(query("#swFoulPen").getAttribute("aria-checked"), "true");
    assert.equal(query("#scVal").textContent, "3");
  });

  test("品牌快取、空白題庫與公開連結 boot 分支", async () => {
    const app = await createApp({
      brand: { t: "快取品牌名稱測試一下", s: "快取副標" },
      title: "伺服器品牌名",
      subtitle: "伺服器副標",
      location: { pathname: "/b/demo-bank" },
      lines: [],
      token: "tok-1",
      account: { user: { username: "alice" }, bank: { slug: "my-bank" } },
    });
    const { doc, bigtv, query, fetchCalls, clock } = app;
    assert.equal(query(".landing-title").textContent, "伺服器品牌名");
    assert.equal(query(".landing-sub").textContent, "伺服器副標");
    assert.equal(query(".landing-title").dataset.len, "mid");
    assert.equal(bigtv.lines.length, 0);
    // 公開連結 /b/<slug> 直接抓該題庫，不查 /api/me
    assert.equal(fetchCalls.some((c) => c.url === "/api/me"), false);
    assert.ok(fetchCalls.some((c) => c.url.includes("/api/text?b=demo-bank")));
    assert.equal(query("#btnEnter").textContent, "開始遊戲");
    clock.advance(1400); // brand-pending 的 timeout
    assert.equal(doc.documentElement.classList.contains("brand-pending"), false);

    const app2 = await createApp({
      location: { pathname: "/", search: "?b=query-bank" },
    });
    assert.ok(app2.fetchCalls.some((c) => c.url.includes("/api/text?b=query-bank")));
  });

  test("登入帳號、空白題庫主鍵導向設定頁與登出", async () => {
    const app = await createApp({
      token: "tok-abc",
      account: { user: { username: "alice" }, bank: { slug: "alice-bank", name: "Alice Bank" } },
      lines: [],
      logoutResponse: async () => jsonResponse({}, true, 200),
    });
    const { query, fetchCalls, location, bigtv } = app;
    assert.ok(fetchCalls.some((c) => c.url === "/api/me"));
    assert.ok(fetchCalls.some((c) => c.url.includes("/api/text?b=alice-bank")));
    assert.equal(query("#btnEnter").textContent, "先設定題目");
    assert.equal(query("#btnEnter").dataset.mode, "setup-bank");
    assert.equal(query("#btnEditHome").hidden, true);
    assert.equal(query("#myBank").hidden, false);
    assert.ok(query("#myBank").textContent.includes("alice"));
    assert.equal(query("#myBank").textContent.includes("登出"), true);

    // 空白題庫主鍵：單頁抽屜開啟 #adminDrawer（題庫頁），不再跳頁到 /edit
    const enter = query("#btnEnter");
    const ev = clickEvent(enter);
    enter.fire("click", ev);
    assert.equal(ev.defaultPrevented, true);
    assert.equal(ev.propagationStopped, true);
    assert.equal(query("#adminDrawer").classList.contains("on"), true);
    assert.equal(query("#adminTabBank").hidden, false);

    // 登出按鈕（async onclick）
    const logoutBtn = query("#myBank").children
      .flatMap((c) => (c && typeof c === "object" ? [c, ...(c.children ?? [])] : []))
      .find((c) => c && typeof c === "object" && c.tagName === "BUTTON");
    assert.ok(logoutBtn);
    await logoutBtn.onclick();
    assert.ok(fetchCalls.some((c) => c.url === "/api/logout"));
    assert.equal(app.storage.getItem("beasttv.token"), null);
    assert.equal(location.href, "/");
    assert.equal(bigtv.lines.length, 0);

    // 再載入一次：登入後有題目 → 主鍵仍係「開始」、設定鍵不隱藏
    const app2 = await createApp({
      token: "tok-abc",
      account: { user: { username: "bob" }, bank: { slug: "bob-bank" } },
      lines: DEFAULT_LINES,
    });
    assert.equal(app2.query("#btnEnter").textContent, "開始遊戲");
    assert.equal(app2.query("#myBank").hidden, false);
    assert.equal(app2.query("#btnEditHome").hidden, false);
  });

  test("登入失敗（ApiError 與非 ApiError）與 pullText 失敗自動重試流程", async () => {
    const app = await createApp({
      token: "expired",
      accountResponse: () => jsonResponse({}, false, 401),
      textResponse: () => jsonResponse({}, false, 500),
    });
    const { query, storage, bigtv, consoleLogs } = app;
    assert.equal(storage.getItem("beasttv.token"), null);
    assert.equal(query("#btnEnter").textContent, "開始遊戲");
    assert.equal(query("#qHint").textContent, "題目尚未連線，正在重試…");
    assert.equal(query("#btnNext").textContent, "重試載入");
    assert.equal(query("#qCount").innerHTML, "");
    assert.equal(bigtv.lines.length, 0);

    // 非 ApiError：保留 token，不拋錯
    const app2 = await createApp({
      token: "keep-me",
      accountResponse: () => { throw new TypeError("network down"); },
      lines: DEFAULT_LINES,
    });
    assert.equal(app2.storage.getItem("beasttv.token"), "keep-me");
    assert.equal(app2.query("#myBank").hidden, true);
    assert.equal(app2.bigtv.lines.length, DEFAULT_LINES.length);

    // pullText 失敗後：btnNext 手動重試、visibilitychange / focus、15 秒自動重試都會再抓
    let ok = false;
    const app3 = await createApp({
      fetch: (url) => {
        if (url.startsWith("/api/text")) return ok ? jsonResponse({ text: DEFAULT_LINES.join("\n") }) : jsonResponse({}, false, 503);
        return jsonResponse({}, false, 404);
      },
    });
    assert.equal(app3.bigtv.lines.length, 0);
    const before = app3.fetchCalls.length;
    app3.query("#btnNext").click(); // lines 為空：toast 並 void pullText()
    await flushAsync(); await flushAsync();
    assert.ok(app3.fetchCalls.length > before);
    assert.ok(app3.query("#toast").textContent.includes("重新連線中"));
    // visibilitychange / focus 在題目仍未載入時亦會重試
    let beforeRetry = app3.fetchCalls.length;
    app3.dispatchDoc("visibilitychange", makeEvent("visibilitychange"));
    await flushAsync(); await flushAsync();
    assert.ok(app3.fetchCalls.length > beforeRetry);
    beforeRetry = app3.fetchCalls.length;
    app3.dispatchWindow("focus");
    await flushAsync(); await flushAsync();
    assert.ok(app3.fetchCalls.length > beforeRetry);
    // 15 秒 interval：REMOTE.ok 仍為 false 且無局，會自動重試
    beforeRetry = app3.fetchCalls.length;
    app3.clock.advance(15000);
    await flushAsync(); await flushAsync();
    assert.ok(app3.fetchCalls.length > beforeRetry);
    // 連線恢復後成功載入
    ok = true;
    app3.dispatchWindow("focus");
    await flushAsync(); await flushAsync();
    assert.equal(app3.bigtv.lines.length, DEFAULT_LINES.length);
    assert.equal(app3.query("#btnNext").textContent, "開始遊戲");
    assert.equal(consoleLogs.length, 0);
  });

  test("舊設定遷移與 cfg 正規化：舊鍵、skipCap 0／字串、非陣列欄位與上下限", async () => {
    // 只存在舊鍵 bigtv.cfg.v3：K_CFG_OLD 逐鍵尋找並遷移
    const app = await createApp({
      seed: {
        "bigtv.cfg.v3": JSON.stringify({ teams: 99, roundsPer: 99, skipCap: 0, names: "bad", animals: "bad", custom: "bad" }),
      },
    });
    const { bigtv, query } = app;
    assert.equal(bigtv.cfg.teams, 8);
    assert.equal(bigtv.cfg.roundsPer, 5);
    assert.equal(bigtv.cfg.skipCap, 0);                    // 0 = 無限
    assert.equal(query("#scVal").textContent, "∞");
    assert.equal(query("#scPlus").disabled, true);
    assert.equal(bigtv.cfg.names.length, 8);               // 非陣列 → 重設為動物名
    assert.equal(bigtv.cfg.names[0], "青蛙隊");
    assert.equal(Array.isArray(bigtv.cfg.animals), true);
    assert.equal(bigtv.cfg.animals.length, 8);
    assert.equal(Array.isArray(bigtv.cfg.custom), true);
    assert.equal(bigtv.cfg.custom.length, 0);

    // 兩個舊鍵都存在：先命中 baishoutai.cfg.v3，reduce 短路後不再讀 bigtv.cfg.v3
    const app2 = await createApp({
      seed: {
        "baishoutai.cfg.v3": JSON.stringify({ sec: 120, skipCap: "0", teams: 1, roundsPer: 0 }),
        "bigtv.cfg.v3": JSON.stringify({ sec: 30, skipCap: 5 }),
      },
    });
    assert.equal(app2.bigtv.cfg.sec, 120);
    assert.equal(app2.bigtv.cfg.skipCap, 0);              // 字串 "0" 亦代表無限
    assert.equal(app2.bigtv.cfg.teams, 2);                // 1 → 下限 2
    assert.equal(app2.bigtv.cfg.roundsPer, 2);            // 0 → 預設 2

    // 無效值：skipCap 回預設 3、隊數與回合數回預設 2
    const app3 = await createApp({
      seed: { "beaststage.cfg.v3": JSON.stringify({ skipCap: "abc", teams: "abc", roundsPer: "abc" }) },
    });
    assert.equal(app3.bigtv.cfg.skipCap, 3);
    assert.equal(app3.bigtv.cfg.teams, 2);
    assert.equal(app3.bigtv.cfg.roundsPer, 2);
  });

  test("語言切換、設定頁流程（下一步 / 上一步 / Enter / Escape）與規則開關", async () => {
    const app = await createApp();
    const { doc, query, queryAll, steps, dotItems, dispatchDoc, bigtv, clock } = app;

    // 語言切換（home），btnLang 在 document.getElementById 取得並加 listener
    const langBtn = doc.getElementById("btnLang");
    const langLabel = langBtn.querySelector(".btn-label");
    assert.equal(langLabel.textContent, "EN");
    assert.equal(query("#teamStepperValue").textContent, "4隊");
    assert.equal(queryAll(".team-preset")[2].textContent, "4隊");
    assert.equal(queryAll(".team-preset")[2].getAttribute("aria-label"), "4 隊");
    assert.equal(queryAll(".team-preset")[2].getAttribute("aria-pressed"), "true");
    langBtn.click();
    assert.equal(doc.documentElement.lang, "en");
    assert.equal(langLabel.textContent, "中");
    assert.equal(query("#teamStepperValue").textContent, "4 teams");
    assert.equal(queryAll(".team-preset")[2].textContent, "4 teams");
    assert.equal(queryAll(".team-preset")[2].getAttribute("aria-label"), "4 teams");
    assert.equal(queryAll(".team-preset")[2].getAttribute("aria-pressed"), "true");
    assert.equal(bigtv.cfg.custom.length >= 0, true);
    langBtn.click();
    assert.equal(doc.documentElement.lang, "zh-Hant-HK");
    assert.equal(langLabel.textContent, "EN");
    assert.equal(query("#teamStepperValue").textContent, "4隊");
    assert.equal(queryAll(".team-preset")[2].textContent, "4隊");

    // 進入設定頁（btnEnter.onclick = startSetup）
    const enter = query("#btnEnter");
    enter.click();
    assert.equal(doc.body.classList.contains("is-entering"), true);
    assert.equal(bigtv.cfg.teams, 4);
    clock.advance(300);
    assert.equal(doc.body.classList.contains("is-entering"), false);
    assert.equal(doc.body.dataset.view, "setup");
    assert.equal(doc.querySelectorAll(".view").find((v) => v.id === "v-setup").classList.contains("active"), true);
    assert.equal(steps[0].classList.contains("on"), true);
    assert.equal(steps[0].hasAttribute("inert"), false);
    assert.equal(steps[1].hasAttribute("inert"), true);
    assert.equal(dotItems[0].classList.contains("cur"), true);
    assert.equal(query("#stepProgress").textContent, "第 1 步，共 1 步");
    assert.equal(query("#btnNext").textContent, "開始遊戲");
    assert.equal(query("#teamStepperValue").textContent, "4隊");
    assert.equal(query("#teamStepperValue").dataset.count, "4");

    // 規則改由後台控，前台單步直接回主頁
    query("#btnStepBack").click();
    assert.equal(doc.body.dataset.view, "home");
    assert.equal(queryAll(".view").find((v) => v.id === "v-home").classList.contains("active"), true);

    // 設定頁鍵盤：input 上非 Enter 忽略、Escape 回主頁
    enter.click();
    clock.advance(300);
    dispatchDoc("keydown", keydown("a", { target: doc.createElement("input") }));
    assert.equal(steps[0].classList.contains("on"), true);
    dispatchDoc("keydown", keydown("Escape", { target: query("#v-setup") }));
    assert.equal(doc.body.dataset.view, "home");

    // 規則開關：skipPenalty / foulPenalty / allowSkip / skipCap 循環與 sec 設定
    assert.equal(bigtv.cfg.allowSkip, true);
    query("#swSkipPen").click();
    assert.equal(bigtv.cfg.skipPenalty, true);
    assert.equal(query("#swSkipPen").getAttribute("aria-checked"), "true");
    query("#swSkipPen").click();
    assert.equal(bigtv.cfg.skipPenalty, false);
    query("#swFoulPen").click();
    assert.equal(bigtv.cfg.foulPenalty, false);
    query("#swFoulPen").click();
    assert.equal(bigtv.cfg.foulPenalty, true);
    query("#swSkip").click();
    assert.equal(bigtv.cfg.allowSkip, false);
    assert.equal(bigtv.cfg.skipPenalty, false);
    assert.equal(query("#ruleSkipPen").classList.contains("off"), true);
    assert.equal(query("#swSkipPen").disabled, true);
    assert.equal(query("#scMinus").disabled, true);
    query("#swSkipPen").click(); // allowSkip false 時早退
    assert.equal(bigtv.cfg.skipPenalty, false);
    query("#swSkip").click();
    assert.equal(bigtv.cfg.allowSkip, true);
    assert.equal(query("#ruleSkipPen").classList.contains("off"), false);
    query("#scPlus").click();
    assert.equal(bigtv.cfg.skipCap, 4);
    assert.equal(query("#scVal").textContent, "4");
    query("#scMinus").click();
    assert.equal(bigtv.cfg.skipCap, 3);
    query("#scPlus").click(); query("#scPlus").click(); query("#scPlus").click(); query("#scPlus").click(); query("#scPlus").click(); query("#scPlus").click(); query("#scPlus").click();
    assert.equal(bigtv.cfg.skipCap, 10);
    query("#scPlus").click();
    assert.equal(bigtv.cfg.skipCap, 0);
    assert.equal(query("#scVal").textContent, "∞");
    assert.equal(query("#scPlus").disabled, true);
    query("#scMinus").click();
    assert.equal(bigtv.cfg.skipCap, 10);

    // 題數、回合數、時間與隊名
    query("#teamPlus").click();
    assert.equal(bigtv.cfg.teams, 5);
    assert.equal(queryAll("#nameList input").length, 5);
    assert.equal(query("#teamInput").value, "5");
    assert.equal(query("#teamStepperValue").textContent, "5隊");
    query("#teamMinus").click();
    assert.equal(bigtv.cfg.teams, 4);
    assert.equal(query("#teamStepperValue").textContent, "4隊");
    query("#teamInput").onchange({ target: { value: "8" } });
    query("#teamInput").onchange({ target: { value: "1" } });
    assert.equal(bigtv.cfg.teams, 2);

    // 隊伍數膠囊條：2／3／4／6／8，點擊後同步 cfg、nameList 與 aria-pressed
    const presets = queryAll(".team-preset");
    assert.deepEqual(presets.map((b) => b.dataset.teams), ["2", "3", "4", "6", "8"]);
    assert.equal(presets[0].getAttribute("aria-pressed"), "true");
    assert.equal(presets[1].getAttribute("aria-pressed"), "false");
    assert.equal(presets[0].textContent, "2隊");
    presets[3].click();
    assert.equal(bigtv.cfg.teams, 6);
    assert.equal(query("#teamInput").value, "6");
    assert.equal(query("#teamStepperValue").textContent, "6隊");
    assert.equal(presets[3].getAttribute("aria-pressed"), "true");
    assert.equal(presets[0].getAttribute("aria-pressed"), "false");
    assert.equal(queryAll("#nameList input").length, 6);
    presets[2].click();
    assert.equal(bigtv.cfg.teams, 4);
    assert.equal(presets[2].getAttribute("aria-pressed"), "true");
    assert.equal(presets[3].getAttribute("aria-pressed"), "false");

    query("#rpPlus").click(); query("#rpPlus").click(); query("#rpPlus").click(); query("#rpPlus").click();
    assert.equal(bigtv.cfg.roundsPer, 5);
    query("#rpPlus").click();
    assert.equal(bigtv.cfg.roundsPer, 5);
    query("#rpInput").onchange({ target: { value: "3" } });
    assert.equal(bigtv.cfg.roundsPer, 3);
    query("#rpMinus").click();
    assert.equal(bigtv.cfg.roundsPer, 2);
    query("#rpInput").onchange({ target: { value: "0" } });
    assert.equal(bigtv.cfg.roundsPer, 2);
    query("#secInput").onchange({ target: { value: "1000" } });
    assert.equal(bigtv.cfg.sec, 600);
    query("#secInput").onchange({ target: { value: "1" } });
    assert.equal(bigtv.cfg.sec, 5);
    queryAll("#secChips button")[2].click();
    assert.equal(bigtv.cfg.sec, 90);
    assert.equal(query("#secInput").classList.contains("pop"), true);
    assert.equal(query("#secChips button").getAttribute("aria-pressed"), "false");

    // 隊名改名：手動改名鎖住；清空回復動物名
    const inputs = queryAll("#nameList input");
    inputs[0].value = "  自訂隊  ";
    inputs[0].onchange();
    assert.equal(bigtv.cfg.names[0], "自訂隊");
    assert.equal(bigtv.cfg.custom[0], true);
    assert.ok(app.storage.getItem("beaststage.cfg.v3").includes("自訂隊"));
    inputs[0].value = "";
    inputs[0].onchange();
    assert.equal(bigtv.cfg.custom[0], false);
    assert.equal(inputs[0].value, "青蛙隊");
  });

  test("設定頁單步藍圖：隊伍步進器、齒輪設定鍵與四色規則徽章即時更新", async () => {
    const app = await createApp({
      cfg: { ...DEFAULT_CFG, teams: 4, sec: 90, roundsPer: 2, allowSkip: true, skipPenalty: false, foulPenalty: true, skipCap: 3 },
      lines: DEFAULT_LINES,
    });
    const { query, queryAll, bigtv, clock, doc } = app;
    const chipTexts = () => queryAll("#rulesBanner .rule-chip").map((chip) => chip.querySelector("b").textContent);
    const chipByRule = (rule) => queryAll("#rulesBanner .rule-chip").find((chip) => chip.dataset.rule === rule);
    assert.equal(queryAll("#rulesBanner .rule-chip").length, 4);
    assert.deepEqual(chipTexts(), ["90s", "2回合/隊", "×3", "−1"]);
    assert.equal(chipByRule("time").classList.contains("rule-time"), true);
    assert.equal(chipByRule("rounds").classList.contains("rule-rounds"), true);
    assert.equal(chipByRule("skips").classList.contains("rule-skips"), true);
    assert.equal(chipByRule("penalty").classList.contains("rule-penalty"), true);
    assert.equal(query("#teamStepperValue").textContent, "4隊");

    // 步進膠囊：2–8 隊上下限、按鈕 disabled、同步 nameList 與可見隊數
    query("#teamInput").onchange({ target: { value: "8" } });
    assert.equal(bigtv.cfg.teams, 8);
    assert.equal(query("#teamStepperValue").textContent, "8隊");
    assert.equal(query("#teamPlus").disabled, true);
    assert.equal(query("#teamMinus").disabled, false);
    query("#teamPlus").click();
    assert.equal(bigtv.cfg.teams, 8);
    query("#teamInput").onchange({ target: { value: "2" } });
    assert.equal(bigtv.cfg.teams, 2);
    assert.equal(query("#teamStepperValue").textContent, "2隊");
    assert.equal(query("#teamMinus").disabled, true);
    query("#teamMinus").click();
    assert.equal(bigtv.cfg.teams, 2);
    query("#teamPlus").click();
    assert.equal(bigtv.cfg.teams, 3);
    assert.equal(query("#teamStepperValue").textContent, "3隊");
    assert.equal(queryAll("#nameList input").length, 3);

    // 齒輪設定鍵 → 開啟 #adminDrawer 的遊戲規則分頁
    query("#btnEnter").click();
    clock.advance(300);
    assert.equal(doc.body.dataset.view, "setup");
    query("#btnSetupSettings").click();
    assert.equal(query("#adminDrawer").classList.contains("on"), true);
    assert.equal(query("#adminTabRules").hidden, false);
    query("#adminClose").click();
    assert.equal(query("#adminDrawer").classList.contains("on"), false);
    assert.equal(doc.getElementById("v-setup").hasAttribute("inert"), false);

    // 規則徽章即時更新：時間、每隊回合、跳過次數、扣分
    queryAll("#secChips button").find((b) => b.dataset.sec === "30").click();
    assert.equal(chipTexts()[0], "30s");
    query("#rpPlus").click();
    assert.equal(chipTexts()[1], "3回合/隊");
    query("#scPlus").click();
    assert.equal(chipTexts()[2], "×4");
    query("#swFoulPen").click();
    assert.equal(chipTexts()[3], "0");
    assert.equal(chipByRule("penalty").classList.contains("off"), true);
    query("#swSkipPen").click();
    assert.equal(chipTexts()[3], "−1");
    assert.equal(chipByRule("penalty").classList.contains("off"), false);
    query("#swSkip").click();
    assert.equal(chipTexts()[2], "×0");
    assert.equal(chipByRule("skips").classList.contains("off"), true);
    // 多次加 skipCap 到 10 再循環，徽章顯示 ∞
    query("#swSkip").click();
    for (let i = 0; i < 7; i += 1) query("#scPlus").click();
    assert.equal(bigtv.cfg.skipCap, 0);
    assert.equal(chipTexts()[2], "∞");
    assert.equal(chipByRule("skips").classList.contains("off"), false);
    query("#swFoulPen").click();
    assert.equal(chipTexts()[3], "−1");
    // 英文模式同步更新隊數與徽章文案
    query("#btnLang").click();
    assert.equal(query("#teamStepperValue").textContent, "3 teams");
    assert.deepEqual(chipTexts(), ["30s", "3 rounds/team", "∞", "−1"]);
    assert.ok(chipByRule("time").getAttribute("title").includes("Time per round"));
    query("#btnLang").click();
    assert.equal(query("#teamStepperValue").textContent, "3隊");
  });

  test("動物選擇面板、焦點陷阱、選動物與關閉方式", async () => {
    const app = await createApp({ cfg: { ...DEFAULT_CFG, teams: 2 } });
    const { doc, query, queryAll, animalSheet, animalCancel, steps, clock, dispatchDoc, bigtv } = app;
    const enter = query("#btnEnter");
    enter.click(); clock.advance(300);
    assert.equal(steps[0].classList.contains("on"), true);

    // 開啟動物面板（第一個隊的 animal-btn）
    const animalBtn = queryAll("#nameList .animal-btn")[0];
    animalBtn.click();
    assert.equal(animalSheet.classList.contains("on"), true);
    assert.equal(queryAll("#animalGrid .animal-opt").length, 8);
    // 已被其他隊用咗的 animal 標記 aria-disabled
    const taken = queryAll("#animalGrid .animal-opt").filter((b) => b.getAttribute("aria-disabled") === "true");
    assert.ok(taken.length >= 1);
    assert.equal(doc.getElementById("v-play").hasAttribute("inert"), true);
    clock.advance(40);
    const enabled = queryAll("#animalGrid .animal-opt").filter((b) => b.getAttribute("aria-disabled") !== "true");
    assert.ok(enabled.length > 0);
    assert.equal(doc.activeElement, enabled[0]);

    // 焦點陷阱：Tab 由最後一個 focusable 回到第一個
    const focusables = animalSheet.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')
      .filter((el) => !el.disabled && el.offsetParent !== null);
    assert.ok(focusables.length >= 2);
    doc.activeElement = focusables[focusables.length - 1];
    const tabEvent = keydown("Tab", { target: doc.body });
    dispatchDoc("keydown", tabEvent);
    assert.equal(tabEvent.defaultPrevented, true);
    assert.equal(doc.activeElement, focusables[0]);
    doc.activeElement = focusables[0];
    const shiftTab = keydown("Tab", { shiftKey: true, target: doc.body });
    dispatchDoc("keydown", shiftTab);
    assert.equal(shiftTab.defaultPrevented, true);
    assert.equal(doc.activeElement, focusables[focusables.length - 1]);

    // 選擇一個未使用的動物（例如索引 2 的 penguin）
    const penguinBtn = queryAll("#animalGrid .animal-opt").find((b) => b.dataset.id === "penguin");
    assert.ok(penguinBtn);
    penguinBtn.click();
    assert.equal(bigtv.cfg.animals[0], "penguin");
    assert.equal(animalSheet.classList.contains("on"), false);
    assert.equal(doc.getElementById("v-play").hasAttribute("inert"), false);
    assert.equal(queryAll("#nameList input")[0].value, "企鵝隊");

    // 再次開啟，用 Esc 關閉；再開，用取消按鈕；再開，用背景點擊
    queryAll("#nameList .animal-btn")[0].click();
    dispatchDoc("keydown", keydown("Escape", { target: doc.body }));
    assert.equal(animalSheet.classList.contains("on"), false);
    queryAll("#nameList .animal-btn")[0].click();
    animalCancel.click();
    assert.equal(animalSheet.classList.contains("on"), false);
    queryAll("#nameList .animal-btn")[0].click();
    animalSheet.onclick(clickEvent(animalSheet));
    assert.equal(animalSheet.classList.contains("on"), false);
    queryAll("#nameList .animal-btn")[0].click();
    animalSheet.onclick(clickEvent(doc.createElement("div")));
    assert.equal(animalSheet.classList.contains("on"), true);
    // 選已被佔用的動物：selectAnimal 直接返回（可對 animal button handler 覆蓋）
    const takenNow = queryAll("#animalGrid .animal-opt").find((b) => b.getAttribute("aria-disabled") === "true");
    const before = bigtv.cfg.animals[0];
    if (takenNow && takenNow.onclick) takenNow.onclick();
    assert.equal(bigtv.cfg.animals[0], before);
  });
});

describe("app.ts UI 覆蓋：遊戲流程與鍵盤", () => {
  test("startGame、倒數、計時、fitWord、判定、撤回與遊戲中切語言", async () => {
    const longLines = [
      "這是一個非常非常長的題目文字用來測試字級自動調整與換行",
      "另一個同樣很長的題目文字讓單行字級低於門檻需要自動換行",
      "第三個很長的題目文字用來確保每一次抽題都會觸發斷行分支",
    ];
    const app = await createApp({
      cfg: { teams: 2, sec: 12, roundsPer: 1, allowSkip: true, skipPenalty: true, foulPenalty: true, skipCap: 3 },
      lines: longLines,
    });
    const { doc, query, queryAll, bigtv, clock, dispatchDoc, dispatchWindow, resizeObservers, card, pText } = app;
    const G = () => bigtv.G;

    bigtv.startGame();
    let g = G();
    assert.ok(g);
    assert.equal(g.phase, "ready");
    assert.equal(doc.body.dataset.view, "play");
    assert.equal(queryAll(".view").find((v) => v.id === "v-play").classList.contains("active"), true);
    assert.equal(query("#readyOverlay").style.display, "flex");
    assert.equal(doc.body.classList.contains("is-ready"), true);
    assert.equal(query("#rdRound").textContent, "第 1 回合，共 2 回合");
    assert.ok(query("#rdMark").innerHTML.includes("mark-img"));
    assert.equal(query("#rdTeam").textContent, "青蛙隊");
    assert.ok(query("#rdScores").innerHTML.includes("score-tile"));
    assert.equal(query("#rdScores").style["--cols"], "2");
    assert.equal(query("#rdScores").classList.contains("many"), false);
    assert.equal(query("#btnReady").style.display, "");
    assert.equal(query("#hud").classList.contains("no-skip"), false);
    assert.equal(query("#hud").classList.contains("bad-pass"), true);
    assert.equal(query("#hud").classList.contains("bad-foul"), true);
    const skipBtn = queryAll("[data-judge]").find((b) => b.dataset.judge === "skip");
    assert.equal(skipBtn.textContent, "");
    assert.equal(skipBtn.dataset.badge, "3/3");
    assert.equal(skipBtn.disabled, false);
    assert.equal(skipBtn.getAttribute("aria-label"), "跳過，剩 3 次");
    assert.equal(skipBtn.getAttribute("title"), "跳過（↓）剩 3 次");
    assert.equal(query("#btnQuitFloat").hidden, false);
    assert.equal(query("#btnQuitFloat").dataset.mode, "exit");
    assert.equal(query("#btnQuitFloat").getAttribute("aria-label"), "退出遊戲");
    assert.equal(query("#btnExit").dataset.mode, "back");
    assert.equal(query("#btnExit").getAttribute("aria-label"), "上一步");
    assert.equal(query("#btnExit").getAttribute("title"), "上一步（Esc）");
    assert.equal(query("#btnUndo").classList.contains("off"), true);
    assert.equal(query("#btnUndo").getAttribute("aria-disabled"), "true");
    assert.equal(pText.textContent, "");
    assert.ok(pText.style.fontSize);

    // 鍵盤 ArrowRight 在 ready 狀態會開始倒數
    dispatchDoc("keydown", keydown("ArrowRight", { target: doc.body }));
    assert.equal(G().sm.state, "countdown");
    assert.equal(query("#countdown").classList.contains("on"), true);
    assert.equal(query("#cdNum").textContent, "3");
    assert.ok(query("#cdTeam").innerHTML.includes("青蛙隊"));
    assert.equal(query("#btnReady").style.display, "none");
    assert.equal(query("#btnQuitFloat").hidden, true);
    clock.advance(1000);
    assert.equal(query("#cdNum").textContent, "2");
    clock.advance(1000);
    assert.equal(query("#cdNum").textContent, "1");
    clock.advance(1000);
    assert.equal(query("#cdNum").textContent, "開始");
    assert.equal(query("#cdNum").classList.contains("word"), true);
    clock.advance(1000);
    g = G();
    assert.equal(g.phase, "running");
    assert.ok(g.cur);
    assert.equal(query("#countdown").classList.contains("on"), false);
    assert.equal(query("#readyOverlay").style.display, "none");
    assert.equal(doc.body.classList.contains("is-ready"), false);
    assert.equal(pText.textContent, g.cur.t);
    assert.equal(typeof g.timerId, "number");
    assert.equal(query("#btnQuitFloat").hidden, true);
    assert.equal(query("#btnExit").dataset.mode, "exit");
    assert.equal(query("#btnExit").getAttribute("aria-label"), "退出遊戲");
    // fitWord 遇到長題目會行一輪二分搜尋並在單行 < 64 時容許斷行
    assert.equal(pText.style.whiteSpace, "normal");
    assert.ok(Number.parseFloat(pText.style.fontSize) > 0);

    // 計時器：剩 10 秒會 tick；12s 開局已屬 <=15s 橘環，<=5s 轉紅環
    clock.advance(2100);
    assert.equal(G().tickAt, 10);
    assert.equal(query("#pClock").textContent, "10");
    assert.equal(query("#btnPause").classList.contains("warn"), true);
    assert.equal(query("#btnPause").classList.contains("dead"), false);
    assert.equal(query("#btnPause").classList.contains("ring-orange"), true);
    assert.equal(query("#btnPause").classList.contains("ring-red"), false);
    assert.equal(query("#btnPause").getAttribute("data-ring-state"), "orange");
    assert.match(query("#ringProg").style.strokeDashoffset, /^\d+\.\d$/);
    clock.advance(7000);
    assert.equal(query("#btnPause").classList.contains("dead"), true);
    assert.equal(query("#btnPause").classList.contains("warn"), false);
    assert.equal(query("#btnPause").classList.contains("ring-red"), true);
    assert.equal(query("#btnPause").classList.contains("ring-orange"), false);
    assert.equal(query("#btnPause").getAttribute("data-ring-state"), "red");

    // resize / ResizeObserver 觸發 fitWord
    pText.style.fontSize = "";
    dispatchWindow("resize");
    assert.ok(pText.style.fontSize);
    const observer = resizeObservers[0];
    assert.ok(observer);
    observer.callback();
    card.clientWidth = 920;
    observer.callback();
    assert.equal(pText.style.maxWidth, "916px");

    // 開始判定：ArrowRight → act("ok")；連續按兩次（第二次被 locked 擋住）
    const scoreBefore = G().teams[0].score;
    const okBtn = queryAll("[data-judge]").find((b) => b.dataset.judge === "ok");
    dispatchDoc("keydown", keydown("ArrowRight", { target: doc.body }));
    dispatchDoc("keydown", keydown("ArrowRight", { target: doc.body }));
    assert.equal(okBtn.classList.contains("pressed"), true, "判定鍵按下時應加 pressed class");
    assert.equal(G().teams[0].ok, 1);
    assert.equal(G().teams[0].score, scoreBefore + 1);
    assert.equal(G().judged, 1);
    assert.equal(G().locked, true);
    assert.equal(query(".question").classList.contains("fx-right"), true);
    assert.equal(query("#btnUndo").classList.contains("off"), false);
    assert.equal(query("#btnUndo").classList.contains("fresh"), true);
    assert.equal(query("#btnUndo").getAttribute("aria-disabled"), "false");
    const firstCur = G().cur;
    clock.advance(190);
    assert.equal(G().locked, false);
    assert.equal(okBtn.classList.contains("pressed"), false);
    assert.notEqual(G().cur, firstCur);

    // 判定掣：skip（扣分）與 foul
    const skipJudged = queryAll("[data-judge]").find((b) => b.dataset.judge === "skip");
    skipJudged.click();
    assert.equal(G().teams[0].skip, 1);
    assert.equal(G().skipLeft, 2);
    assert.equal(G().teams[0].score, 0);
    assert.equal(skipBtn.dataset.badge, "2/3");
    assert.equal(skipBtn.getAttribute("aria-label"), "跳過，剩 2 次");
    assert.equal(query(".question").classList.contains("fx-down"), true);
    clock.advance(190);
    const foulBtn = queryAll("[data-judge]").find((b) => b.dataset.judge === "foul");
    foulBtn.click();
    assert.equal(G().teams[0].foul, 1);
    assert.equal(G().teams[0].score, -1);
    assert.equal(query(".question").classList.contains("fx-left"), true);
    assert.equal(query(".question").classList.contains("fx-bad"), true);
    clock.advance(190);
    // 無效判定名稱：act 回 false、不改分數
    const beforeInvalid = G().judged;
    skipJudged.dataset.judge = "bogus";
    skipJudged.click();
    skipJudged.dataset.judge = "skip";
    assert.equal(G().judged, beforeInvalid);

    // 遊戲中切語言：applyKeys 先重設鍵位提示，syncSkipBtn 再補上剩餘次數角標與英文文案
    doc.getElementById("btnLang").click();
    assert.equal(doc.documentElement.lang, "en");
    assert.equal(skipBtn.textContent, "");
    assert.equal(skipBtn.dataset.badge, "2/3");
    assert.equal(skipBtn.getAttribute("aria-label"), "Skip · 2 left");
    assert.equal(skipBtn.getAttribute("title"), "Skip (↓) · 2 left");
    assert.equal(query(".key-foul").getAttribute("aria-label"), "Foul");
    assert.equal(query(".key-foul").getAttribute("title"), "Foul (←)");
    assert.equal(query(".key-ok").getAttribute("title"), "Correct (→)");
    assert.equal(query("#btnUndo").getAttribute("title"), "Undo last call (↑)");
    doc.getElementById("btnLang").click();
    assert.equal(skipBtn.dataset.badge, "2/3");
    assert.equal(skipBtn.getAttribute("title"), "跳過（↓）剩 2 次");

    // 撤回鍵盤：ArrowUp 還原最後一次判定（foul）
    dispatchDoc("keydown", keydown("ArrowUp", { target: doc.body }));
    assert.equal(G().teams[0].foul, 0);
    assert.equal(G().teams[0].score, 0);
    assert.equal(G().lastUndo, null);
    assert.ok(query("#toast").textContent.includes("已撤回"));
    // 再按一次（冇可撤回）：直接 false；按鈕則 toast 提示
    assert.equal(bigtv.undoJudge(), false);
    query("#btnUndo").click();
    assert.ok(query("#toast").textContent.includes("沒有可撤回"));
  });

  test("遊戲中再開新局：清掉上一局計時器並重建 G", async () => {
    const app = await createApp({ cfg: { ...DEFAULT_CFG, teams: 2 }, lines: DEFAULT_LINES });
    const { bigtv, query, clock } = app;
    bigtv.startGame();
    query("#btnReady").click();
    clock.advance(4000);
    const first = bigtv.G;
    assert.equal(first.phase, "running");
    assert.equal(typeof first.timerId, "number");
    const token = first.timerToken;
    const tickAt = first.tickAt;
    bigtv.startGame();                    // 上一局仍在 → clearInterval + timerToken++
    assert.equal(first.timerToken, token + 1);
    assert.notEqual(bigtv.G, first);
    assert.equal(bigtv.G.phase, "ready");
    clock.advance(3000);                  // 舊計時器已清除，不會再推進舊局
    assert.equal(first.tickAt, tickAt);
  });

  test("防禦分支：空題庫開局、版面過窄、舊式狀態寫入與零分動畫", async () => {
    // 空題庫：startGame 提示後返回，不建立 G
    const empty = await createApp({ lines: [] });
    empty.bigtv.startGame();
    assert.equal(empty.bigtv.G, null);
    assert.ok(empty.query("#toast").textContent.includes("題目尚未載入"));

    const app = await createApp({ cfg: { ...DEFAULT_CFG, teams: 2 }, lines: DEFAULT_LINES });
    const { bigtv, query, card, pText, clock, dispatchWindow } = app;
    bigtv.startGame();
    query("#btnReady").click();
    clock.advance(4000);
    assert.equal(bigtv.G.phase, "running");

    // 版面過窄：fitWord 清走字級而不再計算
    pText.style.fontSize = "100px";
    card.clientWidth = 20;
    dispatchWindow("resize");
    assert.equal(pText.style.fontSize, "");
    card.clientWidth = 800;
    dispatchWindow("resize");
    assert.ok(pText.style.fontSize);

    // 舊式直接寫入 G.phase／G.paused：只警告（同一值只一次），不改狀態機
    const stateWarnings = () => app.consoleLogs.filter((line) => line.includes("[state]"));
    const warned = stateWarnings().length;
    app.run("G.phase = 'paused'; G.phase = 'paused'; G.paused = true;");
    assert.equal(bigtv.G.phase, "running");
    assert.equal(bigtv.G.paused, false);
    assert.equal(stateWarnings().length, warned + 2);

    // 零分：fmtScore 輸出 0（揭榜分數滾動已搬去 src/reveal.ts）
    assert.match(app.run("fmtScore(0)"), /0/);

    // 音效預載失敗：loadSfx reject 時經 .catch 警告，不影響流程
    // （audioCtx 喺 Node 沙箱外讀 globalThis，所以要暫時喺 global 裝一個會拋錯的 AudioContext）
    installGlobal("AudioContext", function () { throw new Error("no audio"); });
    try {
      app.run("preloadSfx(['ok'])");
      await flushAsync();
      assert.ok(app.consoleLogs.some((line) => line.includes("Unable to preload audio")));
    } finally {
      delete globalThis.AudioContext;
    }

    // 重複題目：parseText 會濾走重複行
    assert.equal(app.run("parseText('蘋果\\n蘋果\\n香蕉').length"), 2);

    // 結算分數滾動：showTurnEnd 的分數 interval 至少 tick 一次至目標值
    app.run("showTurnEnd(G.teams[0], { ok: 3, skip: 0, foul: 0, score: 3 }, ()=>{})");
    clock.advance(285);
    assert.ok(query("#teScore").innerHTML.includes("+3"));
    // 沒有 settle 時 settleAdjust 直接返回
    app.run("settleAdjust('ok', 1)");

    // 結算卡期間遊戲被清走：按「繼續」時 done callback 的 !G 守衛直接返回
    app.run("clearTurnEnd()");
    bigtv.endTurn();
    clock.advance(560 + 1250);
    app.run("G = null");
    query("#teNext").click();
    assert.equal(app.run("TE_FINISH"), null);
  });

  test("跳過次數：無限、用盡與無罰分分支", async () => {
    const app = await createApp({
      cfg: { teams: 2, sec: 30, roundsPer: 1, allowSkip: true, skipPenalty: false, foulPenalty: false, skipCap: 0 },
    });
    const { query, queryAll, bigtv, clock, doc } = app;
    bigtv.startGame();
    const skipBtn = queryAll("[data-judge]").find((b) => b.dataset.judge === "skip");
    assert.equal(skipBtn.textContent, "");
    assert.equal(skipBtn.dataset.badge, "∞");
    assert.equal(skipBtn.getAttribute("aria-label"), "跳過，不限次數");
    assert.equal(skipBtn.getAttribute("title"), "跳過（↓）不限次數");
    assert.equal(skipBtn.disabled, false);
    query("#btnReady").click();
    clock.advance(4000);
    assert.equal(bigtv.G.phase, "running");
    skipBtn.click();
    assert.equal(bigtv.G.teams[0].skip, 1);
    assert.equal(bigtv.G.teams[0].score, 0);
    assert.equal(bigtv.G.skipLeft, 0);
    assert.equal(skipBtn.disabled, false);
    assert.equal(query(".question").classList.contains("fx-down"), true);
    clock.advance(190);
    // 英文的無限次數文案（切語言時 applyKeys 先跑、syncSkipBtn 後跑，標題保留完整快捷鍵與次數）
    doc.getElementById("btnLang").click();
    assert.equal(skipBtn.textContent, "");
    assert.equal(skipBtn.dataset.badge, "∞");
    assert.equal(skipBtn.getAttribute("aria-label"), "Skip, unlimited");
    assert.equal(skipBtn.getAttribute("title"), "Skip (↓) · unlimited");
    doc.getElementById("btnLang").click();
    assert.equal(skipBtn.dataset.badge, "∞");
    assert.equal(skipBtn.getAttribute("title"), "跳過（↓）不限次數");

    // skipCap 1 + 無罰分：用完變灰，再按不會再扣次數
    const app2 = await createApp({
      cfg: { teams: 2, sec: 30, roundsPer: 1, allowSkip: true, skipPenalty: false, foulPenalty: false, skipCap: 1 },
    });
    const q2 = app2.query;
    const all2 = app2.queryAll;
    app2.bigtv.startGame();
    const skip2 = all2("[data-judge]").find((b) => b.dataset.judge === "skip");
    assert.equal(skip2.textContent, "");
    assert.equal(skip2.dataset.badge, "1/1");
    q2("#btnReady").click();
    app2.clock.advance(4000);
    skip2.click();
    assert.equal(app2.bigtv.G.teams[0].skip, 1);
    assert.equal(app2.bigtv.G.teams[0].score, 0);
    assert.equal(app2.bigtv.G.skipLeft, 0);
    assert.equal(skip2.textContent, "");
    assert.equal(skip2.dataset.badge, "0/1");
    assert.equal(skip2.disabled, true);
    assert.equal(skip2.getAttribute("aria-label"), "跳過，剩 0 次");
    assert.equal(skip2.getAttribute("title"), "跳過（↓）剩 0 次");
    app2.clock.advance(190);
    skip2.click(); // judge 的 skip guard：次數用完直接返回
    assert.equal(app2.bigtv.G.teams[0].skip, 1);
    app2.clock.advance(190);
    const foul2 = all2("[data-judge]").find((b) => b.dataset.judge === "foul");
    foul2.click();
    assert.equal(app2.bigtv.G.teams[0].foul, 1);
    assert.equal(app2.bigtv.G.teams[0].score, 0);
    assert.equal(q2(".question").classList.contains("fx-left"), true);
    assert.equal(q2(".question").classList.contains("fx-bad"), false);
  });

  test("設定頁啟動流程：launchGame 正常過場、skipLaunch 與空白題庫啟動", async () => {
    const app = await createApp({ cfg: { ...DEFAULT_CFG, teams: 2 } });
    const { doc, query, clock } = app;
    query("#btnEnter").click();
    clock.advance(300);
    assert.equal(app.run("SETUP.i"), 0);
    assert.equal(query("#btnNext").textContent, "開始遊戲");
    query("#btnNext").click(); // launchGame
    assert.equal(app.run("SETUP.busy"), true);
    assert.equal(doc.body.classList.contains("is-launch"), true);
    const veil = query("#launch");
    assert.equal(query("#vsBoard").style["--mark"], "96px");
    assert.equal(query("#vsBoard").style["--label"], "44px");
    assert.equal(query("#vsBoard").dataset.count, "2");
    assert.ok(query("#vsBoard").innerHTML.includes("vs-team"));
    assert.equal(veil.classList.contains("closed"), false);
    clock.advance(160);
    assert.equal(veil.classList.contains("closed"), true);
    clock.advance(460);
    assert.equal(veil.classList.contains("show"), true);
    clock.advance(1280);
    assert.equal(veil.classList.contains("hide"), true);
    clock.advance(80);
    assert.equal(doc.body.classList.contains("is-launch"), false);
    assert.ok(app.bigtv.G);
    assert.equal(app.bigtv.G.phase, "ready");
    assert.equal(doc.body.dataset.view, "play");
    clock.advance(140);
    assert.equal(veil.classList.contains("closed"), false);
    clock.advance(540);
    assert.equal(veil.classList.contains("done"), true);
    assert.equal(veil.classList.contains("show"), false);
    assert.equal(veil.classList.contains("hide"), false);
    assert.equal(app.run("SETUP.busy"), false);
    clock.advance(16);
    assert.equal(veil.classList.contains("done"), false);

    // startSetup 的 busy 期間點 launch → skipLaunch 直接開局
    const app2 = await createApp({ cfg: { ...DEFAULT_CFG, teams: 2 } });
    const q2 = app2.query;
    q2("#btnEnter").click();
    assert.equal(app2.run("SETUP.busy"), true);
    q2("#launch").click();
    assert.ok(app2.bigtv.G);
    assert.equal(q2("#launch").classList.contains("done"), true);
    assert.equal(q2("#launch").classList.contains("closed"), false);
    assert.equal(app2.doc.body.classList.contains("is-launch"), false);
    assert.equal(app2.doc.body.dataset.view, "play");
    assert.equal(app2.run("SETUP.busy"), false);
    app2.clock.advance(16);
    assert.equal(q2("#launch").classList.contains("done"), false);
    q2("#launch").click(); // 非 busy：不再觸發
    assert.equal(app2.bigtv.G.phase, "ready");

    // 題目未載入時 launchGame 直接 toast，不建立 G
    const app3 = await createApp({ textResponse: () => jsonResponse({}, false, 500) });
    app3.run("launchGame()");
    assert.equal(app3.bigtv.G, null);
    assert.ok(app3.query("#toast").textContent.includes("題目尚未載入"));
  });

  test("結算、覆核加減、下一回合、結果頁揭榜與返回主頁", async () => {
    const app = await createApp({
      cfg: { teams: 2, sec: 30, roundsPer: 1, allowSkip: true, skipPenalty: true, foulPenalty: true, skipCap: 3 },
      lines: DEFAULT_LINES,
    });
    const { doc, query, queryAll, bigtv, clock, dispatchDoc, judges, teStats, skipRow } = app;
    const G = () => bigtv.G;

    bigtv.startGame();
    query("#btnReady").click();
    clock.advance(4000);
    assert.equal(G().phase, "running");
    const okBtn = judges.find((b) => b.dataset.judge === "ok");
    okBtn.click(); clock.advance(190);
    okBtn.click(); clock.advance(190);
    const skipBtn = judges.find((b) => b.dataset.judge === "skip");
    skipBtn.click(); clock.advance(190);
    assert.equal(G().teams[0].ok, 2);
    assert.equal(G().teams[0].skip, 1);
    assert.equal(G().teams[0].score, 1);

    bigtv.endTurn();
    assert.equal(G().phase, "interstitial");
    assert.deepEqual(JSON.parse(JSON.stringify(G().settle)), {
      id: G().teams[0].id, name: G().teams[0].name, color: G().teams[0].color,
      ok: 2, skip: 1, foul: 0, score: 1,
    });
    const gate = query("#gate");
    assert.equal(gate.classList.contains("on"), true);
    assert.equal(gate.classList.contains("closed"), true);
    // 落閘期間：退出鍵與浮動退出鍵都不動作
    query("#btnExit").click();
    assert.equal(doc.body.dataset.view, "play");
    query("#btnQuitFloat").click();
    assert.equal(query("#exitSheet").classList.contains("on"), false);
    clock.advance(560);
    assert.equal(gate.classList.contains("text"), true);
    clock.advance(690); // CARD 由 endTurn 起算 1250ms
    assert.equal(gate.classList.contains("settle"), true);
    assert.equal(query("#teName").textContent, G().teams[0].name);
    assert.ok(query("#teMark").innerHTML.includes("mark-img"));
    assert.equal(query("#teStats").hidden, false);
    assert.equal(skipRow.hidden, false);
    assert.equal(query("#stOk").textContent, "2");
    assert.equal(query("#stSkip").textContent, "1");
    assert.equal(query("#stFoul").textContent, "0");
    // teStats 存在時 showTurnEnd 會立即 paintStats()，分數直接顯示最終值
    assert.ok(query("#teScore").innerHTML.includes("+1"));
    clock.advance(95);
    assert.ok(query("#teScore").innerHTML.includes("+1"));
    assert.equal(G().settle.score, 1);

    // 結算覆核：teStats click delegation → settleAdjust
    const okRow = doc.createElement("div");
    okRow.dataset.k = "ok";
    const okPlus = doc.createElement("button");
    okPlus.dataset.d = "1";
    okRow.appendChild(okPlus);
    teStats.appendChild(okRow);
    teStats.fire("click", clickEvent(okPlus));
    assert.equal(G().settle.ok, 3);
    assert.equal(G().settle.score, 2);
    assert.equal(G().teams[0].score, 2);
    assert.equal(G().teams[0].ok, 3);
    assert.equal(query("#stOk").textContent, "3");
    const minus = doc.createElement("button");
    minus.dataset.d = "-1";
    skipRow.appendChild(minus);
    teStats.fire("click", clickEvent(minus));
    assert.equal(G().settle.skip, 0);
    assert.equal(G().settle.score, 3);
    assert.equal(G().skipLeft, 3);
    assert.equal(G().teams[0].skip, 0);
    teStats.fire("click", clickEvent(minus)); // skip 已 0：不可再減
    assert.equal(G().settle.skip, 0);
    const badRow = doc.createElement("div");
    badRow.dataset.k = "other";
    const badBtn = doc.createElement("button");
    badBtn.dataset.d = "1";
    badRow.appendChild(badBtn);
    teStats.appendChild(badRow);
    teStats.fire("click", clickEvent(badBtn)); // 未知 kind：忽略
    assert.equal(G().settle.ok, 3);
    teStats.fire("click", clickEvent(teStats)); // 非按鈕：忽略

    // 結算完成 → 下一回合 enterReady
    query("#teNext").click();
    assert.equal(gate.classList.contains("opening"), true);
    assert.equal(gate.classList.contains("closed"), false);
    assert.equal(G().turn, 1);
    assert.equal(G().phase, "ready");
    assert.equal(query("#readyOverlay").style.display, "flex");
    assert.equal(doc.body.classList.contains("is-ready"), true);
    clock.advance(500);
    assert.equal(gate.classList.contains("on"), false);
    assert.equal(gate.classList.contains("opening"), false);

    // 第二回合：零分結算（target <= 0 的 else 分支），結束後進入結果頁
    query("#btnReady").click();
    clock.advance(4000);
    assert.equal(G().phase, "running");
    bigtv.endTurn();
    clock.advance(560 + 1250);
    assert.equal(G().settle.score, 0);
    assert.ok(query("#teScore").innerHTML.includes("+0"));
    assert.equal(query("#teScore").classList.contains("zero"), true);
    query("#teNext").click();

    assert.ok(G());
    assert.equal(doc.body.dataset.view, "result");
    assert.equal(queryAll(".view").find((v) => v.id === "v-result").classList.contains("active"), true);
    assert.ok(query("#rankList").innerHTML.includes('data-champ="1"'));
    assert.ok(query("#rSub").textContent.includes("全場答對"));
    assert.equal(query("#rankList").classList.contains("compact"), false);
    const rows = queryAll("#rankList .rk");
    assert.equal(rows.length, 2);
    assert.equal(rows[0].dataset.champ, "1");
    assert.equal(rows[1].dataset.champ, "0");
    assert.equal(rows[0].querySelector(".pt").textContent, "0");
    const root = query("#v-result");
    assert.equal(root.classList.contains("rv-ritual"), true);
    assert.equal(root.getAttribute("data-rv-act"), "1");
    assert.equal(query("#rankList").classList.contains("podium"), true);
    assert.ok(root.querySelector(".rv-curtain"));
    // 第 2 幕（1.1s 起）：由後往前逐列升台，冠軍未揭曉
    clock.advance(1100);
    assert.equal(root.getAttribute("data-rv-act"), "2");
    assert.equal(rows[1].classList.contains("in"), false);
    clock.advance(60);
    assert.equal(rows[1].classList.contains("in"), true);
    assert.equal(rows[1].classList.contains("rv-rise-in"), true);
    assert.equal(rows[0].classList.contains("in"), false);
    // 第 3 幕（4.3s）：冠軍懸念充能
    clock.advance(3140);
    assert.equal(root.getAttribute("data-rv-act"), "3");
    assert.equal(rows[0].classList.contains("is-champ"), true);
    assert.equal(rows[0].classList.contains("charging"), true);
    assert.equal(rows[0].classList.contains("rv-charging"), true);
    assert.equal(rows[0].classList.contains("flipped"), false);
    // 第 4 幕（5.9s）：冠軍反轉、皇冠、紙花 canvas 加入
    clock.advance(1600);
    assert.equal(root.getAttribute("data-rv-act"), "4");
    assert.equal(root.classList.contains("rv-burst"), true);
    assert.equal(rows[0].classList.contains("flipped"), true);
    assert.equal(rows[0].classList.contains("in"), true);
    assert.equal(rows[0].classList.contains("charging"), false);
    assert.equal(rows[0].classList.contains("rv-revealed"), true);
    assert.ok(rows[0].querySelector(".rv-crown"));
    assert.ok(query("#v-result .confetti-canvas"));
    // 第 5 幕（7.9s）：分數滾完、數據統計＋MVP 小卡、操作鍵
    clock.advance(2000);
    assert.equal(root.getAttribute("data-rv-act"), "5");
    assert.equal(rows[0].classList.contains("in"), true);
    assert.equal(rows[0].querySelector(".pt").textContent, "3");
    assert.equal(rows[1].querySelector(".pt").textContent, "0");
    assert.equal(query("#v-result .result-actions").classList.contains("on"), true);
    const summary = query("#v-result .rv-summary");
    assert.ok(summary);
    assert.equal(summary.classList.contains("on"), true);
    assert.match(summary.textContent, /數據統計/);
    assert.match(summary.textContent, /冠軍：/);
    assert.match(summary.textContent, /MVP/);
    assert.ok(query("#v-result .confetti-canvas"));
    // 5.9s 噴發嘅 canvas 3 秒後（8.9s）自動清理
    clock.advance(1100);
    assert.equal(query("#v-result .confetti-canvas"), null);

    // 結果頁 ArrowRight（已揭曉）→ 返回主頁，clearReveal 呼叫 destroy 清理
    dispatchDoc("keydown", keydown("ArrowRight", { target: doc.body }));
    assert.equal(doc.body.dataset.view, "home");
    assert.equal(G(), null);
    assert.equal(root.classList.contains("rv-ritual"), false);
    assert.equal(root.getAttribute("data-rv-act"), null);
    assert.equal(query("#v-result .rv-summary"), null);
    assert.equal(query("#v-result .rv-curtain"), null);
    assert.equal(query("#v-result .confetti-canvas"), null);
    assert.equal(query("#v-result .result-actions").classList.contains("on"), false);
    assert.equal(query("#rankList").classList.contains("podium"), false);
  });
});

describe("app.ts UI 覆蓋：主頁音效開關與多人同樂膠囊（W137）", () => {
  test("第 3 顆圓珠鍵切換音量／靜音 icon、aria-pressed、持久化與跨分頁同步", async () => {
    const app = await createApp({ seed: { "beasttv.tv.sound": "0" } });
    const { query, storage } = app;
    assert.equal(query(".landing-sub").textContent, "多人同樂 ›");
    const sound = query("#btnSound");
    assert.equal(sound.getAttribute("aria-pressed"), "false");
    assert.equal(sound.getAttribute("aria-label"), "開啟音效");
    assert.equal(sound.getAttribute("title"), "開啟音效");
    assert.ok(sound.innerHTML.includes('data-icon="mute"'));

    // 開啟音效：寫入 "1"、切回音量 icon
    sound.click();
    assert.equal(storage.getItem("beasttv.tv.sound"), "1");
    assert.equal(sound.getAttribute("aria-pressed"), "true");
    assert.equal(sound.getAttribute("aria-label"), "關閉音效");
    assert.equal(sound.getAttribute("title"), "關閉音效");
    assert.ok(sound.innerHTML.includes('data-icon="volume"'));

    // 關閉音效：寫入 "0"、切回靜音 icon
    sound.click();
    assert.equal(storage.getItem("beasttv.tv.sound"), "0");
    assert.equal(sound.getAttribute("aria-pressed"), "false");
    assert.equal(sound.getAttribute("aria-label"), "開啟音效");
    assert.ok(sound.innerHTML.includes('data-icon="mute"'));

    // 語言切換：按鈕提示與預設同名膠囊同步英文
    query("#btnLang").click();
    assert.equal(sound.getAttribute("aria-label"), "Turn sound on");
    assert.equal(query(".landing-sub").textContent, "Play together ›");

    // 其他分頁（例如 TV 設定頁）改動同一鍵：storage 事件即時同步
    storage.setItem("beasttv.tv.sound", "1");
    app.dispatchWindow("storage", { key: "beasttv.tv.sound" });
    assert.equal(sound.getAttribute("aria-pressed"), "true");
    assert.equal(sound.getAttribute("aria-label"), "Turn sound off");
    assert.ok(sound.innerHTML.includes('data-icon="volume"'));
    app.dispatchWindow("storage", { key: "beasttv.other" });
    assert.equal(sound.getAttribute("aria-label"), "Turn sound off");

    // 還原中文，避免影響後續測試的模組語言狀態
    query("#btnLang").click();
    assert.equal(sound.getAttribute("aria-label"), "關閉音效");
    assert.equal(query(".landing-sub").textContent, "多人同樂 ›");
  });
});

describe("app.ts UI 覆蓋：退出、暫停、回報與計時到期", () => {
  test("退出與暫停：backToSetup、Esc 暫停/繼續、askExit 面板與倒數暫停", async () => {
    const app = await createApp({ cfg: { ...DEFAULT_CFG, teams: 2, sec: 30, roundsPer: 2 } });
    const { doc, query, queryAll, bigtv, clock, dispatchDoc, steps } = app;
    const G = () => bigtv.G;

    // 無局時 btnExit 回主頁
    query("#btnExit").click();
    assert.equal(doc.body.dataset.view, "home");
    assert.equal(queryAll(".view").find((v) => v.id === "v-home").classList.contains("active"), true);
    // 不在 running 時 btnPause 直接返回
    query("#btnPause").click();
    assert.equal(query("#btnPause").classList.contains("paused"), false);

    // startGame 後 pristine：Escape 在 ready 會 askExit（不會 pause）
    bigtv.startGame();
    dispatchDoc("keydown", keydown("Escape", { target: doc.body }));
    assert.equal(query("#exitSheet").classList.contains("on"), true);
    assert.equal(G().paused, false);
    assert.equal(doc.getElementById("v-play").hasAttribute("inert"), true);
    clock.advance(40);
    assert.equal(doc.activeElement, query("#exitCancel"));
    // exitCancel → closeExit（canResume false 早退）
    query("#exitCancel").click();
    assert.equal(query("#exitSheet").classList.contains("on"), false);
    assert.equal(doc.getElementById("v-play").hasAttribute("inert"), false);
    assert.equal(G().paused, false);

    // pristine btnExit → backToSetup
    query("#btnExit").click();
    assert.equal(G(), null);
    assert.equal(doc.body.dataset.view, "setup");
    assert.equal(steps[0].classList.contains("on"), true);
    assert.equal(query("#readyOverlay").style.display, "none");
    assert.equal(doc.body.classList.contains("is-ready"), false);

    // 真正 running：btnPause 暫停/恢復、Esc 暫停/恢復
    bigtv.startGame();
    query("#btnReady").click();
    clock.advance(4000);
    assert.equal(G().phase, "running");
    query("#btnPause").click();
    assert.equal(G().paused, true);
    assert.equal(query("#btnPause").classList.contains("paused"), true);
    assert.equal(query("#btnPause").getAttribute("aria-label"), "繼續");
    assert.equal(query("#btnPause").getAttribute("title"), "繼續（Esc）");
    assert.ok(query("#pClock").innerHTML.includes("icon-play"));
    const pausedRemaining = G().remaining;
    const oldEnds = G().endsAt;
    clock.advance(2000);
    assert.equal(G().remaining, pausedRemaining);
    // Esc 再按：pause button resume
    dispatchDoc("keydown", keydown("Escape", { target: doc.body }));
    assert.equal(G().paused, false);
    assert.equal(query("#btnPause").getAttribute("aria-label"), "暫停");
    assert.equal(query("#btnPause").getAttribute("title"), "暫停（Esc）");
    assert.match(query("#pClock").textContent, /^\d+$/);
    assert.equal(G().endsAt, app.clock.now() + G().remaining * 1000);
    assert.ok(G().endsAt > oldEnds);
    // Esc：running → pause，再 Esc → resume
    dispatchDoc("keydown", keydown("Escape", { target: doc.body }));
    assert.equal(G().paused, true);
    assert.ok(query("#pClock").innerHTML.includes("icon-play"));
    dispatchDoc("keydown", keydown("Escape", { target: doc.body }));
    assert.equal(G().paused, false);

    // btnExit: askExit 面板
    query("#btnExit").click();
    assert.equal(query("#exitSheet").classList.contains("on"), true);
    assert.equal(G().paused, true);
    assert.ok(query("#pClock").innerHTML.includes("icon-play"));
    assert.equal(doc.getElementById("v-play").hasAttribute("inert"), true);
    assert.equal(doc.getElementById("v-setup").hasAttribute("inert"), true);
    clock.advance(40);
    assert.equal(doc.activeElement, query("#exitCancel"));
    // Esc 關閉面板並恢復
    dispatchDoc("keydown", keydown("Escape", { target: doc.body }));
    assert.equal(query("#exitSheet").classList.contains("on"), false);
    assert.equal(G().paused, false);
    assert.equal(doc.getElementById("v-play").hasAttribute("inert"), false);

    // btnQuitFloat → askExit → exitCancel
    query("#btnQuitFloat").click();
    assert.equal(query("#exitSheet").classList.contains("on"), true);
    query("#exitCancel").click();
    assert.equal(query("#exitSheet").classList.contains("on"), false);
    assert.equal(G().paused, false);

    // exitSheet click：非背景唔關；背景（target.id === "exitSheet"）才關
    query("#btnExit").click();
    const sheet = query("#exitSheet");
    sheet.fire("click", clickEvent(doc.createElement("div")));
    assert.equal(sheet.classList.contains("on"), true);
    sheet.fire("click", clickEvent(sheet));
    assert.equal(sheet.classList.contains("on"), false);
    assert.equal(G().paused, false);

    // exitConfirm → closeExit + doExit 回主頁
    query("#btnExit").click();
    query("#exitConfirm").click();
    assert.equal(sheet.classList.contains("on"), false);
    assert.equal(G(), null);
    assert.equal(doc.body.dataset.view, "home");
    assert.equal(query("#readyOverlay").style.display, "none");
    assert.equal(doc.body.classList.contains("is-ready"), false);

    // 倒數中退出：paused-countdown → closeExit 走 wasCountdown 分支
    bigtv.startGame();
    app.run("G.turn = 1");
    query("#btnReady").click();
    clock.advance(500);
    assert.equal(G().sm.state, "countdown");
    assert.equal(query("#countdown").classList.contains("on"), true);
    query("#btnExit").click();
    assert.equal(G().sm.state, "paused-countdown");
    assert.equal(query("#exitSheet").classList.contains("on"), true);
    clock.advance(2000);
    assert.equal(G().sm.state, "paused-countdown");
    query("#exitCancel").click();
    assert.equal(query("#exitSheet").classList.contains("on"), false);
    assert.equal(G().sm.state, "countdown");
    assert.equal(G().paused, false);
  });

  test("回報問題：成功、失敗、local storage 記錄與 diag 狀態", async () => {
    let reportOk = true;
    const app = await createApp({
      cfg: { ...DEFAULT_CFG, teams: 2, sec: 30, roundsPer: 1 },
      fetch: (url) => {
        if (url.startsWith("/api/text")) return jsonResponse({ text: DEFAULT_LINES.join("\n") });
        if (url === "/api/report") return reportOk ? jsonResponse({}, true, 200) : jsonResponse({}, false, 500);
        return jsonResponse({}, false, 404);
      },
    });
    const { query, bigtv, fetchCalls, storage } = app;
    await bigtv.reportProblem("blank-question");
    let calls = fetchCalls.filter((c) => c.url === "/api/report");
    assert.equal(calls.length, 1);
    const first = JSON.parse(calls[0].init.body);
    assert.equal(first.kind, "blank-question");
    assert.equal(first.state, null);
    assert.ok(Array.isArray(first.log));
    assert.equal(first.cfg.teams, 2);
    assert.equal(typeof first.ts, "string");
    assert.ok(query("#toast").textContent.includes("已回報"));
    const saved = JSON.parse(storage.getItem("beasttv.reports"));
    assert.equal(saved.length, 1);
    assert.equal(saved[0].kind, "blank-question");

    // 有局：state 序列化（cur null / 欄位）
    bigtv.startGame();
    await bigtv.reportProblem("");
    calls = fetchCalls.filter((c) => c.url === "/api/report");
    const second = JSON.parse(calls.at(-1).init.body);
    assert.equal(second.kind, "blank-question");
    assert.equal(second.state.phase, "ready");
    assert.equal(second.state.turn, 0);
    assert.equal(second.state.cur, null);
    assert.equal(second.state.judged, 0);
    assert.equal(second.state.left, 30);
    assert.equal(second.state.paused, false);
    assert.equal(JSON.parse(storage.getItem("beasttv.reports")).length, 2);

    // 失敗：仍存本機，toast 提示未送出
    reportOk = false;
    await bigtv.reportProblem("blank-question");
    assert.ok(query("#toast").textContent.includes("回報未送出"));
    calls = fetchCalls.filter((c) => c.url === "/api/report");
    assert.equal(calls.length, 3);
    assert.equal(JSON.parse(storage.getItem("beasttv.reports")).length, 3);
    // 遊戲中「回報問題」按鈕已移除；API 仍可由程式的 reportProblem() 呼叫
    assert.equal(app.run("typeof reportProblem"), "function");
  });

  test("計時器到期自動 endTurn，REDUCE 模式跳過揭榜動畫", async () => {
    const app = await createApp({
      cfg: { ...DEFAULT_CFG, teams: 2, sec: 5, roundsPer: 1, allowSkip: true, skipPenalty: false, foulPenalty: true, skipCap: 3 },
      reducedMotion: true,
      lines: DEFAULT_LINES,
    });
    const { doc, query, queryAll, bigtv, clock } = app;
    const G = () => bigtv.G;
    bigtv.startGame();
    query("#btnReady").click();
    clock.advance(2800); // REDUCE: BEAT 700 × 4
    assert.equal(G().phase, "running");
    clock.advance(5000); // 計時器到期：startTimer 自動 endTurn
    assert.equal(G().phase, "interstitial");
    assert.equal(query("#gate").classList.contains("on"), true);
    assert.equal(query("#gate").classList.contains("closed"), true);
    clock.advance(80); // REDUCE: HIT 80
    assert.equal(query("#gate").classList.contains("text"), true);
    clock.advance(220); // REDUCE: CARD 300
    assert.equal(query("#gate").classList.contains("settle"), true);
    assert.equal(query("#readyOverlay").style.display, "none");
    assert.ok(query("#teScore").innerHTML.includes("+0"));
    assert.equal(query("#teScore").classList.contains("zero"), true);

    // closeTurnEnd：REDUCE timeout 40ms
    query("#teNext").click();
    assert.equal(query("#gate").classList.contains("opening"), true);
    assert.equal(G().turn, 1);
    assert.equal(G().phase, "ready");
    clock.advance(40);
    assert.equal(query("#gate").classList.contains("on"), false);

    // 第二回合：0 vs 0 平手，REDUCE 直接定格第 5 幕，唔開紙花／唔震動
    query("#btnReady").click();
    clock.advance(2800);
    assert.equal(G().phase, "running");
    bigtv.endTurn();
    clock.advance(80 + 220);
    assert.equal(query("#gate").classList.contains("settle"), true);
    query("#teNext").click();
    assert.equal(doc.body.dataset.view, "result");
    assert.equal(query("#v-result .result-actions").classList.contains("on"), true);
    const root = query("#v-result");
    assert.equal(root.classList.contains("rv-ritual"), true);
    assert.equal(root.classList.contains("rv-reduced"), true);
    assert.equal(root.classList.contains("rv-finale"), true);
    assert.equal(root.getAttribute("data-rv-act"), "5");
    assert.equal(root.querySelector(".rv-curtain"), null);
    assert.equal(root.querySelector(".confetti-canvas"), null);
    assert.equal(root.classList.contains("rv-shake"), false);
    const rows = queryAll("#rankList .rk");
    assert.equal(rows.length, 2);
    assert.equal(rows[0].dataset.champ, "1");
    assert.equal(rows[1].dataset.champ, "1");
    assert.equal(rows[0].querySelector(".pt").textContent, "0");
    assert.equal(rows[1].querySelector(".pt").textContent, "0");
    for (const row of rows) {
      assert.equal(row.classList.contains("flipped"), true);
      assert.equal(row.classList.contains("rv-revealed"), true);
      assert.ok(row.querySelector(".rv-crown"));
    }
    const summary = query("#v-result .rv-summary");
    assert.ok(summary);
    assert.equal(summary.classList.contains("on"), true);
    assert.match(summary.textContent, /並列冠軍/);
    assert.match(summary.textContent, /MVP/);
    // 結果頁 ArrowRight（REDUCE 已 done）→ 返回主頁，destroy 清理圖層
    app.dispatchDoc("keydown", keydown("ArrowRight", { target: doc.body }));
    assert.equal(doc.body.dataset.view, "home");
    assert.equal(G(), null);
    assert.equal(root.classList.contains("rv-ritual"), false);
    assert.equal(query("#v-result .rv-summary"), null);
    assert.equal(query("#v-result .result-actions").classList.contains("on"), false);
  });

  test("倒數環 UI Kit 三段狀態：60s 藍 → <=15s 橘外圍光暈 → <=5s 紅，暫停保留色階", async () => {
    const app = await createApp({
      cfg: { ...DEFAULT_CFG, teams: 2, sec: 60, roundsPer: 1 },
      lines: DEFAULT_LINES,
    });
    const { query, bigtv, clock } = app;
    const ring = query("#btnPause");
    const prog = query("#ringProg");
    bigtv.startGame();
    query("#btnReady").click();
    clock.advance(4000);
    assert.equal(bigtv.G.phase, "running");
    assert.equal(ring.classList.contains("ring-blue"), true);
    assert.equal(ring.classList.contains("warn"), false);
    assert.equal(ring.classList.contains("dead"), false);
    assert.equal(ring.getAttribute("data-ring-state"), "blue");
    assert.equal(ring.getAttribute("data-ring-paused"), "false");
    assert.equal(query("#pClock").textContent, "60");
    assert.equal(prog.style.strokeDashoffset, "0.0");

    clock.advance(45_000); // 剩 15 秒
    assert.equal(ring.classList.contains("ring-blue"), false);
    assert.equal(ring.classList.contains("ring-orange"), true);
    assert.equal(ring.classList.contains("warn"), true);
    assert.equal(ring.classList.contains("dead"), false);
    assert.equal(ring.getAttribute("data-ring-state"), "orange");
    assert.equal(query("#pClock").textContent, "15");
    assert.equal(prog.style.strokeDashoffset, (2 * Math.PI * 16 * 0.75).toFixed(1));

    clock.advance(10_000); // 剩 5 秒
    assert.equal(ring.classList.contains("ring-orange"), false);
    assert.equal(ring.classList.contains("ring-red"), true);
    assert.equal(ring.classList.contains("dead"), true);
    assert.equal(ring.classList.contains("warn"), false);
    assert.equal(ring.getAttribute("data-ring-state"), "red");
    assert.equal(query("#pClock").textContent, "5");

    // 暫停：保留紅色資料狀態但加 paused，時鐘變播放圖示
    query("#btnPause").click();
    assert.equal(bigtv.G.paused, true);
    assert.equal(ring.classList.contains("paused"), true);
    assert.equal(ring.getAttribute("data-ring-paused"), "true");
    assert.equal(ring.getAttribute("data-ring-state"), "red");
    assert.ok(query("#pClock").innerHTML.includes("icon-play"));

    query("#btnPause").click();
    assert.equal(bigtv.G.paused, false);
    assert.equal(ring.classList.contains("paused"), false);
    assert.equal(ring.getAttribute("data-ring-paused"), "false");
    assert.match(query("#pClock").textContent, /^\d+$/);
  });

  test("結果頁：ArrowRight／Enter／點擊快轉，重複鍵、其他鍵與按鈕點擊忽略", async () => {
    // A：ArrowRight 快轉到終局，再按 ArrowRight 返回主頁
    const app = await createApp({ cfg: { ...DEFAULT_CFG, teams: 2 }, lines: DEFAULT_LINES });
    const { doc, query, queryAll, bigtv } = app;
    bigtv.startGame();
    app.run("G.teams[0].score = 5; G.teams[0].ok = 5; G.teams[1].score = 2; G.teams[1].ok = 2; G.sm.force(State.INTERSTITIAL);");
    bigtv.endGame();
    assert.equal(doc.body.dataset.view, "result");
    const rows = queryAll("#rankList .rk");
    assert.equal(rows.length, 2);
    assert.equal(rows[0].classList.contains("in"), false);
    const root = query("#v-result");
    assert.equal(root.getAttribute("data-rv-act"), "1");

    app.dispatchDoc("keydown", keydown("ArrowRight", { repeat: true }));
    app.dispatchDoc("keydown", keydown("a"));
    const buttonTarget = doc.createElement("button");
    query("#v-result").fire("click", clickEvent(buttonTarget));
    assert.equal(root.getAttribute("data-rv-act"), "1");
    assert.equal(query("#v-result .result-actions").classList.contains("on"), false);

    app.dispatchDoc("keydown", keydown("ArrowRight", { target: doc.body }));
    assert.equal(query("#v-result .result-actions").classList.contains("on"), true);
    assert.equal(rows[0].querySelector(".pt").textContent, "5");
    assert.equal(rows[1].querySelector(".pt").textContent, "2");
    assert.equal(rows[0].classList.contains("in"), true);
    assert.equal(root.getAttribute("data-rv-act"), "5");
    assert.equal(root.classList.contains("rv-finale"), true);
    assert.ok(query("#v-result .rv-summary").classList.contains("on"));
    // 快轉都會噴一次紙花（非 reduced-motion）
    assert.ok(query("#v-result .confetti-canvas"));
    // 已完結後 ArrowRight → 返回主頁，destroy 清走 canvas／圖層
    app.dispatchDoc("keydown", keydown("ArrowRight", { target: doc.body }));
    assert.equal(doc.body.dataset.view, "home");
    assert.equal(bigtv.G, null);
    assert.equal(query("#v-result .confetti-canvas"), null);
    assert.equal(root.classList.contains("rv-ritual"), false);
    assert.equal(query("#v-result .rv-summary"), null);
    // 無局時 endGame 直接返回
    bigtv.endGame();
    assert.equal(doc.body.dataset.view, "home");

    // B：非按鈕點擊快轉；按鈕點擊忽略
    const clickApp = await createApp({ cfg: { ...DEFAULT_CFG, teams: 2 }, lines: DEFAULT_LINES });
    clickApp.bigtv.startGame();
    clickApp.run("G.teams[0].score = 4; G.teams[0].ok = 4; G.teams[1].score = 1; G.teams[1].ok = 1; G.sm.force(State.INTERSTITIAL);");
    clickApp.bigtv.endGame();
    const clickRoot = clickApp.query("#v-result");
    clickRoot.fire("click", clickEvent(clickApp.doc.createElement("button")));
    assert.equal(clickApp.query("#v-result .result-actions").classList.contains("on"), false);
    const divTarget = clickApp.doc.createElement("div");
    clickRoot.fire("click", clickEvent(divTarget));
    assert.equal(clickApp.query("#v-result .result-actions").classList.contains("on"), true);
    assert.equal(clickApp.queryAll("#rankList .rk")[0].querySelector(".pt").textContent, "4");
    assert.equal(clickRoot.getAttribute("data-rv-act"), "5");
    assert.ok(clickRoot.querySelector(".confetti-canvas"));
    // 已揭曉後再點無效
    clickRoot.fire("click", clickEvent(divTarget));
    assert.equal(clickRoot.getAttribute("data-rv-act"), "5");
    clickApp.query("#btnBackHome").click();
    assert.equal(clickApp.doc.body.dataset.view, "home");
    assert.equal(clickRoot.classList.contains("rv-ritual"), false);
    assert.equal(clickApp.query("#v-result .confetti-canvas"), null);

    // C：Enter（OK）快轉；key repeat 忽略
    const keyApp = await createApp({ cfg: { ...DEFAULT_CFG, teams: 2 }, lines: DEFAULT_LINES });
    keyApp.bigtv.startGame();
    keyApp.run("G.teams[0].score = 3; G.teams[0].ok = 3; G.teams[1].score = 1; G.teams[1].ok = 1; G.sm.force(State.INTERSTITIAL);");
    keyApp.bigtv.endGame();
    keyApp.dispatchDoc("keydown", keydown("Enter", { repeat: true }));
    assert.equal(keyApp.query("#v-result").getAttribute("data-rv-act"), "1");
    keyApp.dispatchDoc("keydown", keydown("Enter"));
    assert.equal(keyApp.query("#v-result").getAttribute("data-rv-act"), "5");
    assert.equal(keyApp.query("#v-result .result-actions").classList.contains("on"), true);
    assert.equal(keyApp.queryAll("#rankList .rk")[0].querySelector(".pt").textContent, "3");
    assert.ok(keyApp.query("#v-result .rv-summary").classList.contains("on"));
    assert.ok(keyApp.query("#v-result .confetti-canvas"));
    keyApp.query("#btnBackHome").click();
    assert.equal(keyApp.doc.body.dataset.view, "home");
    assert.equal(keyApp.query("#v-result .confetti-canvas"), null);
  });

  test("結果頁兩種離開路徑（再玩一局／返回主頁）都會 destroy 清理，且不再有調整隊伍", async () => {
    const makeResult = async () => {
      const app = await createApp({ cfg: { ...DEFAULT_CFG, teams: 2 }, lines: DEFAULT_LINES });
      assert.equal(app.doc.unique.has("#btnAdjustTeams"), false);
      app.bigtv.startGame();
      app.run("G.teams[0].score = 6; G.teams[0].ok = 6; G.teams[1].score = 1; G.teams[1].ok = 1; G.sm.force(State.INTERSTITIAL);");
      app.bigtv.endGame();
      app.clock.advance(8000); // 第 5 幕：canvas／皇冠／統計卡／爆發圖層全部在生
      assert.ok(app.query("#v-result .confetti-canvas"));
      assert.ok(app.query("#v-result .rv-summary"));
      assert.ok(app.query("#v-result .rv-curtain"));
      assert.ok(app.query("#rankList .rv-crown"));
      return app;
    };

    // 再玩一局
    const again = await makeResult();
    again.query("#btnPlayAgain").click();
    assert.equal(again.query("#v-result").classList.contains("rv-ritual"), false);
    assert.equal(again.query("#v-result .confetti-canvas"), null);
    assert.equal(again.query("#v-result .rv-summary"), null);
    assert.equal(again.query("#v-result .rv-curtain"), null);
    assert.equal(again.query("#rankList .rv-crown"), null);
    assert.equal(again.query("#v-result .result-actions").classList.contains("on"), false);

    // 返回主頁
    const home = await makeResult();
    home.query("#btnBackHome").click();
    assert.equal(home.doc.body.dataset.view, "home");
    assert.equal(home.bigtv.G, null);
    assert.equal(home.query("#v-result").classList.contains("rv-ritual"), false);
    assert.equal(home.query("#v-result .confetti-canvas"), null);
    assert.equal(home.query("#v-result .rv-summary"), null);
    assert.equal(home.query("#v-result .rv-curtain"), null);
    assert.equal(home.query("#rankList .rv-crown"), null);
  });

  test("結果頁五幕：逐列 tick、懸念鼓聲、爆發 snare／whoosh／champion BGM、快轉停鼓與 clean 清理", async () => {
    const spy = `
      globalThis.__sfx = [];
      globalThis.__bgmWanted = false;
      sfx = (name, vol) => __sfx.push(["sfx", name, vol]);
      drumRoll = (duration) => __sfx.push(["drum", duration]);
      stopDrumRoll = () => __sfx.push(["stopDrum"]);
      bgm = (name, vol) => { __sfx.push(["bgm", name, vol]); __bgmWanted = true; };
      isBgmWanted = () => __bgmWanted;
    `;
    const drain = (app) => JSON.parse(app.run("JSON.stringify(__sfx.splice(0))"));

    const app = await createApp({ cfg: { ...DEFAULT_CFG, teams: 2 }, lines: DEFAULT_LINES });
    app.bigtv.startGame();
    app.run("G.teams[0].score=5; G.teams[0].ok=5; G.teams[1].score=2; G.teams[1].ok=2; G.sm.force(State.INTERSTITIAL);");
    app.run(spy);
    app.bigtv.endGame();
    assert.deepEqual(drain(app), []);
    app.clock.advance(1160);
    assert.deepEqual(drain(app), [["sfx", "tick", 0.5]]);
    app.clock.advance(4300 - 1160);
    assert.deepEqual(drain(app), [["drum", 1.6]]);
    app.clock.advance(1600);
    assert.deepEqual(drain(app), [
      ["sfx", "tick", 0.5],
      ["stopDrum"],
      ["sfx", "snare", 0.9],
      ["sfx", "whoosh", 0.45],
      ["bgm", "champion", 0.42],
    ]);
    app.clock.advance(2000);
    assert.deepEqual(drain(app), [["stopDrum"], ["sfx", "tick", 0.62]]);

    // 鼓聲中按 OK（Enter）快轉：停鼓、tick、起 champion BGM（未經 act 4 唔會 snare／whoosh）
    const fast = await createApp({ cfg: { ...DEFAULT_CFG, teams: 2 }, lines: DEFAULT_LINES });
    fast.bigtv.startGame();
    fast.run("G.teams[0].score=5; G.teams[0].ok=5; G.teams[1].score=2; G.teams[1].ok=2; G.sm.force(State.INTERSTITIAL);");
    fast.run(spy);
    fast.bigtv.endGame();
    fast.clock.advance(4400);
    assert.deepEqual(drain(fast), [["sfx", "tick", 0.5], ["drum", 1.6]]);
    fast.dispatchDoc("keydown", keydown("Enter"));
    assert.deepEqual(drain(fast), [
      ["stopDrum"],
      ["sfx", "tick", 0.62],
      ["bgm", "champion", 0.42],
    ]);
    fast.query("#btnBackHome").click();
    assert.deepEqual(drain(fast), [["stopDrum"]]);
    assert.equal(fast.query("#v-result .confetti-canvas"), null);
  });

  test("鍵盤快捷鍵設定：keyRows 點擊、監聽新鍵、撞鍵交換、忽略修飾鍵與重設", async () => {
    const app = await createApp({ cfg: DEFAULT_CFG });
    const { query, queryAll, doc, dispatchDoc } = app;
    const keyRows = query("#keyRows");
    // 點擊非 .key-chip：忽略
    keyRows.fire("click", clickEvent(doc.createElement("div")));
    assert.equal(keyRows.innerHTML.includes("listening"), false);
    // 點擊 skip chip：進入聽鍵模式
    const chip = doc.createElement("button");
    chip.className = "key-chip";
    chip.dataset.k = "skip";
    keyRows.fire("click", clickEvent(chip));
    assert.ok(keyRows.innerHTML.includes("listening"));
    assert.ok(keyRows.innerHTML.includes("按鍵…"));
    // 修飾鍵忽略（仍 listening）
    dispatchDoc("keydown", keydown("Shift", { target: doc.body }));
    assert.ok(keyRows.innerHTML.includes("listening"));
    // Escape 取消
    dispatchDoc("keydown", keydown("Escape", { target: doc.body }));
    assert.equal(keyRows.innerHTML.includes("listening"), false);

    // 再聽 skip，按 KeyS → 更新 KKEYS.skip 並存檔、更新按鈕 title
    keyRows.fire("click", clickEvent(chip));
    dispatchDoc("keydown", keydown("KeyS", { code: "KeyS", target: doc.body }));
    assert.equal(app.run("KKEYS.skip"), "KeyS");
    assert.equal(JSON.parse(app.storage.getItem("beasttv.keys")).skip, "KeyS");
    assert.equal(query(".key-pass").getAttribute("title"), "跳過 (S)");
    assert.equal(keyRows.innerHTML.includes("listening"), false);

    // 撞鍵交換：聽 ok，按 KeyS（目前 skip 用）→ ok=KeyS、skip=ArrowRight
    const okChip = doc.createElement("button");
    okChip.className = "key-chip";
    okChip.dataset.k = "ok";
    keyRows.fire("click", clickEvent(okChip));
    dispatchDoc("keydown", keydown("KeyS", { code: "KeyS", target: doc.body }));
    assert.equal(app.run("KKEYS.ok"), "KeyS");
    assert.equal(app.run("KKEYS.skip"), "ArrowRight");
    assert.equal(keyRows.innerHTML.includes("listening"), false);
    // 無 listening 時普通 keydown 不會被 capture handler 阻止
    const normalEv = keydown("KeyZ", { code: "KeyZ", target: doc.body });
    dispatchDoc("keydown", normalEv);
    assert.equal(normalEv.defaultPrevented, false);

    // 重設預設
    query("#keysReset").click();
    assert.equal(app.run("KKEYS.ok"), "ArrowRight");
    assert.equal(app.run("KKEYS.skip"), "ArrowDown");
    assert.equal(app.run("KKEYS.foul"), "ArrowLeft");
    assert.equal(app.run("KKEYS.undo"), "ArrowUp");
    assert.equal(JSON.parse(app.storage.getItem("beasttv.keys")).ok, "ArrowRight");
    assert.ok(queryAll(".key-chip").length >= 0);
  });

  test("輸入防抖 click 與 pointerdown / 首次 pointerdown 音效 preload", async () => {
    const app = await createApp();
    const { doc, query } = app;
    app.clock.advance(50); // 令 performance.now() > 0，__tapAt 才會被視為已設定
    const btn = doc.createElement("button");
    btn.id = "testBtn";
    const ev1 = clickEvent(btn);
    doc.fire("click", ev1);
    assert.equal(ev1.defaultPrevented, false);
    assert.ok(btn.__tapAt >= 0);
    app.clock.advance(100);
    const ev2 = clickEvent(btn);
    doc.fire("click", ev2);
    assert.equal(ev2.defaultPrevented, true);
    assert.equal(ev2.propagationStopped, true);
    app.clock.advance(300);
    const ev3 = clickEvent(btn);
    doc.fire("click", ev3);
    assert.equal(ev3.defaultPrevented, false);
    // 非按鈕 / 非連結：忽略
    const div = doc.createElement("div");
    const ev4 = clickEvent(div);
    doc.fire("click", ev4);
    assert.equal(ev4.defaultPrevented, false);

    // pointerdown：正常按鈕、disabled、data-judge、非按鈕
    const dispatchPointer = (target) => {
      const event = makeEvent("pointerdown", { target });
      doc.fire("pointerdown", event);
      return event;
    };
    dispatchPointer(btn);
    const disabled = doc.createElement("button");
    disabled.disabled = true;
    dispatchPointer(disabled);
    const judge = doc.createElement("button");
    judge.dataset.judge = "ok";
    dispatchPointer(judge);
    dispatchPointer(div);
    // 首次 pointerdown 的 once preload listener 已於上方觸發；再派發 keydown 亦唔會拋錯
    doc.fire("keydown", keydown("KeyA", { code: "KeyA", target: doc.body }));
    assert.equal(query("#btnExit") !== null, true);
  });

  test("遊戲鍵盤：ArrowDown / ArrowLeft 判定、activeElement 守衛與 interstitial ArrowRight 關閉結算", async () => {
    const app = await createApp({ cfg: { ...DEFAULT_CFG, teams: 2, sec: 30, roundsPer: 1 } });
    const { doc, query, bigtv, clock, dispatchDoc } = app;
    bigtv.startGame();
    query("#btnReady").click();
    clock.advance(4000);
    assert.equal(bigtv.G.phase, "running");

    // INPUT focus：忽略
    doc.activeElement = doc.createElement("input");
    dispatchDoc("keydown", keydown("ArrowDown", { target: doc.activeElement }));
    assert.equal(bigtv.G.teams[0].skip, 0);
    doc.activeElement = doc.body;
    // v-play 非 active：忽略
    bigtv.showView("v-home");
    dispatchDoc("keydown", keydown("ArrowDown", { target: doc.body }));
    assert.equal(bigtv.G.teams[0].skip, 0);
    bigtv.showView("v-play");
    // repeat：忽略
    dispatchDoc("keydown", keydown("ArrowDown", { repeat: true, target: doc.body }));
    assert.equal(bigtv.G.teams[0].skip, 0);
    // ArrowDown → skip
    dispatchDoc("keydown", keydown("ArrowDown", { target: doc.body }));
    assert.equal(bigtv.G.teams[0].skip, 1);
    clock.advance(190);
    // ArrowLeft → foul
    dispatchDoc("keydown", keydown("ArrowLeft", { target: doc.body }));
    assert.equal(bigtv.G.teams[0].foul, 1);
    clock.advance(190);
    // 未知鍵：不動作
    const before = bigtv.G.judged;
    dispatchDoc("keydown", keydown("KeyQ", { target: doc.body }));
    assert.equal(bigtv.G.judged, before);
    // 進行中再按方向鍵（canJudge false 時不動作）：先 endTurn 進 interstitial
    bigtv.endTurn();
    clock.advance(560 + 690);
    assert.equal(bigtv.G.phase, "interstitial");
    dispatchDoc("keydown", keydown("ArrowRight", { target: doc.body }));
    assert.equal(bigtv.G.phase, "ready");
    assert.equal(bigtv.G.turn, 1);
  });
});

describe("app.ts UI 覆蓋：設計系統圖示按鈕", () => {
  test("adminCopyShare 純圖示：複製後切 check 圖示與「已複製」提示，1.6 秒後還原 link", async () => {
    const app = await createApp();
    const { query, clock } = app;
    const btn = query("#adminCopyShare");
    assert.ok(btn);
    assert.equal(typeof btn.onclick, "function");
    btn.click();
    assert.ok(btn.innerHTML.includes('data-icon="check"'));
    assert.equal(btn.getAttribute("aria-label"), "已複製");
    assert.equal(btn.getAttribute("title"), "已複製");
    clock.advance(1600);
    assert.ok(btn.innerHTML.includes('data-icon="link"'));
    assert.equal(btn.getAttribute("aria-label"), "複製連結");
    assert.equal(btn.getAttribute("title"), "複製連結");
  });

  test("英文模式下 adminCopyShare 的圖示提示文字使用英文翻譯", async () => {
    const app = await createApp();
    const { doc, query, clock } = app;
    const btn = query("#adminCopyShare");
    const langBtn = query("#btnLang");
    if (doc.documentElement.lang !== "en") langBtn.click();
    btn.click();
    assert.equal(btn.getAttribute("aria-label"), "Copied");
    assert.equal(btn.getAttribute("title"), "Copied");
    clock.advance(1600);
    assert.equal(btn.getAttribute("aria-label"), "Copy link");
    assert.equal(btn.getAttribute("title"), "Copy link");
    langBtn.click();
    assert.equal(doc.documentElement.lang, "zh-Hant-HK");
  });
});

describe("app.ts UI 覆蓋：全屏管理抽屜遊戲規則分頁（W140）", () => {
  test("已儲存膠囊、儲存中／成功狀態、雙欄規則摘要與時間即時更新", async () => {
    const app = await createApp({
      cfg: { ...DEFAULT_CFG, teams: 4, roundsPer: 2, sec: 90, allowSkip: true, skipPenalty: false, foulPenalty: true, skipCap: 3 },
      token: "tok-admin",
      account: { user: { username: "admin" }, bank: { slug: "admin-bank", name: "Admin Bank" } },
      lines: DEFAULT_LINES,
    });
    const { query, queryAll, clock, fetchCalls, storage } = app;
    assert.equal(query("#roundSum").textContent, "4 隊 × 2 回合 = 共 8 回合");
    assert.equal(query("#rulesEstTime").textContent, "約 12 分鐘");

    // 開啟管理抽屜（頂部預設綠色「已儲存」膠囊）並切到遊戲規則分頁
    query("#btnEditHome").click();
    assert.equal(query("#adminDrawer").classList.contains("on"), true);
    assert.equal(query("#adminState").textContent, "已儲存");
    assert.equal(query("#adminState").classList.contains("ok"), true);
    app.run('switchAdminTab("rules")');
    assert.equal(query("#adminTabRules").hidden, false);
    assert.equal(query("#adminTabBank").hidden, true);
    assert.equal(query("#adminState").textContent, "已儲存");
    assert.equal(query("#adminState").classList.contains("ok"), true);

    // 每隊回合 +：摘要即時更新，並顯示儲存中
    query("#rpPlus").click();
    assert.equal(query("#rpInput").value, "3");
    assert.equal(query("#roundSum").textContent, "4 隊 × 3 回合 = 共 12 回合");
    assert.equal(query("#rulesEstTime").textContent, "約 18 分鐘");
    assert.equal(query("#adminState").textContent, "儲存中…");
    assert.equal(query("#adminState").classList.contains("busy"), true);
    assert.equal(query("#adminState").classList.contains("on"), true);

    // 800ms debounce 後 PUT 成功 → 返回綠色已儲存
    clock.advance(800);
    await flushAsync(); await flushAsync(); await flushAsync();
    assert.equal(query("#adminState").textContent, "已儲存");
    assert.equal(query("#adminState").classList.contains("ok"), true);
    assert.equal(query("#adminState").classList.contains("busy"), false);
    const put = fetchCalls.find((c) => c.url.includes("/api/text") && c.init?.method === "PUT");
    assert.ok(put, "應以 PUT 儲存題庫與規則");
    const savedRules = JSON.parse(put.init.body).rules;
    assert.equal(savedRules.roundsPer, 3);
    assert.equal(savedRules.sec, 90);
    assert.equal(storage.getItem("beaststage.cfg.v3").includes('"roundsPer":3'), true);

    // 每回合時間 120 秒：大字、膠囊選中與預估分鐘更新
    query("#secInput").onchange({ target: { value: "120" } });
    assert.equal(query("#secInput").value, "120");
    assert.equal(query("#rulesEstTime").textContent, "約 24 分鐘");
    assert.equal(queryAll("#secChips button").find((b) => b.dataset.sec === "120").getAttribute("aria-pressed"), "true");
    assert.equal(queryAll("#secChips button").find((b) => b.dataset.sec === "90").getAttribute("aria-pressed"), "false");
    clock.advance(800);
    await flushAsync(); await flushAsync();
    assert.equal(query("#adminState").textContent, "已儲存");

    // 關閉「可以跳過」：子項與扣分開關變灰並停用，再開回復
    query("#swSkip").click();
    assert.equal(query("#ruleSkipCap").classList.contains("off"), true);
    assert.equal(query("#ruleSkipPen").classList.contains("off"), true);
    assert.equal(query("#swSkipPen").disabled, true);
    assert.equal(query("#scMinus").disabled, true);
    assert.equal(query("#scPlus").disabled, true);
    assert.equal(query("#adminState").classList.contains("busy"), true);
    query("#swSkip").click();
    assert.equal(query("#ruleSkipCap").classList.contains("off"), false);
    assert.equal(query("#swSkipPen").disabled, false);
    assert.equal(query("#scVal").textContent, "3");
  });
});
