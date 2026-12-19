/**
 * src/ui/ring.ts 共用倒數環單元測試
 *
 * 覆蓋 UI Kit 三段狀態（藍／橘／紅）、進度圓弧、暫停、自訂門檻與容錯。
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";

import {
  RING_CIRCUMFERENCE,
  RING_RADIUS,
  RING_URGENT_SECONDS,
  RING_WARN_SECONDS,
  renderRing,
  ringState,
} from "../src/shared/ui/ring.ts";

function makeClassList() {
  const set = new Set();
  return {
    add(...names) { for (const name of names) set.add(name); },
    remove(...names) { for (const name of names) set.delete(name); },
    contains(name) { return set.has(name); },
    toggle(name, force) {
      const on = force === undefined ? !set.has(name) : !!force;
      if (on) set.add(name); else set.delete(name);
      return on;
    },
    get value() { return [...set].join(" "); },
  };
}

function makeElement(tagName, children = {}) {
  const attrs = new Map();
  const styles = new Map();
  const el = {
    tagName: String(tagName).toUpperCase(),
    classList: makeClassList(),
    textContent: "",
    innerHTML: "",
    queried: [],
    style: {
      strokeDashoffset: "",
      strokeDasharray: "",
      setProperty(name, value) { styles.set(name, String(value)); },
      getPropertyValue(name) { return styles.get(name) ?? ""; },
    },
    setAttribute(name, value) { attrs.set(name, String(value)); },
    getAttribute(name) { return attrs.has(name) ? attrs.get(name) : null; },
    querySelector(selector) {
      this.queried.push(selector);
      return children[selector] ?? null;
    },
  };
  return el;
}

describe("ringState：三段狀態與進度計算", () => {
  test("預設門檻：>15s 藍、<=15s 橘、<=5s 紅，整數秒向上取整", () => {
    const blue = ringState({ remaining: 60, total: 60 });
    assert.equal(blue.tone, "blue");
    assert.equal(blue.seconds, 60);
    assert.equal(blue.warn, false);
    assert.equal(blue.dead, false);
    assert.equal(blue.progress, 1);
    assert.equal(blue.circumference, RING_CIRCUMFERENCE);
    assert.equal(blue.dashOffsetText, "0.0");

    const justAboveWarn = ringState({ remaining: 15.01, total: 60 });
    assert.equal(justAboveWarn.tone, "blue");
    assert.equal(justAboveWarn.warn, false);

    const orange = ringState({ remaining: 15, total: 60 });
    assert.equal(orange.tone, "orange");
    assert.equal(orange.warn, true);
    assert.equal(orange.dead, false);
    assert.equal(orange.seconds, 15);
    assert.equal(orange.dashOffsetText, (RING_CIRCUMFERENCE * 0.75).toFixed(1));

    const orangeLow = ringState({ remaining: 5.01, total: 60 });
    assert.equal(orangeLow.tone, "orange");
    assert.equal(orangeLow.seconds, 6);

    const red = ringState({ remaining: 5, total: 60 });
    assert.equal(red.tone, "red");
    assert.equal(red.warn, false);
    assert.equal(red.dead, true);
    assert.equal(red.seconds, 5);

    const zero = ringState({ remaining: 0, total: 60 });
    assert.equal(zero.tone, "red");
    assert.equal(zero.seconds, 0);
    assert.equal(zero.progress, 0);
    assert.equal(zero.dashOffsetText, RING_CIRCUMFERENCE.toFixed(1));
  });

  test("常數與自訂門檻、半徑；進度限制在 0..1，paused 保留顏色等級", () => {
    assert.equal(RING_WARN_SECONDS, 15);
    assert.equal(RING_URGENT_SECONDS, 5);
    assert.equal(RING_RADIUS, 16);

    const custom = ringState(
      { remaining: 8, total: 20, paused: true },
      { warnSeconds: 10, urgentSeconds: 3 },
    );
    assert.equal(custom.tone, "orange");
    assert.equal(custom.seconds, 8);
    assert.equal(custom.paused, true);
    assert.equal(custom.progress, 0.4);

    const urgentWins = ringState(
      { remaining: 2, total: 20 },
      { warnSeconds: 2, urgentSeconds: 4 },
    );
    assert.equal(urgentWins.tone, "red", "urgentSeconds 不可高於 warnSeconds，會夾到 warnSeconds");
    const clamped = ringState(
      { remaining: 3, total: 20 },
      { warnSeconds: 2, urgentSeconds: 4 },
    );
    assert.equal(clamped.tone, "blue");

    const half = ringState({ remaining: 30, total: 60 }, { radius: 10 });
    assert.equal(half.dashOffsetText, (2 * Math.PI * 10 * 0.5).toFixed(1));
  });

  test("異常數值安全降級：NaN／負數／總數 0 或負數", () => {
    const nan = ringState({ remaining: Number.NaN, total: Number.NaN });
    assert.equal(nan.tone, "red");
    assert.equal(nan.seconds, 0);
    assert.equal(nan.progress, 0);
    assert.equal(nan.remaining, 0);
    assert.equal(nan.total, 0);

    const negative = ringState({ remaining: -12, total: -3 });
    assert.equal(negative.remaining, 0);
    assert.equal(negative.total, 0);
    assert.equal(negative.progress, 0);

    const over = ringState({ remaining: 99, total: 30 });
    assert.equal(over.progress, 1);
    assert.equal(over.dashOffset, 0);

    const customBad = ringState(
      { remaining: 1, total: 10 },
      { warnSeconds: Number.NaN, urgentSeconds: Number.NaN, radius: Number.NaN },
    );
    assert.equal(customBad.tone, "red");
    assert.equal(customBad.circumference, RING_CIRCUMFERENCE);
  });
});

describe("renderRing：寫入 DOM 狀態與安全降級", () => {
  test("藍／橘／紅三段：切換 class、data-ring-state、圓弧 offset 與秒數", () => {
    const root = makeElement("button", {
      ".ring-prog": makeElement("circle"),
      ".clock": makeElement("b"),
    });
    const progress = root.querySelector(".ring-prog");
    const clock = root.querySelector(".clock");
    root.queried.length = 0;

    const blue = renderRing(root, { remaining: 60, total: 60 });
    assert.equal(blue.tone, "blue");
    assert.equal(root.classList.contains("ring-blue"), true);
    assert.equal(root.classList.contains("warn"), false);
    assert.equal(root.classList.contains("dead"), false);
    assert.equal(root.getAttribute("data-ring-state"), "blue");
    assert.equal(root.getAttribute("data-ring-paused"), "false");
    assert.equal(root.style.getPropertyValue("--ring-progress"), "1.0000");
    assert.equal(progress.style.strokeDashoffset, "0.0");
    assert.equal(progress.style.strokeDasharray, RING_CIRCUMFERENCE.toFixed(1));
    assert.equal(progress.getAttribute("data-ring-state"), "blue");
    assert.equal(clock.textContent, "60");

    renderRing(root, { remaining: 15, total: 60 });
    assert.equal(root.classList.contains("ring-blue"), false);
    assert.equal(root.classList.contains("ring-orange"), true);
    assert.equal(root.classList.contains("warn"), true);
    assert.equal(root.classList.contains("dead"), false);
    assert.equal(root.getAttribute("data-ring-state"), "orange");
    assert.equal(progress.getAttribute("data-ring-state"), "orange");
    assert.equal(progress.style.strokeDashoffset, (RING_CIRCUMFERENCE * 0.75).toFixed(1));
    assert.equal(clock.textContent, "15");

    renderRing(root, { remaining: 5, total: 60 });
    assert.equal(root.classList.contains("ring-orange"), false);
    assert.equal(root.classList.contains("warn"), false);
    assert.equal(root.classList.contains("ring-red"), true);
    assert.equal(root.classList.contains("dead"), true);
    assert.equal(root.getAttribute("data-ring-state"), "red");
    assert.equal(clock.textContent, "5");
  });

  test("暫停：加 paused class、套用 pausedMarkup、保留目前色階 data 值", () => {
    const root = makeElement("button", {
      ".ring-prog": makeElement("circle"),
      ".clock": makeElement("b"),
    });
    const clock = root.querySelector(".clock");

    const paused = renderRing(root, {
      remaining: 4,
      total: 60,
      paused: true,
      pausedMarkup: '<svg class="icon icon-play"></svg>',
    });
    assert.equal(paused.paused, true);
    assert.equal(root.classList.contains("paused"), true);
    assert.equal(root.classList.contains("ring-red"), true);
    assert.equal(root.getAttribute("data-ring-paused"), "true");
    assert.equal(root.getAttribute("data-ring-state"), "red");
    assert.ok(clock.innerHTML.includes("icon-play"));

    // 暫停但無 pausedMarkup：不改時鐘內容
    clock.textContent = "4";
    renderRing(root, { remaining: 4, total: 60, paused: true });
    assert.equal(clock.textContent, "4");

    // 恢復：清 paused、更新數字
    renderRing(root, { remaining: 4, total: 60, paused: false });
    assert.equal(root.classList.contains("paused"), false);
    assert.equal(root.getAttribute("data-ring-paused"), "false");
    assert.equal(clock.textContent, "4");
  });

  test("明確 refs／clockText／clockEl:null 與自訂門檻、半徑", () => {
    const root = makeElement("button");
    const progress = makeElement("circle");
    const clock = makeElement("b");
    renderRing(root, {
      remaining: 9,
      total: 30,
      progressEl: progress,
      clockEl: clock,
      clockText: "0:09",
      warnSeconds: 10,
      urgentSeconds: 4,
      radius: 12,
    });
    assert.deepEqual(root.queried, [], "有明確 refs 時不應再 querySelector");
    assert.equal(root.getAttribute("data-ring-state"), "orange");
    assert.equal(progress.style.strokeDashoffset, (2 * Math.PI * 12 * 0.7).toFixed(1));
    assert.equal(clock.textContent, "0:09");

    // clockEl: null 停用時鐘更新；progressEl: null 停用進度更新
    renderRing(root, {
      remaining: 3,
      total: 30,
      progressEl: null,
      clockEl: null,
    });
    assert.equal(clock.textContent, "0:09");
    assert.equal(root.getAttribute("data-ring-state"), "red");
  });

  test("root、子元素缺失或非標準物件都安全返回 state", () => {
    const state = renderRing(null, { remaining: 10, total: 60 });
    assert.equal(state.tone, "orange");
    assert.equal(state.seconds, 10);

    const bare = { foo: 1 };
    assert.doesNotThrow(() => renderRing(bare, { remaining: 60, total: 60 }));
    assert.equal(renderRing(bare, { remaining: 60, total: 60 }).tone, "blue");

    const emptyRoot = makeElement("button");
    const result = renderRing(emptyRoot, { remaining: 5, total: 60 });
    assert.equal(result.tone, "red");
    assert.equal(emptyRoot.getAttribute("data-ring-state"), "red");
  });
});
