/**
 * i18n 測試
 *
 * 重點：新的 src/i18n.js 必須與原 app.js 的翻譯行為完全一致。
 * 用真實 app.js 的 EN 字典與 T() 作為對照基準。
 *
 * 執行：node --test tests/i18n.test.js
 */
import { test, describe, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import { legacyAppCode, injectedGlobals } from "./helpers/load-app.js";
const HERE = dirname(fileURLToPath(import.meta.url));
const APP_JS = resolve(HERE, "..", "src/main.ts");
const noop = () => {};

// ── 用真實 app.js 抽基準 ─────────────────────────────────────
let legacy; // { EN, T, LANG }

before(() => {
  const makeEl = (o = {}) =>
    Object.assign(
      {
        classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
        style: { setProperty: noop },
        dataset: {},
        setAttribute: noop,
        getAttribute: () => null,
        removeAttribute: noop,
        appendChild: noop,
        append: noop,
        addEventListener: noop,
        querySelector: () => makeEl(),
        querySelectorAll: () => [],
        getBoundingClientRect: () => ({ top: 0, left: 0, width: 0, height: 0, bottom: 0, right: 0 }),
        focus: noop,
        textContent: "",
        innerHTML: "",
        value: "",
        hidden: false,
        offsetWidth: 0,
        offsetHeight: 0,
        parentElement: null,
        tagName: "DIV",
        nodeType: 1,
      },
      o
    );

  const store = new Map();
  const sb = {
    console: { log: noop, warn: noop, error: noop, info: noop },
    setTimeout: () => 0,
    clearTimeout: noop,
    setInterval: () => 0,
    clearInterval: noop,
    requestAnimationFrame: () => 0,
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    document: {
      querySelector: () => makeEl(),
      querySelectorAll: () => [],
      getElementById: () => makeEl(),
      createElement: () => makeEl(),
      createTextNode: () => ({ nodeType: 3, textContent: "" }),
      createTreeWalker: () => ({ nextNode: () => null }),
      createRange: () => ({
        selectNodeContents: noop,
        getBoundingClientRect: () => ({ top: 0, left: 0, width: 0, height: 0, bottom: 0, right: 0 }),
      }),
      addEventListener: noop,
      documentElement: makeEl(),
      body: makeEl(),
      hidden: false,
      readyState: "complete",
    },
    window: {
      addEventListener: noop,
      matchMedia: () => ({ matches: false, addEventListener: noop }),
      location: { href: "http://localhost/", pathname: "/" },
      innerWidth: 1280,
      innerHeight: 900,
      scrollTo: noop,
    },
    navigator: { userAgent: "n" },
    location: { href: "http://localhost/", pathname: "/" },
    matchMedia: () => ({ matches: false, addEventListener: noop }),
    innerWidth: 1280,
    innerHeight: 900,
    getComputedStyle: () => ({ fontSize: "16px", opacity: "1", visibility: "visible" }),
    fetch: () => Promise.reject(new Error("x")),
    Audio: function () {
      return { play: () => Promise.resolve(), pause: noop, addEventListener: noop };
    },
    Image: function () {
      return makeEl();
    },
    performance: { now: () => 0 },
    addEventListener: noop,
    NodeFilter: { SHOW_TEXT: 4 },
    Node: { ELEMENT_NODE: 1, TEXT_NODE: 3 },
    URL,
    URLSearchParams,
    Date,
    Math,
    JSON,
  };
  sb.globalThis = sb;
  Object.assign(sb, injectedGlobals());
  const ctx = vm.createContext(sb);
  try {
    /* 基準取 module 化之前的 app.js：那時 EN / LANG / T 定義在檔內。
       工作區版本已改用 src/i18n.js，取不到這些常數。 */
    new vm.Script(legacyAppCode(), { filename: "app.js (legacy)" }).runInContext(ctx, { timeout: 10000 });
  } catch (e) {
    if (!/is not (defined|a function)|Cannot read/.test(String(e.message))) throw e;
  }
  legacy = {
    EN: JSON.parse(vm.runInContext("JSON.stringify(EN)", ctx)),
    setLang: (v) => {
      vm.runInContext(`LANG = ${JSON.stringify(v)}`, ctx);
    },
    T: (s) => vm.runInContext(`T(${JSON.stringify(s)})`, ctx),
  };
});

// ── 新模組 ──────────────────────────────────────────────────
const i18n = await import("../src/shared/i18n.ts");

// 模組化之後新增的 key：新版國民 8 隊動物隊名（app.ts 的 ANIMALS 會用到）
const NEW_ANIMAL_KEYS = ["青蛙隊", "企鵝隊", "小雞隊", "兔兔隊", "隊伍與陣容", "隊伍數", "每隊回合", "時間與規則", "鍵盤快捷鍵（選填）", "主持可按「跳過」直接換下一題", "再玩一局", "再玩", "設定步驟", "本局規則", "微調", "微調本局規則", "調整隊伍", "修改永久預設與題庫 →", "關閉", "題庫", "題目", "遊戲規則", "品牌與帳號", "標題", "副標題", "選填，留空則不顯示", "改完自動儲存", "未有題目", "儲存中…", "已儲存", "儲存失敗，稍後重試", "登入", "註冊", "用戶名", "密碼", "邀請碼", "登入你的帳號。題庫只屬於你，與他人分開。", "建立新帳號，立即擁有專屬題庫。", "未有帳號？註冊一個", "已有帳號？返回登入", "兩樣都要填", "請填邀請碼", "失敗，請再試", "網絡問題，請再試", "登入已失效，請重新登入", "公開遊玩連結", "複製連結", "已複製", "下一步", "關閉音效", "開啟音效", "多人同樂 ›"];

describe("字典完整性", () => {
  test("key 數量與原 app.js 相同（另加新動物隊名）", () => {
    const legacyKeys = Object.keys(legacy.EN);
    const newKeys = Object.keys(i18n.EN);
    assert.equal(newKeys.length, legacyKeys.length + NEW_ANIMAL_KEYS.length, `原 ${legacyKeys.length} 條，新 ${newKeys.length} 條`);
  });

  test("每一條 key 都存在", () => {
    for (const k of Object.keys(legacy.EN)) {
      assert.ok(k in i18n.EN, `缺少 key: ${k}`);
    }
  });

  test("每一條翻譯值都與原版逐字相同", () => {
    for (const [k, v] of Object.entries(legacy.EN)) {
      assert.equal(i18n.EN[k], v, `key「${k}」的值不同：原「${v}」新「${i18n.EN[k]}」`);
    }
  });

  test("沒有多出原版沒有的 key（新動物隊名除外）", () => {
    for (const k of Object.keys(i18n.EN)) {
      if (NEW_ANIMAL_KEYS.includes(k)) continue;
      assert.ok(k in legacy.EN, `新版多了原版沒有的 key: ${k}`);
    }
  });
});

describe("T() 翻譯行為", () => {
  test("中文模式回原文", () => {
    i18n.setLang("zh");
    for (const k of Object.keys(legacy.EN).slice(0, 20)) {
      assert.equal(i18n.T(k), k, `中文模式下「${k}」應回原文`);
    }
  });

  test("英文模式查字典", () => {
    i18n.setLang("en");
    assert.equal(i18n.T("開始"), legacy.EN["開始"]);
    assert.equal(i18n.T("百獸台"), legacy.EN["百獸台"]);
  });

  test("英文模式下查不到的 key 回原文", () => {
    i18n.setLang("en");
    const missing = "這個字串不在字典裡";
    assert.equal(i18n.T(missing), missing);
  });

  test("逐條與原版 T() 結果一致（中文模式）", () => {
    legacy.setLang("zh");
    i18n.setLang("zh");
    for (const k of Object.keys(legacy.EN)) {
      assert.equal(i18n.T(k), legacy.T(k), `中文模式下 key「${k}」結果不同`);
    }
  });

  test("逐條與原版 T() 結果一致（英文模式）", () => {
    legacy.setLang("en");
    i18n.setLang("en");
    for (const k of Object.keys(legacy.EN)) {
      assert.equal(i18n.T(k), legacy.T(k), `英文模式下 key「${k}」結果不同`);
    }
  });

  test("空字串與一般字串行為一致", () => {
    i18n.setLang("en");
    assert.equal(i18n.T(""), "");
    assert.equal(i18n.T("完全無關的字"), "完全無關的字");
  });
});

describe("語言偏好持久化", () => {
  test("setLang 寫入 localStorage 正確鍵名", () => {
    i18n.setLang("en");
    assert.equal(i18n.getLang(), "en");
    assert.equal(i18n.LANG_KEY, "beasttv.lang", "localStorage 鍵名必須是 beasttv.lang");
  });

  test("只接受 zh / en，其他值一律當中文", () => {
    i18n.setLang("fr");
    assert.equal(i18n.getLang(), "zh");
  });

  test("toggleLang 在兩者間切換", () => {
    i18n.setLang("zh");
    assert.equal(i18n.toggleLang(), "en");
    assert.equal(i18n.toggleLang(), "zh");
  });

  test("isEn 反映目前語言", () => {
    i18n.setLang("en");
    assert.equal(i18n.isEn(), true);
    i18n.setLang("zh");
    assert.equal(i18n.isEn(), false);
  });
});

test("translateTree restores original text and attributes when switching languages", () => {
  const originalDocument = globalThis.document;
  const originalNodeFilter = globalThis.NodeFilter;
  const textNode = {
    nodeValue: "開始",
    parentElement: { closest: () => null },
  };
  const attributes = new Map([
    ["title", "開始"],
    ["aria-label", "暫停"],
    ["placeholder", "開始遊戲"],
  ]);
  const element = {
    getAttribute: (name) => attributes.get(name) ?? null,
    setAttribute: (name, value) => attributes.set(name, value),
  };
  const root = { querySelectorAll: () => [element] };
  let visited = false;
  globalThis.NodeFilter = { SHOW_TEXT: 4 };
  globalThis.document = {
    createTreeWalker: () => ({
      currentNode: null,
      nextNode() {
        if (visited) return false;
        visited = true;
        this.currentNode = textNode;
        return true;
      },
    }),
  };

  try {
    i18n.setLang("en");
    i18n.translateTree(root);
    assert.equal(textNode.nodeValue, "Start");
    assert.equal(attributes.get("title"), "Start");
    assert.equal(attributes.get("aria-label"), "Pause");
    assert.equal(attributes.get("placeholder"), "Start game");

    visited = false;
    i18n.setLang("zh");
    i18n.translateTree(root);
    assert.equal(textNode.nodeValue, "開始");
    assert.equal(attributes.get("title"), "開始");
    assert.equal(attributes.get("aria-label"), "暫停");
    assert.equal(attributes.get("placeholder"), "開始遊戲");
  } finally {
    i18n.setLang("zh");
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
    if (originalNodeFilter === undefined) delete globalThis.NodeFilter;
    else globalThis.NodeFilter = originalNodeFilter;
  }
});
