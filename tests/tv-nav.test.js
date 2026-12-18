/**
 * src/tv-nav.ts 單元測試
 *
 * 覆蓋：
 * 1. TV 模式偵測（?tv=1 / Android + TV|SmartTV UA）
 * 2. 最近鄰方向導航（格狀、同排優先、無候選、零尺寸、同分 DOM 順序）
 * 3. 可聚焦元素掃描（補 tabindex=0、排除 disabled/inert/aria-disabled/tabindex=-1/零尺寸、
 *    v-play 不啟用、sheet 覆蓋目前 view）
 * 4. initTvNav / refreshTvNav / 鍵盤攔截（方向鍵移動、Enter/Select/OK 觸發 click、v-play 不搶鍵）
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  isTvMode,
  nearestTargetIndex,
  scanTvFocusables,
  initTvNav,
  refreshTvNav,
} from "../src/tv-nav.ts";

/* ---------- 測試用精簡 DOM ---------- */

function rect(left, top, width, height) {
  return { left, top, right: left + width, bottom: top + height, width, height };
}

function makeClassList(initial = []) {
  const set = new Set(initial);
  return {
    add(...names) {
      for (const name of names) {
        for (const part of String(name).split(/\s+/)) if (part) set.add(part);
      }
    },
    remove(...names) { for (const name of names) set.delete(name); },
    contains(name) { return set.has(name); },
    toggle(name, force) {
      const on = force === undefined ? !set.has(name) : !!force;
      if (on) set.add(name); else set.delete(name);
      return on;
    },
  };
}

function makeElement(options = {}) {
  const {
    tag = "div",
    rect: box = rect(0, 0, 100, 40),
    attrs = {},
    classes = [],
  } = options;
  const attributes = new Map(Object.entries(attrs).map(([k, v]) => [k, String(v)]));
  const el = {
    tagName: tag.toUpperCase(),
    nodeType: 1,
    parentElement: null,
    children: [],
    ownerDocument: null,
    classList: makeClassList(classes),
    hidden: Object.prototype.hasOwnProperty.call(attrs, "hidden"),
    disabled: Object.prototype.hasOwnProperty.call(attrs, "disabled"),
    clickCount: 0,
    _rect: box,
    _focusableChildren: [],
    getAttribute(name) { return attributes.has(name) ? attributes.get(name) : null; },
    setAttribute(name, value) { attributes.set(name, String(value)); },
    hasAttribute(name) { return attributes.has(name); },
    removeAttribute(name) { attributes.delete(name); },
    querySelectorAll() { return el._focusableChildren; },
    getBoundingClientRect() { return el._rect; },
    focus() { if (el.ownerDocument) el.ownerDocument.activeElement = el; },
    scrollIntoView() {},
    click() { el.clickCount += 1; },
  };
  return el;
}

function attachChildren(root, doc, children) {
  root.ownerDocument = doc;
  root._focusableChildren = children;
  for (const child of children) {
    if (!child.ownerDocument) child.ownerDocument = doc;
    if (!child.parentElement) child.parentElement = root;
  }
  return root;
}

function makeView(doc, children = [], options = {}) {
  const root = makeElement({
    tag: "section",
    rect: rect(0, 0, 1280, 720),
    classes: options.classes ?? [],
  });
  return attachChildren(root, doc, children);
}

function makeDocument(options = {}) {
  const body = makeElement({ tag: "body", rect: rect(0, 0, 1280, 720) });
  const listeners = new Map();
  const doc = {
    body,
    activeElement: options.activeElement ?? body,
    _views: options.views ?? [],
    _overlays: options.overlays ?? [],
    _listeners: listeners,
    addEventListener(type, fn, capture = false) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push({ fn, capture: !!capture });
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (!list) return;
      const index = list.findIndex((entry) => entry.fn === fn);
      if (index >= 0) list.splice(index, 1);
    },
    querySelectorAll(selector) {
      // scanTvFocusables 只用以下兩類選擇器；測試直接對應到預先配置的清單
      if (selector.includes("#v-home.active")) return doc._views;
      if (selector.includes(".sheet-wrap.on")) return doc._overlays;
      return [];
    },
  };
  body.ownerDocument = doc;
  body.parentElement = null;
  return doc;
}

const KEY_CODES = { ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, Enter: 13 };

function makeKeyEvent(key, props = {}) {
  const event = {
    key,
    keyCode: props.keyCode ?? KEY_CODES[key] ?? 0,
    defaultPrevented: false,
    propagationStopped: false,
    immediateStopped: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    repeat: false,
    isComposing: false,
    preventDefault() { event.defaultPrevented = true; },
    stopPropagation() { event.propagationStopped = true; },
    stopImmediatePropagation() { event.immediateStopped = true; },
  };
  return Object.assign(event, props);
}

function pressKey(doc, key, props = {}) {
  const event = makeKeyEvent(key, props);
  for (const entry of [...(doc._listeners.get("keydown") ?? [])]) entry.fn(event);
  return event;
}

function TV_WINDOW(search = "", userAgent = "Mozilla/5.0 (Linux; Android 12; SmartTV)") {
  return { location: { search }, navigator: { userAgent } };
}

/* ---------- 1. TV 模式偵測 ---------- */

describe("isTvMode", () => {
  test("?tv=1 先決啟用；其他值或無參數不啟用", () => {
    assert.equal(isTvMode("?tv=1", ""), true);
    assert.equal(isTvMode("?foo=bar&tv=1", ""), true);
    assert.equal(isTvMode("tv=1", ""), true);
    assert.equal(isTvMode("?tv=0", ""), false);
    assert.equal(isTvMode("?tv=true", ""), false);
    assert.equal(isTvMode("", ""), false);
  });

  test("Android TV / SmartTV UA 啟用；Android 手機或其他 UA 不啟用", () => {
    assert.equal(isTvMode("", "Mozilla/5.0 (Linux; Android 12; BRAVIA 4K GB) AppleWebKit/537.36 TV"), true);
    assert.equal(isTvMode("", "Mozilla/5.0 (Linux; Android 12; SmartTV) AppleWebKit/537.36"), true);
    assert.equal(isTvMode("", "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile"), false);
    assert.equal(isTvMode("", "Mozilla/5.0 (Linux; SmartTV) AppleWebKit/537.36"), false);
    assert.equal(isTvMode("", "Mozilla/5.0 (X11; Linux x86_64)"), false);
  });
});

/* ---------- 2. 最近鄰方向導航 ---------- */

describe("nearestTargetIndex", () => {
  const grid = [
    rect(0, 0, 100, 40), rect(160, 0, 100, 40), rect(320, 0, 100, 40),
    rect(0, 80, 100, 40), rect(160, 80, 100, 40), rect(320, 80, 100, 40),
    rect(0, 160, 100, 40), rect(160, 160, 100, 40), rect(320, 160, 100, 40),
  ];

  test("3×3 格狀由中心向四方向選到直接鄰居", () => {
    const center = grid[4];
    assert.equal(nearestTargetIndex("right", center, grid), 5);
    assert.equal(nearestTargetIndex("left", center, grid), 3);
    assert.equal(nearestTargetIndex("up", center, grid), 1);
    assert.equal(nearestTargetIndex("down", center, grid), 7);
  });

  test("同排候選優先於較近但偏移大的對角候選", () => {
    const origin = rect(0, 0, 100, 40);
    const farAligned = rect(200, 0, 100, 40);
    const closerButDiagonal = rect(60, 90, 100, 40);
    assert.equal(nearestTargetIndex("right", origin, [farAligned, closerButDiagonal]), 0);
  });

  test("對角候選若偏移足夠小仍可勝出", () => {
    const origin = rect(0, 0, 100, 40);
    const farAligned = rect(200, 0, 100, 40);
    const slightlyDiagonal = rect(60, 25, 100, 40);
    assert.equal(nearestTargetIndex("right", origin, [farAligned, slightlyDiagonal]), 1);
  });

  test("忽略反方向、同中心與零尺寸候選", () => {
    const origin = rect(0, 0, 100, 40);
    const candidates = [
      rect(-120, 0, 100, 40),
      rect(0, 0, 100, 40),
      rect(200, 0, 0, 40),
      rect(160, 0, 100, 40),
    ];
    assert.equal(nearestTargetIndex("right", origin, candidates), 3);
  });

  test("無方向候選回 -1，同分取 DOM 順序較前", () => {
    const origin = rect(100, 100, 100, 40);
    assert.equal(nearestTargetIndex("down", origin, [rect(0, 0, 100, 40), rect(100, 0, 100, 40)]), -1);
    assert.equal(
      nearestTargetIndex("right", origin, [rect(300, 100, 100, 40), rect(300, 100, 100, 40)]),
      0,
    );
  });
});

/* ---------- 3. 掃描可聚焦元素 ---------- */

describe("scanTvFocusables", () => {
  test("v-home：掃描各類可聚焦元素、補 tabindex=0、排除不可用元素", () => {
    const doc = makeDocument();
    const button = makeElement({ tag: "button", rect: rect(0, 0, 120, 48) });
    const dataFocusable = makeElement({ tag: "div", rect: rect(0, 60, 120, 48), attrs: { "data-focusable": "" } });
    const stepPill = makeElement({ tag: "button", rect: rect(0, 120, 120, 48), classes: ["step-pill"] });
    const animal = makeElement({ tag: "button", rect: rect(0, 180, 120, 48), classes: ["animal"] });
    const disabled = makeElement({ tag: "button", rect: rect(0, 240, 120, 48), attrs: { disabled: "" } });
    const ariaDisabled = makeElement({ tag: "button", rect: rect(0, 300, 120, 48), attrs: { "aria-disabled": "true" } });
    const negativeTab = makeElement({ tag: "button", rect: rect(0, 360, 120, 48), attrs: { tabindex: "-1" } });
    const inertBox = makeElement({ tag: "div", rect: rect(0, 420, 300, 60), attrs: { inert: "" } });
    const insideInert = makeElement({ tag: "button", rect: rect(0, 420, 120, 48) });
    insideInert.parentElement = inertBox;
    const zeroSize = makeElement({ tag: "button", rect: rect(0, 500, 120, 0) });

    const home = makeView(doc, [
      button, dataFocusable, stepPill, animal, disabled, ariaDisabled, negativeTab, insideInert, zeroSize,
    ]);
    inertBox.parentElement = home;
    doc._views = [home];
    const found = scanTvFocusables(doc);
    assert.deepEqual(found, [button, dataFocusable, stepPill, animal]);
    for (const el of found) assert.equal(el.getAttribute("tabindex"), "0");
    assert.equal(disabled.getAttribute("tabindex"), null);
    assert.equal(ariaDisabled.getAttribute("tabindex"), null);
    assert.equal(negativeTab.getAttribute("tabindex"), "-1");
    assert.equal(insideInert.getAttribute("tabindex"), null);
    assert.equal(zeroSize.getAttribute("tabindex"), null);
  });

  test("v-setup：略過 inert 的非作用中步驟，只保留作用中步驟", () => {
    const doc = makeDocument();
    const oldStep = makeElement({ tag: "section", attrs: { inert: "" } });
    const oldBtn = makeElement({ tag: "button", rect: rect(0, 0, 120, 48) });
    oldBtn.parentElement = oldStep;
    const activeBtn = makeElement({ tag: "button", rect: rect(0, 80, 120, 48) });
    const setup = makeView(doc, [oldBtn, activeBtn]);
    oldStep.parentElement = setup;
    const docWithSetup = makeDocument({ views: [setup] });

    const found = scanTvFocusables(docWithSetup);
    assert.deepEqual(found, [activeBtn]);
    assert.equal(activeBtn.getAttribute("tabindex"), "0");
    assert.equal(oldBtn.getAttribute("tabindex"), null);
  });

  test("v-play active 且沒有開啟面板時不掃描任何元素", () => {
    const doc = makeDocument();
    const hudButton = makeElement({ tag: "button", rect: rect(0, 600, 200, 80) });
    doc.activeElement = hudButton;
    assert.deepEqual(scanTvFocusables(doc), []);
    assert.equal(hudButton.getAttribute("tabindex"), null);
  });

  test("已開啟 sheet 覆蓋目前 view；關閉後恢復掃描 view", () => {
    const doc = makeDocument();
    const homeBtn = makeElement({ tag: "button", rect: rect(0, 0, 120, 48) });
    const home = makeView(doc, [homeBtn]);
    const cancel = makeElement({ tag: "button", rect: rect(100, 300, 160, 50) });
    const confirm = makeElement({ tag: "button", rect: rect(280, 300, 160, 50) });
    const sheet = makeView(doc, [cancel, confirm], { classes: ["sheet-wrap", "on"] });
    const shell = makeDocument({ views: [home], overlays: [sheet] });

    assert.deepEqual(scanTvFocusables(shell), [cancel, confirm]);
    assert.equal(cancel.getAttribute("tabindex"), "0");
    assert.equal(confirm.getAttribute("tabindex"), "0");
    assert.equal(homeBtn.getAttribute("tabindex"), null);

    shell._overlays = [];
    assert.deepEqual(scanTvFocusables(shell), [homeBtn]);
    assert.equal(homeBtn.getAttribute("tabindex"), "0");
  });
});

/* ---------- 4. 初始化、重新掃描與鍵盤行為 ---------- */

function makeNavEnvironment() {
  const doc = makeDocument();
  const btnA = makeElement({ tag: "button", rect: rect(0, 0, 120, 48) });
  const btnB = makeElement({ tag: "button", rect: rect(200, 0, 120, 48) });
  const btnC = makeElement({ tag: "button", rect: rect(0, 100, 120, 48) });
  const home = makeView(doc, [btnA, btnB, btnC]);
  doc._views = [home];
  btnA.focus();
  return { doc, home, btnA, btnB, btnC };
}

describe("initTvNav / refreshTvNav / 鍵盤", () => {
  test("非 TV 模式不加 body.tv、不掛 keydown listener、refresh 無作用", () => {
    const { doc } = makeNavEnvironment();
    const enabled = initTvNav(doc, {
      location: { search: "" },
      navigator: { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)" },
    });
    assert.equal(enabled, false);
    assert.equal(doc.body.classList.contains("tv"), false);
    assert.equal(doc._listeners.get("keydown")?.length ?? 0, 0);
    assert.deepEqual(refreshTvNav(), []);
  });

  test("?tv=1：加 body.tv、方向鍵最近鄰移動、Enter/OK 觸發 click", () => {
    const { doc, btnA, btnB, btnC } = makeNavEnvironment();
    const enabled = initTvNav(doc, TV_WINDOW("?tv=1", "Mozilla/5.0 (X11; Linux x86_64)"));
    assert.equal(enabled, true);
    assert.equal(doc.body.classList.contains("tv"), true);
    assert.equal(doc._listeners.get("keydown")?.length, 1);
    assert.equal(doc._listeners.get("keydown")[0].capture, true);
    assert.equal(btnA.getAttribute("tabindex"), "0");
    assert.equal(btnB.getAttribute("tabindex"), "0");
    assert.equal(btnC.getAttribute("tabindex"), "0");

    let event = pressKey(doc, "ArrowRight");
    assert.equal(doc.activeElement, btnB);
    assert.equal(event.defaultPrevented, true);
    assert.equal(event.propagationStopped, true);
    assert.equal(event.immediateStopped, true);

    pressKey(doc, "ArrowRight");
    assert.equal(doc.activeElement, btnB, "右邊無候選時留在原位");

    btnA.focus();
    pressKey(doc, "ArrowDown");
    assert.equal(doc.activeElement, btnC);

    btnA.focus();
    pressKey(doc, "ArrowLeft");
    assert.equal(doc.activeElement, btnA);

    btnB.focus();
    event = pressKey(doc, "Enter");
    assert.equal(btnB.clickCount, 1);
    assert.equal(event.defaultPrevented, true);
    assert.equal(event.immediateStopped, true);

    event = pressKey(doc, "Enter", { repeat: true });
    assert.equal(btnB.clickCount, 1, "按住重複的 Enter 不再點擊");
    assert.equal(event.defaultPrevented, true);

    btnA.focus();
    pressKey(doc, "OK");
    assert.equal(btnA.clickCount, 1, "Smart TV OK 鍵觸發 click");

    btnA.focus();
    pressKey(doc, "Unidentified", { keyCode: 13 });
    assert.equal(btnA.clickCount, 2, "keyCode 13 fallback 觸發 click");

    btnA.focus();
    pressKey(doc, "Unidentified", { keyCode: 39 });
    assert.equal(doc.activeElement, btnB, "keyCode 39 fallback 向右移動");
  });

  test("焦點不在 TV 範圍時，第一下方向鍵先聚焦第一個可聚焦元素", () => {
    const { doc, btnA } = makeNavEnvironment();
    initTvNav(doc, TV_WINDOW("?tv=1"));
    doc.activeElement = doc.body;
    const event = pressKey(doc, "ArrowDown");
    assert.equal(doc.activeElement, btnA);
    assert.equal(event.defaultPrevented, true);
  });

  test("Android + SmartTV UA 自動啟用 TV 模式", () => {
    const { doc } = makeNavEnvironment();
    const ua = "Mozilla/5.0 (Linux; Android 12; SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36";
    assert.equal(initTvNav(doc, TV_WINDOW("", ua)), true);
    assert.equal(doc.body.classList.contains("tv"), true);
    assert.equal(doc._listeners.get("keydown")?.length, 1);
  });

  test("v-play（無 sheet）完全不攔截方向鍵與 Enter，交給遊戲判定", () => {
    const doc = makeDocument();
    const hudButton = makeElement({ tag: "button", rect: rect(0, 600, 200, 80) });
    doc.activeElement = hudButton;
    assert.equal(initTvNav(doc, TV_WINDOW("?tv=1")), true);
    assert.equal(doc.body.classList.contains("tv"), true);

    const arrow = pressKey(doc, "ArrowLeft");
    assert.equal(arrow.defaultPrevented, false);
    assert.equal(arrow.propagationStopped, false);
    assert.equal(arrow.immediateStopped, false);
    assert.equal(doc.activeElement, hudButton);

    const enter = pressKey(doc, "Enter");
    assert.equal(enter.defaultPrevented, false);
    assert.equal(hudButton.clickCount, 0);
    assert.deepEqual(refreshTvNav(), []);
  });

  test("v-play 上開啟 exit sheet 時改為導航 sheet；關閉後恢復不攔截", () => {
    const doc = makeDocument();
    const cancel = makeElement({ tag: "button", rect: rect(100, 300, 160, 50) });
    const confirm = makeElement({ tag: "button", rect: rect(280, 300, 160, 50) });
    const sheet = makeView(doc, [cancel, confirm], { classes: ["sheet-wrap", "center", "on"] });
    doc._overlays = [sheet];
    cancel.focus();

    assert.equal(initTvNav(doc, TV_WINDOW("?tv=1")), true);
    assert.deepEqual(scanTvFocusables(doc), [cancel, confirm]);
    assert.equal(cancel.getAttribute("tabindex"), "0");
    assert.equal(confirm.getAttribute("tabindex"), "0");

    let event = pressKey(doc, "ArrowRight");
    assert.equal(doc.activeElement, confirm);
    assert.equal(event.defaultPrevented, true);
    assert.equal(event.immediateStopped, true);

    pressKey(doc, "Enter");
    assert.equal(confirm.clickCount, 1);

    doc._overlays = [];
    assert.deepEqual(refreshTvNav(), []);
    const closedEvent = pressKey(doc, "ArrowLeft");
    assert.equal(closedEvent.defaultPrevented, false, "sheet 關閉後方向鍵交還遊戲");
  });
});

/* ---------- 5. 覆蓋率邊界（審查 W110 要求） ---------- */

describe("tv-nav 邊界與覆蓋率", () => {
  test("URLSearchParams 拋錯時安全退回 UA 判斷", () => {
    const Original = globalThis.URLSearchParams;
    try {
      globalThis.URLSearchParams = function () { throw new Error("boom"); };
      assert.equal(isTvMode("?tv=1", ""), false);
      assert.equal(isTvMode("?tv=1", "Mozilla/5.0 (Linux; Android 12; SmartTV)"), true);
    } finally {
      globalThis.URLSearchParams = Original;
    }
  });

  test("零尺寸 origin 回 -1；rect 缺少 width/height 時用 right/bottom 計算", () => {
    assert.equal(nearestTargetIndex("right", rect(0, 0, 0, 0), [rect(100, 0, 10, 10)]), -1);
    const origin = { left: 0, top: 0, right: 100, bottom: 40, width: Number.NaN, height: Number.NaN };
    const candidate = { left: 200, top: 0, right: 300, bottom: 40, width: Number.NaN, height: Number.NaN };
    assert.equal(nearestTargetIndex("right", origin, [candidate]), 0);
  });

  test("getComputedStyle 為 hidden / display:none / pointer-events:none 的元素被排除", () => {
    const doc = makeDocument();
    const visible = makeElement({ tag: "button", rect: rect(0, 0, 120, 48) });
    const visibilityHidden = makeElement({ tag: "button", rect: rect(0, 60, 120, 48) });
    const displayNone = makeElement({ tag: "button", rect: rect(0, 120, 120, 48) });
    const pointerNone = makeElement({ tag: "button", rect: rect(0, 180, 120, 48) });
    const home = makeView(doc, [visible, visibilityHidden, displayNone, pointerNone]);
    doc._views = [home];
    doc.defaultView = {
      getComputedStyle(el) {
        if (el === visibilityHidden) return { visibility: "hidden", display: "block", pointerEvents: "auto" };
        if (el === displayNone) return { visibility: "visible", display: "none", pointerEvents: "auto" };
        if (el === pointerNone) return { visibility: "visible", display: "block", pointerEvents: "none" };
        return { visibility: "visible", display: "block", pointerEvents: "auto" };
      },
    };
    const found = scanTvFocusables(doc);
    assert.deepEqual(found, [visible]);
    for (const el of [visibilityHidden, displayNone, pointerNone]) {
      assert.equal(el.getAttribute("tabindex"), null);
    }
  });

  test("空白／非數字 tabindex 補成 0；重複候選、aria-hidden／hidden 祖先與無 rect 元素略過", () => {
    const doc = makeDocument();
    const blankTab = makeElement({ tag: "button", rect: rect(0, 0, 120, 48), attrs: { tabindex: "" } });
    const nonNumericTab = makeElement({ tag: "button", rect: rect(0, 60, 120, 48), attrs: { tabindex: "abc" } });
    const ariaAncestor = makeElement({ tag: "div", attrs: { "aria-hidden": "true" } });
    const insideAria = makeElement({ tag: "button", rect: rect(0, 120, 120, 48) });
    insideAria.parentElement = ariaAncestor;
    const hiddenAncestor = makeElement({ tag: "div", attrs: { hidden: "" } });
    const insideHidden = makeElement({ tag: "button", rect: rect(0, 180, 120, 48) });
    insideHidden.parentElement = hiddenAncestor;
    const noRectFn = makeElement({ tag: "button", rect: rect(0, 240, 120, 48) });
    noRectFn.getBoundingClientRect = undefined;
    const nullRect = makeElement({ tag: "button", rect: rect(0, 300, 120, 48) });
    nullRect.getBoundingClientRect = () => null;

    const home = makeView(doc, [
      blankTab, nonNumericTab, blankTab, insideAria, insideHidden, noRectFn, nullRect,
    ]);
    ariaAncestor.parentElement = home;
    hiddenAncestor.parentElement = home;
    doc._views = [home];

    const found = scanTvFocusables(doc);
    assert.deepEqual(found, [blankTab, nonNumericTab]);
    assert.equal(blankTab.getAttribute("tabindex"), "0");
    assert.equal(nonNumericTab.getAttribute("tabindex"), "0");
    assert.equal(insideAria.getAttribute("tabindex"), null);
    assert.equal(insideHidden.getAttribute("tabindex"), null);
    assert.equal(noRectFn.getAttribute("tabindex"), null);
    assert.equal(nullRect.getAttribute("tabindex"), null);
  });

  test("initTvNav 對 null／缺 body 的文件、null window 安全返回 false；scan 對壞輸入回空", () => {
    assert.equal(initTvNav(null, TV_WINDOW("?tv=1")), false);
    assert.equal(initTvNav(undefined, TV_WINDOW("?tv=1")), false);
    assert.equal(initTvNav({}, TV_WINDOW("?tv=1")), false);
    assert.equal(initTvNav({ body: null }, TV_WINDOW("?tv=1")), false);
    const { doc } = makeNavEnvironment();
    assert.equal(initTvNav(doc, null), false);
    assert.equal(doc.body.classList.contains("tv"), false);

    assert.deepEqual(scanTvFocusables(null), []);
    assert.deepEqual(scanTvFocusables(undefined), []);
    assert.deepEqual(scanTvFocusables({}), []);
    const badRoot = makeElement({ tag: "section" });
    badRoot.querySelectorAll = undefined;
    assert.deepEqual(scanTvFocusables(makeDocument({ views: [badRoot] })), []);
  });

  test("INPUT / TEXTAREA / SELECT / contentEditable 聚焦或為事件目標時 Enter 不攔截", () => {
    const doc = makeDocument();
    const button = makeElement({ tag: "button", rect: rect(0, 0, 120, 48) });
    const input = makeElement({ tag: "input", rect: rect(0, 60, 200, 40) });
    const textarea = makeElement({ tag: "textarea", rect: rect(0, 110, 200, 80) });
    const select = makeElement({ tag: "select", rect: rect(0, 200, 200, 40) });
    const editable = makeElement({ tag: "div", rect: rect(0, 250, 200, 40), attrs: { contenteditable: "true" } });
    editable.isContentEditable = true;
    const editablePlain = makeElement({
      tag: "div", rect: rect(0, 300, 200, 40), attrs: { contenteditable: "plaintext-only" },
    });
    const editableEmpty = makeElement({ tag: "div", rect: rect(0, 350, 200, 40), attrs: { contenteditable: "" } });
    const home = makeView(doc, [button, input, textarea, select, editable, editablePlain, editableEmpty]);
    doc._views = [home];
    assert.equal(initTvNav(doc, TV_WINDOW("?tv=1")), true);

    const cases = [
      ["INPUT", input],
      ["TEXTAREA", textarea],
      ["SELECT", select],
      ["contentEditable property", editable],
      ["contenteditable=plaintext-only", editablePlain],
      ["contenteditable=''", editableEmpty],
    ];
    for (const [label, field] of cases) {
      field.focus();
      const event = pressKey(doc, "Enter");
      assert.equal(event.defaultPrevented, false, `${label} 的 Enter 要正常冒泡`);
      assert.equal(event.propagationStopped, false, `${label} 的 Enter 不應被停止`);
      assert.equal(field.clickCount, 0, `${label} 不應被 tv-nav click()`);
    }

    button.focus();
    const targeted = pressKey(doc, "Enter", { target: textarea });
    assert.equal(targeted.defaultPrevented, false, "event.target 為 TEXTAREA 時亦不攔截");
    assert.equal(button.clickCount, 0);

    const normal = pressKey(doc, "Enter");
    assert.equal(normal.defaultPrevented, true);
    assert.equal(button.clickCount, 1);

    const selectKey = pressKey(doc, "Select");
    assert.equal(selectKey.defaultPrevented, true);
    assert.equal(button.clickCount, 2, "TV Select 鍵仍然觸發 click");
  });

  test("focus 不支援 options 時退回無參數 focus；scrollIntoView 拋錯不影響導航", () => {
    const { doc, btnA, btnB } = makeNavEnvironment();
    const focusCalls = [];
    const scrollCalls = [];
    btnB.focus = (options) => {
      focusCalls.push(options);
      if (focusCalls.length === 1) throw new Error("options not supported");
      doc.activeElement = btnB;
    };
    btnB.scrollIntoView = (options) => {
      scrollCalls.push(options);
      throw new Error("scroll options not supported");
    };
    assert.equal(initTvNav(doc, TV_WINDOW("?tv=1")), true);
    btnA.focus();
    const event = pressKey(doc, "ArrowRight");
    assert.equal(doc.activeElement, btnB);
    assert.equal(event.defaultPrevented, true);
    assert.equal(focusCalls.length, 2);
    assert.deepEqual(focusCalls[0], { preventScroll: true });
    assert.equal(focusCalls[1], undefined);
    assert.equal(scrollCalls.length, 1);
    assert.deepEqual(scrollCalls[0], { block: "nearest", inline: "nearest" });
  });

  test("focus 完全失敗且沒有 scrollIntoView 時，方向鍵仍安全處理", () => {
    const { doc, btnA, btnB } = makeNavEnvironment();
    btnB.focus = () => { throw new Error("focus blocked"); };
    btnB.scrollIntoView = undefined;
    assert.equal(initTvNav(doc, TV_WINDOW("?tv=1")), true);
    btnA.focus();
    const event = pressKey(doc, "ArrowRight");
    assert.equal(event.defaultPrevented, true);
    assert.equal(doc.activeElement, btnA);
  });

  test("keyCode 40/38/37 fallback 與重複 init 不重複掛 listener", () => {
    const { doc, btnA, btnB, btnC } = makeNavEnvironment();
    assert.equal(initTvNav(doc, TV_WINDOW("?tv=1")), true);
    assert.equal(initTvNav(doc, TV_WINDOW("?tv=1")), true);
    assert.equal(doc._listeners.get("keydown")?.length, 1);

    btnA.focus();
    pressKey(doc, "Unidentified", { keyCode: 40 });
    assert.equal(doc.activeElement, btnC, "keyCode 40 = 向下");
    pressKey(doc, "Unidentified", { keyCode: 38 });
    assert.equal(doc.activeElement, btnA, "keyCode 38 = 向上");
    btnB.focus();
    pressKey(doc, "Unidentified", { keyCode: 37 });
    assert.equal(doc.activeElement, btnA, "keyCode 37 = 向左");
  });

  test("忽略無關按鍵、defaultPrevented、修飾鍵與輸入法組字；無焦點時 Enter 不攔截、方向鍵聚焦首項", () => {
    const { doc, btnA } = makeNavEnvironment();
    assert.equal(initTvNav(doc, TV_WINDOW("?tv=1")), true);
    btnA.focus();

    let event = pressKey(doc, "a");
    assert.equal(event.defaultPrevented, false);
    pressKey(doc, "ArrowRight", { defaultPrevented: true });
    assert.equal(doc.activeElement, btnA);
    pressKey(doc, "ArrowRight", { ctrlKey: true });
    assert.equal(doc.activeElement, btnA);
    pressKey(doc, "ArrowRight", { altKey: true });
    assert.equal(doc.activeElement, btnA);
    pressKey(doc, "ArrowRight", { metaKey: true });
    assert.equal(doc.activeElement, btnA);
    pressKey(doc, "ArrowRight", { isComposing: true });
    assert.equal(doc.activeElement, btnA);

    doc.activeElement = doc.body;
    event = pressKey(doc, "Enter");
    assert.equal(event.defaultPrevented, false, "焦點不在 TV 範圍時 Enter 不攔截");

    doc.activeElement = null;
    event = pressKey(doc, "Enter");
    assert.equal(event.defaultPrevented, false);

    event = pressKey(doc, "ArrowRight");
    assert.equal(doc.activeElement, btnA);
    assert.equal(event.defaultPrevented, true);
  });
});
