/**
 * src/shared/bank.ts 與 src/shared/deck.ts 單元測試
 *
 * 覆蓋：
 * - parseBank：舊純文字相容、#cat/#lv 區段指令、預設值、去重、長度上限、CRLF、非字串
 * - filterBank / summarizeBank：分類、難度、交集、空篩選、舊格式缺欄位
 * - deck：localStorage 鍵名、跨局不重複順序、洗牌、重標記、TTL 12 小時自動清除、
 *   3000 筆上限、重置、壞資料與 storage 拋錯降級
 */
import { test, describe, beforeEach, after } from "node:test";
import assert from "node:assert/strict";

import {
  BANK_LEVELS,
  DEFAULT_CATEGORY,
  DEFAULT_LEVEL,
  MAX_WORD_LENGTH,
  filterBank,
  isBankLevel,
  parseBank,
  summarizeBank,
} from "../src/shared/bank.ts";
import {
  SEEN_KEY_PREFIX,
  SEEN_MAX,
  SEEN_TTL_MS,
  buildOrderedPool,
  getSeenCount,
  markSeen,
  resetSeen,
} from "../src/shared/deck.ts";

/* ───────────────────────── localStorage 測試替身 ───────────────────────── */

const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
let store;

function makeStorage() {
  const map = new Map();
  return {
    map,
    get length() { return map.size; },
    clear() { map.clear(); },
    getItem(key) { return map.has(String(key)) ? map.get(String(key)) : null; },
    setItem(key, value) { map.set(String(key), String(value)); },
    removeItem(key) { map.delete(String(key)); },
    key(index) { return [...map.keys()][index] ?? null; },
  };
}

function installStorage(value) {
  Object.defineProperty(globalThis, "localStorage", {
    value,
    configurable: true,
    writable: true,
  });
}

function withNow(now, fn) {
  const realNow = Date.now;
  Date.now = () => now;
  try {
    return fn();
  } finally {
    Date.now = realNow;
  }
}

beforeEach(() => {
  store = makeStorage();
  installStorage(store);
});

after(() => {
  if (originalLocalStorage) {
    Object.defineProperty(globalThis, "localStorage", originalLocalStorage);
  } else {
    delete globalThis.localStorage;
  }
});

const BASE = 1_800_000_000_000;

/* ═══════════════════════════ src/shared/bank.ts ═══════════════════════════ */

describe("parseBank：純文字舊題庫相容", () => {
  test("沒有標記時預設 c=其他、d=medium，逐行成題", () => {
    const items = parseBank("蘋果\n香蕉\n橙");
    assert.deepEqual(items, [
      { t: "蘋果", c: "其他", d: "medium" },
      { t: "香蕉", c: "其他", d: "medium" },
      { t: "橙", c: "其他", d: "medium" },
    ]);
    assert.equal(DEFAULT_CATEGORY, "其他");
    assert.equal(DEFAULT_LEVEL, "medium");
  });

  test("空白行、註解行、行首行尾空白與 CRLF 都正確處理", () => {
    const text = "  蘋果  \r\n\r\n# 這是註解\r\n\t\r\n香蕉\t\r\n#另一個註解\n橙";
    assert.deepEqual(
      parseBank(text).map((item) => item.t),
      ["蘋果", "香蕉", "橙"],
    );
  });

  test("沿用舊 parseText 去重：忽略空白與大小寫，只留第一條", () => {
    const items = parseBank("Apple\n a p p l e \nAPPLE\n香蕉");
    assert.deepEqual(items.map((item) => item.t), ["Apple", "香蕉"]);
  });

  test("缺欄位的純文字行仍保留，題目超過 60 字會截斷", () => {
    const long = "長".repeat(MAX_WORD_LENGTH + 15);
    const items = parseBank(`${long}\n短題`);
    assert.equal(items.length, 2);
    assert.equal(items[0].t.length, MAX_WORD_LENGTH);
    assert.equal(items[0].t, "長".repeat(MAX_WORD_LENGTH));
    assert.equal(items[1].t, "短題");
  });

  test("非字串、空字串、只有註解與空白都回空陣列", () => {
    assert.deepEqual(parseBank(""), []);
    assert.deepEqual(parseBank(null), []);
    assert.deepEqual(parseBank(undefined), []);
    assert.deepEqual(parseBank(123), []);
    assert.deepEqual(parseBank("# 註解\n   \n\n"), []);
  });

  test("C# 這類行中 # 不當成指令或註解", () => {
    assert.deepEqual(
      parseBank("C#\nF# 大調").map((item) => item.t),
      ["C#", "F# 大調"],
    );
  });
});

describe("parseBank：#cat 與 #lv 區段指令", () => {
  test("#cat 與 #lv 對之後題目持續生效，直到下一個指令", () => {
    const text = [
      "#cat 動物",
      "#lv easy",
      "貓",
      "狗",
      "#lv hard",
      "大象",
      "#cat 食物",
      "蘋果",
      "#lv medium",
      "麵包",
    ].join("\n");
    assert.deepEqual(parseBank(text), [
      { t: "貓", c: "動物", d: "easy" },
      { t: "狗", c: "動物", d: "easy" },
      { t: "大象", c: "動物", d: "hard" },
      { t: "蘋果", c: "食物", d: "hard" },
      { t: "麵包", c: "食物", d: "medium" },
    ]);
  });

  test("指令前的題目維持預設，分類名稱可含空白並會 trim", () => {
    const text = "先導題\n#cat   運動  項目  \n#lv easy\n跑步\n#cat\n桌球";
    assert.deepEqual(parseBank(text), [
      { t: "先導題", c: "其他", d: "medium" },
      { t: "跑步", c: "運動  項目", d: "easy" },
      { t: "桌球", c: "其他", d: "easy" },
    ]);
  });

  test("指令不分大小寫、# 後可有空白；#cat 前綴相似的註解不誤判", () => {
    const text = [
      "# CAT 樂器",
      "# Lv HARD",
      "鋼琴",
      "#category 不是指令",
      "#level easy 也不是指令",
      "結他",
      "#comment",
      "#lv Easy",
      "小提琴",
    ].join("\n");
    assert.deepEqual(parseBank(text), [
      { t: "鋼琴", c: "樂器", d: "hard" },
      { t: "結他", c: "樂器", d: "hard" },
      { t: "小提琴", c: "樂器", d: "easy" },
    ]);
  });

  test("無效難度值被忽略（沿用前值）；空白 #lv 重設為 medium", () => {
    const text = "#lv hard\n甲\n#lv impossible\n乙\n#lv\n丙\n#lv easy 額外字\n丁";
    assert.deepEqual(
      parseBank(text).map((item) => item.d),
      ["hard", "hard", "medium", "medium"],
    );
  });

  test("去重跨分類：同一題第二次出現（即使分類不同）不再收錄", () => {
    const text = "#cat 動物\n貓\n#cat 食物\n貓\n狗";
    assert.deepEqual(parseBank(text), [
      { t: "貓", c: "動物", d: "medium" },
      { t: "狗", c: "食物", d: "medium" },
    ]);
  });

  test("指令行本身不會變成題目；BANK_LEVELS 與 isBankLevel 正確", () => {
    assert.deepEqual(BANK_LEVELS, ["easy", "medium", "hard"]);
    assert.equal(isBankLevel("easy"), true);
    assert.equal(isBankLevel("hard"), true);
    assert.equal(isBankLevel("medium"), true);
    assert.equal(isBankLevel("HARD"), false);
    assert.equal(isBankLevel(""), false);
    assert.equal(isBankLevel(null), false);
    assert.deepEqual(
      parseBank("#cat 動物\n#lv easy\n#cat 食物\n#lv hard"),
      [],
    );
  });
});

describe("filterBank：依分類與難度篩選", () => {
  const items = parseBank(
    [
      "#cat 動物",
      "#lv easy",
      "貓",
      "#lv hard",
      "大象",
      "#cat 食物",
      "#lv easy",
      "蘋果",
      "#lv medium",
      "麵包",
      "#cat 運動",
      "#lv hard",
      "跑步",
    ].join("\n"),
  );

  test("只給 categories、只給 levels、兩者交集", () => {
    assert.deepEqual(
      filterBank(items, { categories: ["動物"] }).map((item) => item.t),
      ["貓", "大象"],
    );
    assert.deepEqual(
      filterBank(items, { levels: ["easy"] }).map((item) => item.t),
      ["貓", "蘋果"],
    );
    assert.deepEqual(
      filterBank(items, { categories: ["動物", "運動"], levels: ["hard"] }).map((item) => item.t),
      ["大象", "跑步"],
    );
    assert.deepEqual(
      filterBank(items, { categories: ["動物"], levels: ["easy", "hard"] }).map((item) => item.t),
      ["貓", "大象"],
    );
  });

  test("無符合條件回空陣列", () => {
    assert.deepEqual(filterBank(items, { categories: ["不存在"] }), []);
    assert.deepEqual(filterBank(items, { categories: ["動物"], levels: ["medium"] }), []);
  });

  test("未提供條件、null 或空陣列都代表不限；回傳新陣列不修改原陣列", () => {
    const copy = filterBank(items);
    assert.deepEqual(copy.map((item) => item.t), items.map((item) => item.t));
    assert.notEqual(copy, items);
    assert.equal(filterBank(items, {}).length, items.length);
    assert.equal(filterBank(items, { categories: null, levels: undefined }).length, items.length);
    assert.equal(filterBank(items, { categories: [], levels: [] }).length, items.length);
    assert.equal(items.length, 5);
  });

  test("缺 c／d 的舊格式題目視為預設分類與 medium", () => {
    const legacy = [{ t: "甲" }, { t: "乙", c: "動物", d: "easy" }];
    assert.deepEqual(filterBank(legacy, { categories: ["其他"] }).map((item) => item.t), ["甲"]);
    assert.deepEqual(filterBank(legacy, { levels: ["medium"] }).map((item) => item.t), ["甲"]);
    assert.deepEqual(filterBank(legacy, { categories: ["動物"], levels: ["easy"] }).map((item) => item.t), ["乙"]);
  });

  test("非陣列 items 安全回空陣列", () => {
    assert.deepEqual(filterBank(null), []);
    assert.deepEqual(filterBank(undefined, { categories: ["動物"] }), []);
  });
});

describe("summarizeBank：分類與難度統計", () => {
  test("categories 依首次出現順序回傳 {name,count} 陣列，levels 為三鍵計數", () => {
    const items = parseBank(
      [
        "#cat 動物", "#lv easy", "貓",
        "#cat 食物", "#lv hard", "蘋果",
        "#cat 動物", "#lv hard", "大象",
        "#cat 食物", "#lv medium", "麵包",
        "#lv easy", "蛋糕",
      ].join("\n"),
    );
    const summary = summarizeBank(items);
    assert.equal(summary.total, 5);
    assert.deepEqual(summary.categories, [
      { name: "動物", count: 2 },
      { name: "食物", count: 3 },
    ]);
    assert.deepEqual(summary.levels, { easy: 2, medium: 1, hard: 2 });
  });

  test("空題庫回傳 total=0、categories=[]、三個難度都是 0", () => {
    assert.deepEqual(summarizeBank([]), {
      total: 0,
      categories: [],
      levels: { easy: 0, medium: 0, hard: 0 },
    });
    assert.deepEqual(summarizeBank(null), {
      total: 0,
      categories: [],
      levels: { easy: 0, medium: 0, hard: 0 },
    });
  });

  test("缺 c／d 的舊格式歸入預設值；空分類名也歸入其他", () => {
    const summary = summarizeBank([{ t: "甲" }, { t: "乙", c: "", d: "bad" }, { t: "丙", c: "動物", d: "easy" }]);
    assert.equal(summary.total, 3);
    assert.deepEqual(summary.categories, [
      { name: "其他", count: 2 },
      { name: "動物", count: 1 },
    ]);
    assert.deepEqual(summary.levels, { easy: 1, medium: 2, hard: 0 });
  });
});

/* ═══════════════════════════ src/shared/deck.ts ═══════════════════════════ */

describe("deck：鍵名與基本記錄", () => {
  test("localStorage 鍵名為 beasttv.seen.<bankKey>，車庫常數符合規格", () => {
    assert.equal(SEEN_KEY_PREFIX, "beasttv.seen.");
    assert.equal(SEEN_TTL_MS, 12 * 60 * 60 * 1000);
    assert.equal(SEEN_MAX, 3000);

    markSeen("hk-icebreaker", "蘋果", BASE);
    assert.ok(store.getItem("beasttv.seen.hk-icebreaker"));
    const saved = JSON.parse(store.getItem("beasttv.seen.hk-icebreaker"));
    assert.deepEqual(saved, [{ w: "蘋果", t: BASE }]);
    assert.equal(store.getItem("beasttv.seen.hk-icebreaker"), JSON.stringify(saved));
  });

  test("bankKey 省略／空白時使用 default 鍵", () => {
    markSeen("", "甲", BASE);
    markSeen("   ", "乙", BASE);
    const saved = JSON.parse(store.getItem("beasttv.seen.default"));
    assert.deepEqual(saved.map((entry) => entry.w), ["甲", "乙"]);
  });

  test("不同 bankKey 記錄互不影響；resetSeen 只清自己的鍵", () => {
    markSeen("bank-a", "共同題", BASE);
    markSeen("bank-b", "共同題", BASE);
    assert.equal(getSeenCount(["共同題"], "bank-a"), 1);
    assert.equal(getSeenCount(["共同題"], "bank-b"), 1);

    resetSeen("bank-a");
    assert.equal(getSeenCount(["共同題"], "bank-a"), 0);
    assert.equal(getSeenCount(["共同題"], "bank-b"), 1);
    assert.equal(store.getItem("beasttv.seen.bank-a"), null);
    assert.ok(store.getItem("beasttv.seen.bank-b"));
  });

  test("空字串或非字串題目不會被記錄；空白會 trim 後記錄", () => {
    assert.equal(markSeen("trim", ""), false);
    assert.equal(markSeen("trim", "   "), false);
    assert.equal(markSeen("trim", null), false);
    assert.equal(markSeen("trim", "  蘋果  ", BASE), true);
    assert.deepEqual(JSON.parse(store.getItem("beasttv.seen.trim")), [{ w: "蘋果", t: BASE }]);
  });

  test("getSeenCount 接受題目物件與字串，只計仍有效的記錄", () => {
    markSeen("count", "甲", BASE);
    markSeen("count", "乙", BASE + 1);
    assert.equal(getSeenCount(["甲", "乙", "丙"], "count"), 2);
    assert.equal(getSeenCount([{ t: "甲" }, { t: "丙" }], "count"), 1);
    assert.equal(getSeenCount([{ t: " 甲 " }], "count"), 1);
    assert.equal(getSeenCount([], "count"), 0);
    assert.equal(getSeenCount(["甲"], "never-seen"), 0);
  });
});

describe("deck：跨局防重複順序 buildOrderedPool", () => {
  const items = parseBank("甲\n乙\n丙\n丁");

  test("未出過的新題洗牌排前，已出過的依時間由舊到新排後", () => {
    markSeen("order", "丙", BASE + 2000);
    markSeen("order", "甲", BASE + 1000);
    withNow(BASE + 3000, () => {
      const pool = buildOrderedPool(items, "order", () => 0);
      assert.deepEqual(pool.map((item) => item.t), ["丁", "乙", "甲", "丙"]);
      assert.deepEqual(pool[2], { t: "甲", c: "其他", d: "medium" });
    });
  });

  test("全部未出過：只洗牌、不增減，且不修改傳入陣列", () => {
    const before = items.map((item) => item.t);
    const pool = buildOrderedPool(items, "fresh", () => 0);
    assert.deepEqual(pool.map((item) => item.t), ["乙", "丙", "丁", "甲"]);
    assert.deepEqual(items.map((item) => item.t), before);
    assert.equal(pool.length, items.length);
  });

  test("全部已出過：依時間由舊到新，不呼叫 rng", () => {
    markSeen("all-seen", "丁", BASE + 100);
    markSeen("all-seen", "乙", BASE + 300);
    markSeen("all-seen", "甲", BASE + 200);
    markSeen("all-seen", "丙", BASE + 400);
    let calls = 0;
    const pool = withNow(BASE + 500, () =>
      buildOrderedPool(items, "all-seen", () => { calls += 1; return 0; }),
    );
    assert.deepEqual(pool.map((item) => item.t), ["丁", "甲", "乙", "丙"]);
    assert.equal(calls, 0);
  });

  test("同一題再次標記會更新時間並排到更後（最新）", () => {
    markSeen("remark", "甲", BASE + 1000);
    markSeen("remark", "丙", BASE + 2000);
    markSeen("remark", "甲", BASE + 3000);
    withNow(BASE + 4000, () => {
      const pool = buildOrderedPool(items, "remark", () => 0.999);
      assert.deepEqual(pool.map((item) => item.t), ["乙", "丁", "丙", "甲"]);
      assert.deepEqual(JSON.parse(store.getItem("beasttv.seen.remark")), [
        { w: "丙", t: BASE + 2000 },
        { w: "甲", t: BASE + 3000 },
      ]);
    });
  });

  test("從未記錄的題庫：所有題目都是新題", () => {
    const pool = withNow(BASE, () => buildOrderedPool(items, "brand-new", () => 0.999));
    assert.deepEqual(pool.map((item) => item.t), ["甲", "乙", "丙", "丁"]);
  });

  test("缺席於 items 的已出記錄不會出現；重複題目各自保留", () => {
    markSeen("missing", "丙", BASE);
    markSeen("missing", "已刪題", BASE + 1);
    const subset = items.filter((item) => item.t !== "丙");
    const withNowPool = withNow(BASE + 2, () =>
      buildOrderedPool(subset, "missing", () => 0.999),
    );
    assert.deepEqual(withNowPool.map((item) => item.t), ["甲", "乙", "丁"]);
    assert.equal(withNowPool.length, subset.length);

    const dup = [{ t: "甲" }, { t: "甲" }, { t: "乙" }];
    const pool = withNow(BASE + 3, () => buildOrderedPool(dup, "missing", () => 0.999));
    assert.deepEqual(pool.map((item) => item.t), ["甲", "甲", "乙"]);
  });

  test("rng 異常（NaN）安全降級，非陣列 items 回空陣列", () => {
    const pool = buildOrderedPool([{ t: "A" }, { t: "B" }], "bad-rng", () => NaN);
    assert.deepEqual(pool.map((item) => item.t), ["B", "A"]);
    assert.deepEqual(buildOrderedPool(null, "none"), []);
  });
});

describe("deck：12 小時 TTL 與自動清除", () => {
  test("未滿 12 小時仍算已出過；滿 12 小時即過期並自動移除鍵", () => {
    markSeen("ttl", "甲", BASE);

    withNow(BASE + SEEN_TTL_MS - 1, () => {
      assert.equal(getSeenCount(["甲"], "ttl"), 1);
      const pool = buildOrderedPool([{ t: "甲" }, { t: "乙" }], "ttl", () => 0);
      assert.deepEqual(pool.map((item) => item.t), ["乙", "甲"]);
    });

    withNow(BASE + SEEN_TTL_MS, () => {
      assert.equal(getSeenCount(["甲"], "ttl"), 0);
    });
    assert.equal(store.getItem("beasttv.seen.ttl"), null);
  });

  test("部分過期：只保留未過期記錄並寫回，全部過期則刪鍵", () => {
    store.setItem(
      "beasttv.seen.partial",
      JSON.stringify([
        { w: "舊", t: BASE },
        { w: "新", t: BASE + 1000 },
      ]),
    );
    withNow(BASE + SEEN_TTL_MS + 500, () => {
      assert.equal(getSeenCount(["舊", "新"], "partial"), 1);
    });
    assert.deepEqual(JSON.parse(store.getItem("beasttv.seen.partial")), [
      { w: "新", t: BASE + 1000 },
    ]);

    withNow(BASE + SEEN_TTL_MS + 2000, () => {
      assert.equal(getSeenCount(["舊", "新"], "partial"), 0);
      assert.deepEqual(buildOrderedPool([{ t: "新" }], "partial"), [{ t: "新" }]);
    });
    assert.equal(store.getItem("beasttv.seen.partial"), null);
  });

  test("markSeen 也會先清走過期記錄再寫入", () => {
    markSeen("mark-ttl", "舊", BASE);
    markSeen("mark-ttl", "新", BASE + SEEN_TTL_MS + 100);
    assert.deepEqual(JSON.parse(store.getItem("beasttv.seen.mark-ttl")), [
      { w: "新", t: BASE + SEEN_TTL_MS + 100 },
    ]);
    assert.equal(markSeen("mark-ttl", "再新", BASE + SEEN_TTL_MS * 2 + 200), true);
    assert.deepEqual(JSON.parse(store.getItem("beasttv.seen.mark-ttl")), [
      { w: "再新", t: BASE + SEEN_TTL_MS * 2 + 200 },
    ]);
  });
});

describe("deck：3,000 筆上限與壞資料降級", () => {
  test("超過上限時保留最新 3000 筆，淘汰最舊記錄", () => {
    const seeded = Array.from({ length: SEEN_MAX }, (_, index) => ({
      w: `w${index}`,
      t: BASE + index,
    }));
    store.setItem("beasttv.seen.cap", JSON.stringify(seeded));

    assert.equal(markSeen("cap", "最新題", BASE + SEEN_MAX + 1), true);
    const saved = JSON.parse(store.getItem("beasttv.seen.cap"));
    assert.equal(saved.length, SEEN_MAX);
    assert.equal(saved[0].w, "w1");
    assert.equal(saved[saved.length - 1].w, "最新題");
    assert.equal(saved.some((entry) => entry.w === "w0"), false);

    withNow(BASE + SEEN_MAX + 2, () => {
      assert.equal(getSeenCount(["w0"], "cap"), 0);
      assert.equal(getSeenCount(["w1", "最新題"], "cap"), 2);
    });
  });

  test("剛好 3000 筆不會被裁掉", () => {
    const seeded = Array.from({ length: SEEN_MAX - 1 }, (_, index) => ({
      w: `w${index}`,
      t: BASE + index,
    }));
    store.setItem("beasttv.seen.exact", JSON.stringify(seeded));
    markSeen("exact", "最後", BASE + SEEN_MAX);
    const saved = JSON.parse(store.getItem("beasttv.seen.exact"));
    assert.equal(saved.length, SEEN_MAX);
    assert.equal(saved[0].w, "w0");
    assert.equal(saved[saved.length - 1].w, "最後");
  });

  test("損壞 JSON、非陣列或無效項目會被忽略並清理", () => {
    store.setItem("beasttv.seen.corrupt", "{not-json");
    assert.equal(getSeenCount(["甲"], "corrupt"), 0);
    assert.equal(store.getItem("beasttv.seen.corrupt"), null);

    store.setItem("beasttv.seen.obj", JSON.stringify({ w: "甲", t: BASE }));
    assert.equal(getSeenCount(["甲"], "obj"), 0);
    assert.equal(store.getItem("beasttv.seen.obj"), null);

    store.setItem(
      "beasttv.seen.mixed",
      JSON.stringify([
        null,
        "字串",
        [],
        { w: "", t: BASE },
        { w: "壞時間", t: "x" },
        { w: "壞時間2", t: Infinity },
        { w: "好題", t: BASE },
      ]),
    );
    withNow(BASE + 1, () => {
      assert.equal(getSeenCount(["好題", "壞時間"], "mixed"), 1);
    });
    assert.deepEqual(JSON.parse(store.getItem("beasttv.seen.mixed")), [
      { w: "好題", t: BASE },
    ]);
  });

  test("localStorage 拋錯或不存在時不拋錯，退回記憶體後備", () => {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() { throw new Error("storage blocked"); },
    });
    try {
      assert.equal(markSeen("memory-only", "甲", BASE), true);
      withNow(BASE + 1, () => {
        assert.equal(getSeenCount([{ t: "甲" }], "memory-only"), 1);
        const pool = buildOrderedPool(
          [{ t: "甲" }, { t: "乙" }],
          "memory-only",
          () => 0.999,
        );
        assert.deepEqual(pool.map((item) => item.t), ["乙", "甲"]);
      });
      resetSeen("memory-only");
      assert.equal(getSeenCount(["甲"], "memory-only"), 0);
    } finally {
      installStorage(store);
    }
  });

  test("storage 的 getItem／setItem／removeItem 全部拋錯仍安全降級", () => {
    installStorage({
      getItem: () => { throw new Error("blocked get"); },
      setItem: () => { throw new Error("blocked set"); },
      removeItem: () => { throw new Error("blocked remove"); },
    });
    try {
      assert.equal(markSeen("throw-all", "甲", BASE), true);
      withNow(BASE + 1, () => {
        assert.equal(getSeenCount(["甲"], "throw-all"), 1);
      });
      assert.doesNotThrow(() => resetSeen("throw-all"));
      assert.equal(getSeenCount(["甲"], "throw-all"), 0);
    } finally {
      installStorage(store);
    }
  });

  test("localStorage setItem 拋出配額錯誤時仍安全記錄", () => {
    installStorage({
      getItem: () => null,
      setItem: () => { throw new Error("QuotaExceededError"); },
      removeItem: () => {},
    });
    try {
      assert.equal(markSeen("quota", "甲", BASE), true);
      withNow(BASE + 1, () => {
        assert.equal(getSeenCount(["甲"], "quota"), 1);
      });
      resetSeen("quota");
      assert.equal(getSeenCount(["甲"], "quota"), 0);
    } finally {
      installStorage(store);
    }
  });
});
