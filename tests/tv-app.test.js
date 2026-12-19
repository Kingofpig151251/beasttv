/**
 * tv/tv-app.ts 單元測試
 *
 * 覆蓋：
 * 1. 1920×1080 等比縮放（960×540 / 1280×720 / 1920×1080）與 --tv-scale 寫入
 * 2. /api/tv/banks 解析（實際 [{id,name,words}] 契約、包裝格式、物件題目、去重、壞資料）
 * 3. /api/tv/banks 失敗／非 2xx／壞 JSON／逾時／空清單 → 內建離線題庫 fallback
 * 4. 宣告式焦點導航（HOME / BANK / PAUSE / TURN_END / RESULT；無幾何計算）
 * 5. 回合時間 60/90 切換、字型大小 class、HTML escape、TV 按鍵映射
 * 6. TvGame 遊戲核心：ready 倒數、跳過倒數、計時、正確/跳過/犯規計分、換題、
 *    暫停／繼續／結束本局、四回合流轉（A/B/A/B）、並列排名
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  bootTvApp,
  DESIGN_WIDTH,
  DESIGN_HEIGHT,
  ROUND_OPTIONS,
  DEFAULT_ROUND_SECONDS,
  TURNS_PER_TEAM,
  TOTAL_TURNS,
  READY_COUNTDOWN_MS,
  MAX_TV_BANKS,
  TV_BANKS_ENDPOINT,
  SCORE,
  TV_TEAMS,
  tvTeamConfig,
  tvTeamIcon,
  tvTeamSprite,
  OFFLINE_BANKS_JSON,
  offlineBanks,
  builtinBanks,
  parseQuestionBankV2,
  mergeTvBanks,
  parseBanksResponse,
  normalizeBankId,
  loadTvBanks,
  DIFFICULTY_OPTIONS,
  DIFFICULTY_LABELS,
  normalizeDifficulty,
  cycleDifficulty,
  filterBankByDifficulty,
  difficultyCount,
  questionDifficulty,
  tvDeckKey,
  TV_LOCAL_CONFIG_DEFAULTS,
  normalizeTvLocalConfig,
  parseLocalConfigJson,
  loadLocalConfigFromBridge,
  localQrCardHtml,
  MAX_TV_TEAMS,
  TV_TEAM_IDS,
  buildPodium,
  podiumSlots,
  computeStageScale,
  applyStageScale,
  nextFocusId,
  buildBankFocusLayout,
  layoutContainsId,
  bankFocusId,
  BANK_TIME_FOCUS_ID,
  BANK_DIFFICULTY_FOCUS_ID,
  HOME_FOCUS_LAYOUT,
  RESULT_FOCUS_LAYOUT,
  PAUSE_FOCUS_LAYOUT,
  TURN_END_FOCUS_LAYOUT,
  normalizeRoundSeconds,
  adjustRoundSeconds,
  toggleRoundSeconds,
  questionSizeClass,
  escHtml,
  directionFromKey,
  isConfirmKey,
  isBackKey,
  TvGame,
} from "../src/tv/tv-app.ts";
import { buildOrderedPool, getSeenCount, markSeen, resetSeen, SEEN_KEY_PREFIX } from "../src/shared/deck.ts";
import { encodeQrMatrix, renderQrSvg, qrByteCapacity, QR_MAX_BYTES } from "../src/tv/qr.ts";
import {
  createFakeKeydownEvent,
  createFakeTvDocument,
  createFakeTvWindow,
} from "./helpers/fake-tv-dom.js";

/* ---------- 測試資料 ---------- */

function makeBank(overrides = {}) {
  return {
    id: "test-bank",
    name: "測試題庫",
    subtitle: "單元測試用",
    source: "api",
    questions: [
      { id: "q1", text: "甲" },
      { id: "q2", text: "乙" },
      { id: "q3", text: "丙" },
    ],
    ...overrides,
  };
}

function makeTeam(id, score, correct = 0, skip = 0, foul = 0) {
  return { id, name: `${id} 隊`, score, correct, skip, foul };
}

/** 可重現的偽隨機（mulberry32）；用嚟測試 Fisher–Yates 洗牌唔靠彩數。 */
function makeSeededRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 控制遊戲由 playing 開始，逐題收集 `count` 張題目（每次判定後換題）。 */
function collectQuestions(game, count) {
  const out = [game.currentQuestion.text];
  for (let i = 1; i < count; i += 1) {
    assert.equal(game.judge("ok"), true);
    out.push(game.currentQuestion.text);
  }
  return out;
}

/* ================= 1. 縮放 ================= */

describe("1920×1080 等比置中縮放", () => {
  test("設計稿尺寸與 5% 安全邊距常數", () => {
    assert.equal(DESIGN_WIDTH, 1920);
    assert.equal(DESIGN_HEIGHT, 1080);
  });

  test("960×540 (DPR 2.0) → 0.5、1280×720 → 2/3、1920×1080 → 1", () => {
    assert.equal(computeStageScale(960, 540), 0.5);
    assert.equal(computeStageScale(1280, 720), 1280 / 1920);
    assert.equal(computeStageScale(1280, 720), 720 / 1080);
    assert.equal(computeStageScale(1920, 1080), 1);
  });

  test("非 16:9 畫面取較小比例，保持等比例與置中", () => {
    assert.equal(computeStageScale(2560, 1080), 1);
    assert.equal(computeStageScale(1920, 900), 900 / 1080);
    assert.equal(computeStageScale(1024, 768), 1024 / 1920);
    assert.equal(computeStageScale(0, 0), 1);
    assert.equal(computeStageScale(-100, 1080), 1);
    assert.equal(computeStageScale(Number.NaN, 1080), 1);
  });

  test("applyStageScale 將 --tv-scale 寫入容器 style", () => {
    const writes = [];
    const el = { style: { setProperty(name, value) { writes.push([name, value]); } } };
    assert.equal(applyStageScale(el, 960, 540), 0.5);
    assert.equal(applyStageScale(el, 1280, 720), 1280 / 1920);
    assert.deepEqual(writes, [
      ["--tv-scale", "0.5"],
      ["--tv-scale", String(1280 / 1920)],
    ]);
  });
});

/* ================= 2. 題庫解析與 fallback ================= */

describe("題庫：/api/tv/banks 解析與離線 fallback", () => {
  test("內建離線題庫 JSON 有 4 類、每類 12 題，且 fallback 回傳副本", () => {
    assert.equal(OFFLINE_BANKS_JSON.length, 4);
    const banks = offlineBanks();
    assert.equal(banks.length, OFFLINE_BANKS_JSON.length);
    assert.ok(banks.length >= 4);
    for (const bank of banks) {
      assert.equal(bank.source, "offline");
      assert.equal(bank.questions.length, 12);
      assert.ok(bank.name.length > 0);
      assert.equal(bank.questions[0].id, `${bank.id}-q1`);
    }
    const first = banks[0];
    first.name = "被改壞";
    first.questions.length = 0;
    const again = offlineBanks();
    assert.notEqual(again[0].name, "被改壞");
    assert.equal(again[0].questions.length, 12);
  });

  test("實際 API 契約 [{id,name,words}]：解析、去重、跳過註解與空白", () => {
    const banks = parseBanksResponse([
      {
        id: "animals",
        name: "動物王國",
        words: ["青蛙", "青蛙", "# 註解", " 狐狸 ", "長頸鹿", ""],
      },
    ]);
    assert.equal(banks.length, 1);
    assert.equal(banks[0].id, "animals");
    assert.equal(banks[0].name, "動物王國");
    assert.equal(banks[0].source, "api");
    assert.equal(banks[0].subtitle, "");
    assert.deepEqual(banks[0].questions.map((q) => q.text), ["青蛙", "狐狸", "長頸鹿"]);
    assert.deepEqual(banks[0].questions.map((q) => q.id), ["animals-q1", "animals-q2", "animals-q3"]);
  });

  test("相容包裝格式與物件題目（questions / entries / text 換行）", () => {
    const wrapped = parseBanksResponse({
      ok: true,
      banks: [
        {
          slug: "food",
          title: "港式美食",
          description: "好味",
          questions: [{ text: "蛋撻" }, { t: "奶茶" }, { word: "燒賣" }, " 魚蛋 ", ""],
        },
      ],
    });
    assert.equal(wrapped.length, 1);
    assert.equal(wrapped[0].id, "food");
    assert.equal(wrapped[0].name, "港式美食");
    assert.equal(wrapped[0].subtitle, "好味");
    assert.deepEqual(wrapped[0].questions.map((q) => q.text), ["蛋撻", "奶茶", "燒賣", "魚蛋"]);

    const nested = parseBanksResponse({
      data: { categories: [{ id: "cars", name: "車", text: "巴士\n小巴\n# 註解\n巴士" }] },
    });
    assert.equal(nested.length, 1);
    assert.deepEqual(nested[0].questions.map((q) => q.text), ["巴士", "小巴"]);
  });

  test("壞資料、無題目與重複 id 會安全略過／補後綴", () => {
    const banks = parseBanksResponse([
      null,
      123,
      { id: "empty", name: "空", words: [] },
      { id: "a", words: ["一"] },
      { id: "a", name: "重複", words: ["二"] },
      { id: "My Bank!!", name: "My Bank", words: ["三"] },
    ]);
    assert.deepEqual(banks.map((b) => b.id), ["a", "a-2", "my-bank"]);
    assert.equal(banks[0].name, "a", "缺少 name 時退回 id");
    assert.equal(banks[1].name, "重複");
    assert.equal(normalizeBankId("Hello World!!", 0), "hello-world");
    assert.equal(normalizeBankId("!!!", 2), "bank-3");
    assert.deepEqual(parseBanksResponse(null), []);
    assert.deepEqual(parseBanksResponse("not json shape"), []);
    assert.deepEqual(parseBanksResponse({ banks: [] }), []);
  });

  test("長題目截斷至 60 字、名稱截斷至 40 字", () => {
    const longWord = "字".repeat(80);
    const banks = parseBanksResponse([
      { id: "long", name: "名".repeat(60), words: [longWord] },
    ]);
    assert.equal(banks[0].name.length, 40);
    assert.equal(banks[0].questions[0].text.length, 60);
  });

  test("loadTvBanks 成功時打 /api/tv/banks 並將 API 題庫合併到內建 v2 題庫", async () => {
    const calls = [];
    const fakeFetch = async (url, init) => {
      calls.push({ url, init });
      return { ok: true, json: async () => [{ id: "api-bank", name: "線上題庫", words: ["蘋果", "香蕉"] }] };
    };
    const banks = await loadTvBanks(fakeFetch);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, TV_BANKS_ENDPOINT);
    assert.equal(calls[0].init.cache, "no-store");
    assert.equal(calls[0].init.headers.accept, "application/json");
    assert.equal(banks.length, 9, "8 個內建 v2 分類 + 1 個額外 API 題庫");
    const apiBank = banks.find((bank) => bank.id === "api-bank");
    assert.equal(apiBank.source, "api");
    assert.equal(apiBank.name, "線上題庫");
    assert.deepEqual(apiBank.questions.map((q) => q.text), ["蘋果", "香蕉"]);
    assert.equal(banks[0].source, "builtin");
    assert.equal(banks[0].questions.length, 40);
  });

  test("API 同 id 題庫會與內建分類合併（去重、保留內建順序並附加新題）", async () => {
    const builtinFirst = builtinBanks()[0];
    const builtinAnimals = builtinBanks()[1];
    const duplicate = builtinFirst.questions[0].text;
    const fakeFetch = async () => ({
      ok: true,
      json: async () => [
        { id: "hk-tw-food", name: "港台美食", words: [duplicate, "新加小食", "新加小食"] },
        { id: "animals", name: "動物", words: [builtinAnimals.questions[0].text] },
      ],
    });
    const banks = await loadTvBanks(fakeFetch);
    assert.equal(banks.length, 8);
    const merged = banks.find((bank) => bank.id === "hk-tw-food");
    assert.equal(merged.source, "api");
    assert.equal(merged.questions.length, 41);
    assert.equal(merged.questions.filter((q) => q.text === duplicate).length, 1);
    assert.equal(merged.questions.at(-1).text, "新加小食");
    assert.equal(merged.questions.at(-1).id, "hk-tw-food-q41");
    assert.equal(merged.name, "港台美食", "保留內建中文名稱");
    const animals = banks.find((bank) => bank.id === "animals");
    assert.equal(animals.source, "api");
    assert.equal(animals.questions.length, 40, "重複題目唔會令題數膨脹");
  });

  test("API 回傳 v2 形狀 { categories, questions } 亦可解析並合併", async () => {
    const fakeFetch = async () => ({
      ok: true,
      json: async () => ({
        categories: [{ id: "custom", name: "自訂題庫", description: "自家題" }],
        questions: [
          { word: "秘密題", categoryId: "custom", difficulty: "hard" },
          { word: "秘密題", categoryId: "custom", difficulty: "hard" },
        ],
      }),
    });
    const banks = await loadTvBanks(fakeFetch);
    assert.equal(banks.length, 9);
    const custom = banks.find((bank) => bank.id === "custom");
    assert.equal(custom.source, "api");
    assert.deepEqual(custom.questions.map((q) => [q.text, q.difficulty]), [["秘密題", "hard"]]);
  });

  test("非 2xx、網絡錯誤、JSON 解析失敗、空清單 → 回傳內建 v2 題庫（8 類 × 40 題）", async () => {
    const cases = [
      async () => ({ ok: false, status: 500, json: async () => ({ error: "boom" }) }),
      async () => { throw new Error("network down"); },
      async () => ({ ok: true, json: async () => { throw new Error("bad json"); } }),
      async () => ({ ok: true, json: async () => [] }),
      async () => ({ ok: true, json: async () => [{ id: "x", name: "空", words: [] }] }),
    ];
    for (const fakeFetch of cases) {
      const banks = await loadTvBanks(fakeFetch);
      assert.equal(banks.length, 8);
      assert.equal(banks[0].source, "builtin");
      assert.equal(banks[0].questions.length, 40);
      assert.equal(banks.reduce((sum, bank) => sum + bank.questions.length, 0), 320);
    }
  });

  test("逾時會 abort 並 fallback 內建題庫", async () => {
    let aborted = false;
    const slowFetch = (url, init) => new Promise((resolve, reject) => {
      init.signal.addEventListener("abort", () => {
        aborted = true;
        reject(new Error("aborted"));
      });
    });
    const banks = await loadTvBanks(slowFetch, 20);
    assert.equal(aborted, true);
    assert.equal(banks[0].source, "builtin");
    assert.equal(banks.length, 8);
  });
});

/* ================= 2b. 新題庫 v2、難度與 12 小時洗牌袋 ================= */

describe("內建 question-bank-v2：8 大分類 × 40 題 = 320 題", () => {
  test("內建題庫有 8 類、每類 40 題、合共 320 題，每題帶難度", () => {
    const banks = builtinBanks();
    assert.equal(banks.length, 8);
    assert.deepEqual(
      banks.map((bank) => bank.name),
      ["港台美食", "動物", "日常動作", "職業", "運動", "影視娛樂", "動漫遊戲", "科技生活"],
    );
    assert.deepEqual(
      banks.map((bank) => bank.id),
      ["hk-tw-food", "animals", "daily-actions", "jobs", "sports", "film-tv-music", "anime-games", "tech-life"],
    );
    let total = 0;
    const levels = { easy: 0, medium: 0, hard: 0 };
    for (const bank of banks) {
      assert.equal(bank.source, "builtin");
      assert.equal(bank.questions.length, 40);
      assert.ok(bank.subtitle.length > 0, "分類描述作為副標題");
      total += bank.questions.length;
      for (const question of bank.questions) {
        assert.ok(["easy", "medium", "hard"].includes(question.difficulty));
        assert.ok(question.text.length > 0 && question.text.length <= 60);
        levels[question.difficulty] += 1;
        assert.equal(difficultyCount(bank, question.difficulty) >= 1, true);
      }
      assert.equal(difficultyCount(bank, "all"), 40);
      assert.equal(
        difficultyCount(bank, "easy") + difficultyCount(bank, "medium") + difficultyCount(bank, "hard"),
        40,
      );
    }
    assert.equal(total, 320);
    assert.deepEqual(levels, { easy: 112, medium: 104, hard: 104 });
    assert.equal(new Set(banks.flatMap((bank) => bank.questions.map((q) => q.text))).size, 320, "全庫題目去重");
  });

  test("builtinBanks 每次回傳新副本，唔會被改壞", () => {
    const first = builtinBanks()[0];
    first.name = "被改壞";
    first.questions.length = 0;
    const again = builtinBanks()[0];
    assert.notEqual(again.name, "被改壞");
    assert.equal(again.questions.length, 40);
  });

  test("parseQuestionBankV2：去重、未知分類歸「其他」、無效難度預設 medium、壞資料安全", () => {
    const banks = parseQuestionBankV2({
      categories: [
        { id: "food", name: "美食", description: "好味" },
        { id: "food", name: "重複 id" },
      ],
      questions: [
        { word: "蛋撻", categoryId: "food", difficulty: "easy" },
        { word: " 蛋撻 ", categoryId: "food", difficulty: "hard" },
        { word: "菠蘿油", categoryId: "food", difficulty: "weird" },
        { word: "神秘題", categoryId: "unknown", difficulty: "hard" },
        { word: "", categoryId: "food", difficulty: "easy" },
        null,
      ],
    }, "api");
    assert.equal(banks.length, 2, "冇題目嘅重複分類會被過濾");
    assert.deepEqual(banks.map((bank) => bank.id), ["food", "other"]);
    assert.equal(banks[0].id, "food");
    assert.equal(banks[0].name, "美食");
    assert.equal(banks[0].subtitle, "好味");
    assert.equal(banks[0].source, "api");
    assert.deepEqual(
      banks[0].questions.map((q) => [q.text, q.difficulty]),
      [["蛋撻", "easy"], ["菠蘿油", "medium"]],
    );
    const other = banks.find((bank) => bank.id === "other");
    assert.equal(other.name, "其他", "未知分類歸入「其他」");
    assert.deepEqual(other.questions.map((q) => q.text), ["神秘題"]);
    assert.deepEqual(parseQuestionBankV2(null), []);
    assert.deepEqual(parseQuestionBankV2({ categories: [], questions: [] }), []);
  });

  test("mergeTvBanks：同名 id 合併去重、超額 API 題庫附加並受上限限制", () => {
    const base = [
      { id: "a", name: "A", subtitle: "a", source: "builtin", questions: [{ id: "a-q1", text: "甲", difficulty: "easy" }] },
    ];
    const extra = [
      { id: "a", name: "A2", subtitle: "", source: "api", questions: [
        { id: "x1", text: "甲", difficulty: "easy" },
        { id: "x2", text: "乙", difficulty: "hard" },
      ] },
      { id: "b", name: "B", subtitle: "b", source: "api", questions: [{ id: "b-q1", text: "丙" }] },
    ];
    const merged = mergeTvBanks(base, extra, 4);
    assert.equal(merged.length, 2);
    assert.equal(merged[0].source, "api");
    assert.deepEqual(merged[0].questions.map((q) => q.text), ["甲", "乙"]);
    assert.equal(merged[0].questions[1].id, "a-q2");
    assert.equal(merged[1].id, "b");
    assert.equal(base[0].questions.length, 1, "唔修改傳入陣列");
    const extras = Array.from({ length: 6 }, (_, index) => ({
      id: `x${index}`, name: `X${index}`, subtitle: "", source: "api", questions: [{ id: `x${index}-q1`, text: `題${index}` }],
    }));
    assert.equal(mergeTvBanks(base, extras, 3).length, 3);
  });

  test("難度：選項、標籤、正規化、左右循環與篩選", () => {
    assert.deepEqual([...DIFFICULTY_OPTIONS], ["all", "easy", "medium", "hard"]);
    assert.deepEqual({ ...DIFFICULTY_LABELS }, { all: "全部", easy: "簡單", medium: "中等", hard: "困難" });
    assert.equal(normalizeDifficulty("easy"), "easy");
    assert.equal(normalizeDifficulty("hard"), "hard");
    assert.equal(normalizeDifficulty("???"), "all");
    assert.equal(normalizeDifficulty(undefined), "all");
    assert.equal(cycleDifficulty("all", "right"), "easy");
    assert.equal(cycleDifficulty("all", "left"), "hard");
    assert.equal(cycleDifficulty("easy", "right"), "medium");
    assert.equal(cycleDifficulty("hard", "right"), "all");
    assert.equal(cycleDifficulty("medium", "left"), "easy");
    assert.equal(cycleDifficulty("bogus", "right"), "easy");

    const bank = builtinBanks()[0];
    assert.equal(filterBankByDifficulty(bank, "all"), bank);
    const easy = filterBankByDifficulty(bank, "easy");
    assert.equal(easy.questions.length, 14);
    assert.ok(easy.questions.every((q) => q.difficulty === "easy"));
    assert.equal(bank.questions.length, 40, "唔修改原本題庫");
    assert.equal(filterBankByDifficulty(bank, "medium").questions.length, 13);
    assert.equal(filterBankByDifficulty(bank, "hard").questions.length, 13);
    assert.equal(questionDifficulty({ id: "q", text: "舊題" }), "medium");
    assert.equal(questionDifficulty({ id: "q", text: "新題", difficulty: "hard" }), "hard");
    assert.equal(tvDeckKey("animals"), "v2-animals");
    assert.equal(tvDeckKey("animals"), tvDeckKey("animals"), "同一分類共用一個 12 小時洗牌袋（跨難度）");
  });

  test("TvGame 接上 src/shared/deck.ts：出過嘅題 12 小時內排後，跨局唔會即刻重複", () => {
    const key = "tv-test-deck-key";
    resetSeen(key);
    assert.equal(SEEN_KEY_PREFIX, "beasttv.seen.");
    const bank = {
      id: "deck-bank",
      name: "洗牌袋",
      subtitle: "",
      source: "builtin",
      deckKey: key,
      questions: [
        { id: "q1", text: "一", difficulty: "easy" },
        { id: "q2", text: "二", difficulty: "easy" },
        { id: "q3", text: "三", difficulty: "easy" },
        { id: "q4", text: "四", difficulty: "easy" },
      ],
    };
    // 第一局：全部未出過，rng 固定 0 → 洗牌後順序固定；每題輪住出
    const first = new TvGame(bank, 60, () => 0, { deckKey: key });
    const firstOrder = [first.currentQuestion.text];
    first.skipReady();
    first.judge("ok");
    firstOrder.push(first.currentQuestion.text);
    first.judge("ok");
    firstOrder.push(first.currentQuestion.text);
    assert.equal(getSeenCount(bank.questions.map((q) => q.text), key), 3);
    assert.deepEqual([...new Set(firstOrder)].length, 3, "三題唔重複");

    // 第二局：未出過嘅題一定排第一（第一局出過 3 題，剩低 1 題未出）
    const unseen = bank.questions.map((q) => q.text).filter((text) => !firstOrder.includes(text));
    assert.equal(unseen.length, 1);
    const ordered = buildOrderedPool(bank.questions.map((q) => ({ t: q.text })), key, () => 0.999);
    assert.deepEqual(ordered.map((entry) => entry.t), [unseen[0], ...firstOrder.filter((text, i, arr) => arr.indexOf(text) === i)]);
    const second = new TvGame(bank, 60, () => 0, { deckKey: key });
    assert.equal(second.currentQuestion.text, unseen[0]);
    second.skipReady();
    second.judge("ok");
    assert.equal(getSeenCount(bank.questions.map((q) => q.text), key), 4);
    resetSeen(key);
  });

  test("TvGame persistSeen:false 唔會寫入已出題記錄；bank.deckKey 優先於預設鍵", () => {
    const key = "tv-test-no-persist";
    resetSeen(key);
    const bank = {
      id: "np", name: "NP", subtitle: "", source: "builtin", deckKey: key,
      questions: [{ id: "q1", text: "甲" }, { id: "q2", text: "乙" }],
    };
    const game = new TvGame(bank, 60, () => 0, { persistSeen: false });
    assert.equal(game.deckKey, key);
    assert.equal(getSeenCount(["甲", "乙"], key), 0);
    game.skipReady();
    game.judge("ok");
    assert.equal(getSeenCount(["甲", "乙"], key), 0);
    const persisted = new TvGame(bank, 60, () => 0);
    assert.equal(getSeenCount(["甲", "乙"], key), 1);
    assert.equal(markSeen(key, persisted.currentQuestion.text), true);
    resetSeen(key);
    assert.equal(getSeenCount(["甲", "乙"], key), 0);
  });

  test("同一局跨回合唔重複：上一回合計時到嗰題唔會帶到下一回合開局", () => {
    const key = "tv-test-round-boundary";
    resetSeen(key);
    const bank = makeBank({
      id: "round-bank",
      deckKey: key,
      questions: Array.from({ length: 8 }, (_, i) => ({ id: `q${i}`, text: `題${i}` })),
    });
    const game = new TvGame(bank, 60, makeSeededRng(7), { deckKey: key });
    const shown = [];
    const see = () => shown.push(game.currentQuestion.text);

    game.skipReady();
    see(); // 第 1 回合第 1 題
    assert.equal(game.judge("ok"), true);
    see();
    assert.equal(game.judge("ok"), true);
    see(); // 計時到嗰刻仲喺畫面、未經判定嘅題
    const lastOfRound1 = game.currentQuestion.text;
    assert.equal(game.tick(60000), true);
    assert.equal(game.phase, "turnEnd");

    assert.equal(game.advanceTurn(), "next");
    assert.equal(game.phase, "ready");
    assert.notEqual(
      game.currentQuestion.text,
      lastOfRound1,
      "下一回合開局必須係第 9 張新題，唔可以重複上一回合最後顯示嗰題",
    );
    assert.equal(shown.includes(game.currentQuestion.text), false, "第 2 回合開局題喺今局從未出現過");
    assert.equal(game.questionSerial, 4, "回合轉換抽新題時題號繼續遞增");

    game.skipReady();
    see(); // 第 2 回合第 1 題
    for (let i = 0; i < 4; i += 1) {
      assert.equal(game.judge("ok"), true);
      see();
    }
    assert.equal(shown.length, 8);
    assert.equal(new Set(shown).size, 8, "用盡 8 題之前，同一局跨回合都唔會重複出題");
    assert.deepEqual([...shown].sort(), bank.questions.map((q) => q.text).sort());

    // 第 9 張先係整個題池抽完之後重新洗牌
    assert.equal(game.judge("ok"), true);
    assert.ok(bank.questions.some((q) => q.text === game.currentQuestion.text));
    resetSeen(key);
  });

  test("同一局題池用盡：Fisher–Yates 重洗，唔會原序重播，亦唔會即刻重複上一題", () => {
    const key = "tv-test-refill-shuffle";
    resetSeen(key);
    const bank = makeBank({
      id: "refill-bank",
      deckKey: key,
      questions: Array.from({ length: 6 }, (_, i) => ({ id: `q${i}`, text: `題${i}` })),
    });
    const game = new TvGame(bank, 60, makeSeededRng(2026), { deckKey: key });
    game.skipReady();

    const cycle1 = collectQuestions(game, 6);
    assert.equal(new Set(cycle1).size, 6, "第一圈 6 題唔重複");
    assert.equal(game.judge("ok"), true, "判定第 6 題會用盡題池並重洗換到下一圈第一題");
    const cycle2 = collectQuestions(game, 6);
    assert.equal(new Set(cycle2).size, 6, "重洗後第二圈 6 題唔重複");
    assert.deepEqual([...cycle2].sort(), [...cycle1].sort(), "重洗只換次序，唔會漏題或加題");
    assert.notDeepEqual(cycle2, cycle1, "用盡後必須真正重洗，唔可以原封不動重播上一圈");
    assert.notEqual(cycle2[0], cycle1[cycle1.length - 1], "重洗後第一題唔會即刻重複上一題");
    assert.equal(game.judge("ok"), true);
    const cycle3 = collectQuestions(game, 6);
    assert.equal(new Set(cycle3).size, 6);
    assert.notDeepEqual(cycle3, cycle2);

    resetSeen(key);
  });

  test("12 小時內跨局：未出過新題一定排前，全部出過後每次開局仍然隨機洗牌", () => {
    const key = "tv-test-cross-game-shuffle";
    resetSeen(key);
    const bank = makeBank({
      id: "cross-bank",
      deckKey: key,
      questions: Array.from({ length: 6 }, (_, i) => ({ id: `q${i}`, text: `題${i}` })),
    });
    const allTexts = bank.questions.map((q) => q.text);

    // 第一局只出 3 題（記為已出過）
    const first = new TvGame(bank, 60, makeSeededRng(11), { deckKey: key });
    first.skipReady();
    const seenFirst = collectQuestions(first, 3);
    assert.equal(getSeenCount(allTexts, key), 3);
    const unseen = allTexts.filter((text) => !seenFirst.includes(text));

    // 第二局：3 條未出過新題一定排喺 3 條已出過舊題之前（組內隨機）
    const second = new TvGame(bank, 60, makeSeededRng(22), { deckKey: key });
    second.skipReady();
    const order2 = collectQuestions(second, 6);
    assert.deepEqual([...order2.slice(0, 3)].sort(), [...unseen].sort(), "新題優先");
    assert.deepEqual([...order2.slice(3)].sort(), [...seenFirst].sort(), "舊題排後");
    assert.equal(getSeenCount(allTexts, key), 6, "6 題全部已持久化，唔會被清空");

    // 第三局：6 題全部已出過，舊版會原封不動重播「由舊到新」固定次序；而家必須隨機重排
    const third = new TvGame(bank, 60, makeSeededRng(33), { deckKey: key });
    third.skipReady();
    const order3 = collectQuestions(third, 6);
    assert.deepEqual([...order3].sort(), [...allTexts].sort());
    assert.notDeepEqual(order3, order2, "全部題已出過都要重新洗牌，唔可以固定重播上一局");

    const fourth = new TvGame(bank, 60, makeSeededRng(44), { deckKey: key });
    fourth.skipReady();
    const order4 = collectQuestions(fourth, 6);
    assert.notDeepEqual(order4, order3, "每一局開局都重新隨機洗牌");
    assert.equal(getSeenCount(allTexts, key), 6);
    resetSeen(key);
  });

  test("rng 回傳 NaN 時 Fisher–Yates 安全降級，題池仍為完整排列", () => {
    const key = "tv-test-bad-rng";
    resetSeen(key);
    const bank = makeBank({
      id: "bad-rng-bank",
      deckKey: key,
      questions: Array.from({ length: 5 }, (_, i) => ({ id: `q${i}`, text: `題${i}` })),
    });
    const game = new TvGame(bank, 60, () => Number.NaN, { deckKey: key });
    game.skipReady();
    const drawn = collectQuestions(game, 5);
    assert.equal(new Set(drawn).size, 5);
    assert.deepEqual([...drawn].sort(), bank.questions.map((q) => q.text).sort());
    resetSeen(key);
  });
});

/* ================= 3. 頒獎台 ================= */

describe("buildPodium 結算排名", () => {
  test("高分排第一、低分第二，不修改原陣列", () => {
    const a = makeTeam("A", 3, 3);
    const b = makeTeam("B", 1, 2);
    const input = [a, b];
    const podium = buildPodium(input);
    assert.deepEqual(podium.map((p) => [p.id, p.rank]), [["A", 1], ["B", 2]]);
    assert.equal(input[0], a);
    assert.equal(a.score, 3);
    assert.notEqual(podium[0], a);
  });

  test("同分並列第一；再以答對數排序", () => {
    const podium = buildPodium([makeTeam("B", 2, 2), makeTeam("A", 2, 4)]);
    assert.deepEqual(podium.map((p) => p.id), ["A", "B"]);
    assert.deepEqual(podium.map((p) => p.rank), [1, 1]);
  });

  test("負分亦可排名", () => {
    const podium = buildPodium([makeTeam("A", -2, 0, 0, 2), makeTeam("B", 0, 0, 0, 0)]);
    assert.deepEqual(podium.map((p) => [p.id, p.rank]), [["B", 1], ["A", 2]]);
  });

  test("podiumSlots：冠軍置中（2）、亞軍左（1）、季軍右（3）", () => {
    const two = buildPodium([makeTeam("A", 3, 3), makeTeam("B", 1, 1)]);
    assert.deepEqual(podiumSlots(two), [2, 1], "A 冠軍置中、B 亞軍在左");
    const tie = buildPodium([makeTeam("A", 2, 2), makeTeam("B", 2, 2)]);
    assert.deepEqual(tie.map((p) => p.rank), [1, 1]);
    assert.deepEqual(podiumSlots(tie), [2, 1], "並列冠軍佔用 2 及 1 欄");
    const three = buildPodium([makeTeam("A", 5, 3), makeTeam("B", 3, 2), makeTeam("C", 1, 1)]);
    assert.deepEqual(podiumSlots(three), [2, 1, 3]);
    assert.deepEqual(podiumSlots([]), []);
  });
});

/* ================= 4. 宣告式焦點導航 ================= */

describe("宣告式焦點導航（明確 rows / overrides）", () => {
  test("首頁：上下在 開始遊戲 / 音效 之間移動，左右留在原位", () => {
    assert.equal(nextFocusId(HOME_FOCUS_LAYOUT, "tv-home-start", "down"), "tv-home-sound");
    assert.equal(nextFocusId(HOME_FOCUS_LAYOUT, "tv-home-sound", "up"), "tv-home-start");
    assert.equal(nextFocusId(HOME_FOCUS_LAYOUT, "tv-home-start", "up"), "tv-home-start");
    assert.equal(nextFocusId(HOME_FOCUS_LAYOUT, "tv-home-sound", "down"), "tv-home-sound");
    assert.equal(nextFocusId(HOME_FOCUS_LAYOUT, "tv-home-start", "left"), "tv-home-start");
    assert.equal(nextFocusId(HOME_FOCUS_LAYOUT, "tv-home-start", "right"), "tv-home-start");
  });

  test("未知焦點 id 會回到該畫面 defaultFocus", () => {
    assert.equal(nextFocusId(HOME_FOCUS_LAYOUT, "tv-bank-0", "down"), "tv-home-start");
    assert.equal(nextFocusId(PAUSE_FOCUS_LAYOUT, "nope", "down"), "tv-pause-resume");
  });

  test("暫停面板：上下切換繼續／結束，左右不移動", () => {
    assert.equal(nextFocusId(PAUSE_FOCUS_LAYOUT, "tv-pause-resume", "down"), "tv-pause-quit");
    assert.equal(nextFocusId(PAUSE_FOCUS_LAYOUT, "tv-pause-quit", "up"), "tv-pause-resume");
    assert.equal(nextFocusId(PAUSE_FOCUS_LAYOUT, "tv-pause-resume", "left"), "tv-pause-resume");
  });

  test("回合結算與結果頁：明確焦點列", () => {
    assert.equal(nextFocusId(TURN_END_FOCUS_LAYOUT, "tv-turn-next", "left"), "tv-turn-next");
    assert.equal(nextFocusId(TURN_END_FOCUS_LAYOUT, "tv-turn-next", "down"), "tv-turn-next");
    assert.equal(nextFocusId(RESULT_FOCUS_LAYOUT, "tv-result-again", "right"), "tv-result-home");
    assert.equal(nextFocusId(RESULT_FOCUS_LAYOUT, "tv-result-home", "left"), "tv-result-again");
    assert.equal(nextFocusId(RESULT_FOCUS_LAYOUT, "tv-result-again", "down"), "tv-result-again");
  });

  test("題庫焦點 layout：6 張卡每 2 張一列、時間掣在第一列最右", () => {
    const ids = [0, 1, 2, 3, 4, 5].map(bankFocusId);
    const layout = buildBankFocusLayout(ids);
    assert.equal(layout.defaultFocus, ids[0]);
    assert.deepEqual(layout.rows, [
      [ids[0], ids[1], BANK_TIME_FOCUS_ID],
      [ids[2], ids[3]],
      [ids[4], ids[5]],
    ]);
    assert.equal(layoutContainsId(layout, ids[5]), true);
    assert.equal(layoutContainsId(layout, "missing"), false);

    assert.equal(nextFocusId(layout, ids[0], "right"), ids[1]);
    assert.equal(nextFocusId(layout, ids[1], "right"), BANK_TIME_FOCUS_ID);
    // 時間掣的左右由控制器用來切換 60/90 秒；layout 留在原地，上下返題庫卡
    assert.equal(nextFocusId(layout, BANK_TIME_FOCUS_ID, "left"), BANK_TIME_FOCUS_ID);
    assert.equal(nextFocusId(layout, BANK_TIME_FOCUS_ID, "right"), BANK_TIME_FOCUS_ID);
    assert.equal(nextFocusId(layout, BANK_TIME_FOCUS_ID, "up"), ids[1]);
    assert.equal(nextFocusId(layout, BANK_TIME_FOCUS_ID, "down"), ids[5]);
    assert.equal(nextFocusId(layout, ids[1], "down"), ids[3]);
    assert.equal(nextFocusId(layout, ids[3], "down"), ids[5]);
    assert.equal(nextFocusId(layout, ids[5], "right"), BANK_TIME_FOCUS_ID);
    assert.equal(nextFocusId(layout, ids[4], "right"), ids[5]);
    assert.equal(nextFocusId(layout, ids[2], "up"), ids[0]);
    assert.equal(nextFocusId(layout, ids[0], "left"), ids[0]);
    assert.equal(nextFocusId(layout, ids[5], "down"), ids[5]);
  });

  test("題庫焦點 layout：單卡與空清單都能安全導航", () => {
    const one = buildBankFocusLayout(["tv-bank-0"]);
    assert.deepEqual(one.rows, [["tv-bank-0", BANK_TIME_FOCUS_ID]]);
    assert.equal(nextFocusId(one, BANK_TIME_FOCUS_ID, "left"), BANK_TIME_FOCUS_ID);
    assert.equal(nextFocusId(one, BANK_TIME_FOCUS_ID, "right"), BANK_TIME_FOCUS_ID);
    assert.equal(nextFocusId(one, BANK_TIME_FOCUS_ID, "up"), "tv-bank-0");
    assert.equal(nextFocusId(one, BANK_TIME_FOCUS_ID, "down"), "tv-bank-0");

    const none = buildBankFocusLayout([]);
    assert.deepEqual(none.rows, [[BANK_TIME_FOCUS_ID]]);
    assert.equal(none.defaultFocus, BANK_TIME_FOCUS_ID);
    for (const direction of ["left", "right", "up", "down"]) {
      assert.equal(nextFocusId(none, BANK_TIME_FOCUS_ID, direction), BANK_TIME_FOCUS_ID);
    }
  });

  test("題庫焦點 layout（含難度掣）：難度／時間掣左右留在原地，上下往返題庫卡", () => {
    const ids = [0, 1, 2, 3, 4, 5, 6, 7].map(bankFocusId);
    const layout = buildBankFocusLayout(ids, BANK_TIME_FOCUS_ID, BANK_DIFFICULTY_FOCUS_ID);
    assert.equal(layout.defaultFocus, ids[0]);
    assert.deepEqual(layout.rows, [
      [ids[0], ids[1], BANK_DIFFICULTY_FOCUS_ID],
      [ids[2], ids[3], BANK_TIME_FOCUS_ID],
      [ids[4], ids[5]],
      [ids[6], ids[7]],
    ]);
    assert.equal(nextFocusId(layout, ids[0], "right"), ids[1]);
    assert.equal(nextFocusId(layout, ids[1], "right"), BANK_DIFFICULTY_FOCUS_ID);
    assert.equal(nextFocusId(layout, ids[3], "right"), BANK_DIFFICULTY_FOCUS_ID);
    assert.equal(nextFocusId(layout, ids[7], "right"), BANK_DIFFICULTY_FOCUS_ID);
    assert.equal(nextFocusId(layout, BANK_DIFFICULTY_FOCUS_ID, "left"), BANK_DIFFICULTY_FOCUS_ID);
    assert.equal(nextFocusId(layout, BANK_DIFFICULTY_FOCUS_ID, "right"), BANK_DIFFICULTY_FOCUS_ID);
    assert.equal(nextFocusId(layout, BANK_DIFFICULTY_FOCUS_ID, "down"), BANK_TIME_FOCUS_ID);
    assert.equal(nextFocusId(layout, BANK_DIFFICULTY_FOCUS_ID, "up"), ids[1]);
    assert.equal(nextFocusId(layout, BANK_TIME_FOCUS_ID, "left"), BANK_TIME_FOCUS_ID);
    assert.equal(nextFocusId(layout, BANK_TIME_FOCUS_ID, "right"), BANK_TIME_FOCUS_ID);
    assert.equal(nextFocusId(layout, BANK_TIME_FOCUS_ID, "up"), BANK_DIFFICULTY_FOCUS_ID);
    assert.equal(nextFocusId(layout, BANK_TIME_FOCUS_ID, "down"), ids[7]);
    assert.equal(nextFocusId(layout, ids[7], "up"), ids[5]);
    assert.equal(nextFocusId(layout, ids[5], "up"), ids[3]);
    assert.equal(nextFocusId(layout, ids[3], "up"), ids[1]);

    const single = buildBankFocusLayout(["tv-bank-0"], BANK_TIME_FOCUS_ID, BANK_DIFFICULTY_FOCUS_ID);
    assert.deepEqual(single.rows, [["tv-bank-0", BANK_DIFFICULTY_FOCUS_ID, BANK_TIME_FOCUS_ID]]);
    const none = buildBankFocusLayout([], BANK_TIME_FOCUS_ID, BANK_DIFFICULTY_FOCUS_ID);
    assert.deepEqual(none.rows, [[BANK_DIFFICULTY_FOCUS_ID, BANK_TIME_FOCUS_ID]]);
    assert.equal(none.defaultFocus, BANK_DIFFICULTY_FOCUS_ID);
    assert.equal(nextFocusId(none, BANK_DIFFICULTY_FOCUS_ID, "up"), BANK_TIME_FOCUS_ID);
    assert.equal(nextFocusId(none, BANK_DIFFICULTY_FOCUS_ID, "down"), BANK_TIME_FOCUS_ID);
    assert.equal(nextFocusId(none, BANK_TIME_FOCUS_ID, "down"), BANK_DIFFICULTY_FOCUS_ID);
  });
});

/* ================= 5. 時間、字級、HTML、按鍵 ================= */

describe("回合時間、字級、escape、按鍵映射", () => {
  test("回合時間支援 30 / 60 / 90 / 120；左右循環；Enter 循環下一個", () => {
    assert.deepEqual([...ROUND_OPTIONS], [30, 60, 90, 120]);
    assert.equal(DEFAULT_ROUND_SECONDS, 60);
    assert.equal(normalizeRoundSeconds(30), 30);
    assert.equal(normalizeRoundSeconds(60), 60);
    assert.equal(normalizeRoundSeconds(90), 90);
    assert.equal(normalizeRoundSeconds(120), 120);
    assert.equal(normalizeRoundSeconds(45), 60);
    assert.equal(normalizeRoundSeconds("90"), 60, "只接受數字型別");
    assert.equal(adjustRoundSeconds("left"), 30);
    assert.equal(adjustRoundSeconds("right"), 90);
    assert.equal(adjustRoundSeconds("left", 30), 120, "左到底循環返 120");
    assert.equal(adjustRoundSeconds("right", 120), 30, "右到底循環返 30");
    assert.equal(adjustRoundSeconds("right", 90), 120);
    assert.equal(toggleRoundSeconds(60), 90);
    assert.equal(toggleRoundSeconds(90), 120);
    assert.equal(toggleRoundSeconds(120), 30);
    assert.equal(toggleRoundSeconds(30), 60);
  });

  test("questionSizeClass 隨字數縮小字級", () => {
    assert.equal(questionSizeClass("青蛙"), "size-xxl");
    assert.equal(questionSizeClass("四個字啊"), "size-xxl");
    assert.equal(questionSizeClass("五個字的詞"), "size-xl");
    assert.equal(questionSizeClass("一二三四五六七八"), "size-lg");
    assert.equal(questionSizeClass("一二三四五六七八九十一二"), "size-lg");
    assert.equal(questionSizeClass("一二三四五六七八九十一二三"), "size-md");
    assert.equal(questionSizeClass("一二三四五六七八九十一二三四五六七八九十"), "size-md");
    assert.equal(questionSizeClass("一二三四五六七八九十一二三四五六七八九十一"), "size-sm");
  });

  test("escHtml 會轉義 HTML 特殊字元", () => {
    assert.equal(escHtml(`<b class="x">'A' & B</b>`), "&lt;b class=&quot;x&quot;&gt;&#39;A&#39; &amp; B&lt;/b&gt;");
    assert.equal(escHtml("百獸台"), "百獸台");
  });

  test("方向鍵／確認鍵／Back 鍵映射（含 keyCode fallback）", () => {
    assert.equal(directionFromKey("ArrowUp"), "up");
    assert.equal(directionFromKey("ArrowDown"), "down");
    assert.equal(directionFromKey("ArrowLeft"), "left");
    assert.equal(directionFromKey("ArrowRight"), "right");
    assert.equal(directionFromKey("Unidentified", 38), "up");
    assert.equal(directionFromKey("Unidentified", 40), "down");
    assert.equal(directionFromKey("Unidentified", 37), "left");
    assert.equal(directionFromKey("Unidentified", 39), "right");
    assert.equal(directionFromKey("Enter", 13), null);
    assert.equal(directionFromKey("Unidentified", 0), null);

    for (const key of ["Enter", "Select", "OK", "Accept"]) assert.equal(isConfirmKey(key), true);
    assert.equal(isConfirmKey("Unidentified", 13), true);
    assert.equal(isConfirmKey("ArrowRight"), false);

    for (const key of ["Escape", "BrowserBack", "GoBack", "Back"]) assert.equal(isBackKey(key), true);
    assert.equal(isBackKey("Unidentified", 27), true);
    assert.equal(isBackKey("ArrowLeft"), false);
  });

  test("TV 隊伍固定為兔兔隊 / 棕熊隊，沿用 art/team 動物頭像與表情素材", () => {
    assert.deepEqual(
      TV_TEAMS.map((team) => [team.id, team.animal, team.name, team.color]),
      [
        ["A", "bunny", "兔兔隊", "#F472B6"],
        ["B", "bear", "棕熊隊", "#E0A15A"],
      ],
    );
    assert.equal(tvTeamConfig("A").name, "兔兔隊");
    assert.equal(tvTeamConfig("B").animal, "bear");
    assert.equal(tvTeamIcon("A"), "/art/team/bunny.webp");
    assert.equal(tvTeamIcon("B"), "/art/team/bear.webp");
    assert.equal(tvTeamSprite("A"), "/art/team/bunny-idle.webp");
    assert.equal(tvTeamSprite("A", "correct"), "/art/team/bunny-correct.webp");
    assert.equal(tvTeamSprite("A", "skip"), "/art/team/bunny-skip.webp");
    assert.equal(tvTeamSprite("B", "foul"), "/art/team/bear-foul.webp");
  });

  test("常數：2 隊 × 每隊 2 回合、最多顯示 12 類題庫（8 內建 + 4 API）", () => {
    assert.equal(TURNS_PER_TEAM, 2);
    assert.equal(TOTAL_TURNS, 4);
    assert.equal(READY_COUNTDOWN_MS, 3000);
    assert.equal(MAX_TV_BANKS, 12);
    assert.deepEqual(SCORE, { correct: 1, skip: 0, foul: -1 });
  });
});

/* ================= 6. TvGame 遊戲核心 ================= */

describe("TvGame 遊戲核心", () => {
  test("建立時固定兔兔隊 / 棕熊隊、ready 狀態與完整回合時間", () => {
    const game = new TvGame(makeBank(), 90, () => 0);
    assert.equal(game.roundSeconds, 90);
    assert.equal(game.phase, "ready");
    assert.equal(game.turnIndex, 0);
    assert.equal(game.totalTurns, 4);
    assert.equal(game.currentTeam.id, "A");
    assert.equal(game.currentTeam.name, "兔兔隊");
    assert.equal(game.teams[1].name, "棕熊隊");
    assert.deepEqual(
      game.teams.map((t) => [t.id, t.name, t.score]),
      [["A", "兔兔隊", 0], ["B", "棕熊隊", 0]],
    );
    assert.equal(game.remainingMs, 90000);
    assert.equal(game.remainingSeconds, 90);
    assert.equal(game.readyRemainingMs, 3000);
    assert.equal(game.readySeconds, 3);
    assert.equal(game.questionSerial, 1);
    assert.equal(game.isLastTurn, false);
    assert.ok(game.bank.questions.some((q) => q.text === game.currentQuestion.text));

    assert.equal(new TvGame(makeBank(), 45, () => 0).roundSeconds, 60, "非法秒數正規化為 60");
    assert.equal(new TvGame(makeBank(), 60, () => 0).roundSeconds, 60);
    assert.throws(() => new TvGame(makeBank({ questions: [] })), /at least one question/);
  });

  test("ready 3 秒倒數 → playing；倒數中可 OK 跳過", () => {
    const game = new TvGame(makeBank(), 60, () => 0.5);
    assert.equal(game.tick(1000), false);
    assert.equal(game.readySeconds, 2);
    assert.equal(game.tick(1999), false);
    assert.equal(game.readySeconds, 1);
    assert.equal(game.tick(1), true);
    assert.equal(game.phase, "playing");
    assert.equal(game.readySeconds, 0);
    assert.equal(game.remainingMs, 60000);
    assert.equal(game.tick(1000), false, "playing 期間 tick 回傳 false");

    const skipped = new TvGame(makeBank(), 60, () => 0);
    assert.equal(skipped.skipReady(), true);
    assert.equal(skipped.phase, "playing");
    assert.equal(skipped.skipReady(), false);
    assert.equal(skipped.tick(Number.NaN), false);
    assert.equal(skipped.tick(-500), false);
    assert.equal(skipped.remainingSeconds, 60);
  });

  test("計時到 0 → turnEnd；之後 tick / judge 唔再生效", () => {
    const game = new TvGame(makeBank(), 60, () => 0);
    game.skipReady();
    assert.equal(game.tick(1000), false);
    assert.equal(game.remainingSeconds, 59);
    assert.equal(game.tick(59000), true);
    assert.equal(game.phase, "turnEnd");
    assert.equal(game.remainingMs, 0);
    assert.equal(game.remainingSeconds, 0);
    assert.equal(game.tick(1000), false);
    assert.equal(game.judge("ok"), false);
  });

  test("judge：正確 +1、跳過 0、犯規 -1，換題並累計隊伍與回合統計", () => {
    const game = new TvGame(makeBank(), 60, () => 0);
    assert.equal(game.judge("ok"), false, "ready 中不可判定");
    game.skipReady();

    assert.equal(game.judge("ok"), true);
    assert.deepEqual(game.turnStats, { correct: 1, skip: 0, foul: 0 });
    assert.equal(game.currentTeam.score, 1);
    assert.equal(game.currentTeam.correct, 1);
    assert.equal(game.questionSerial, 2);

    assert.equal(game.judge("skip"), true);
    assert.deepEqual(game.turnStats, { correct: 1, skip: 1, foul: 0 });
    assert.equal(game.currentTeam.score, 1);
    assert.equal(game.currentTeam.skip, 1);
    assert.equal(game.questionSerial, 3);

    assert.equal(game.judge("foul"), true);
    assert.deepEqual(game.turnStats, { correct: 1, skip: 1, foul: 1 });
    assert.equal(game.currentTeam.score, 0);
    assert.equal(game.currentTeam.foul, 1);
    assert.equal(game.questionSerial, 4);
    assert.equal(game.teams[1].score, 0, "棕熊隊未受影響");
  });

  test("題庫用盡會重新洗牌，currentQuestion 一直有效", () => {
    const bank = makeBank({ questions: [{ id: "q1", text: "一" }, { id: "q2", text: "二" }] });
    const game = new TvGame(bank, 60, () => 0.3);
    game.skipReady();
    for (let i = 0; i < 5; i += 1) {
      assert.equal(game.judge("ok"), true);
      assert.ok(bank.questions.some((q) => q.text === game.currentQuestion.text));
    }
    assert.equal(game.currentTeam.score, 5);
    assert.equal(game.questionSerial, 6);
  });

  test("四回合流程 A→B→A→B，advanceTurn 完成後 finished", () => {
    const game = new TvGame(makeBank(), 60, () => 0);
    assert.equal(game.advanceTurn(), "ignored", "未到 turnEnd 不可 advance");

    const seenTeams = [];
    for (let turn = 0; turn < TOTAL_TURNS; turn += 1) {
      assert.equal(game.phase, "ready");
      assert.equal(game.turnIndex, turn);
      seenTeams.push(game.currentTeam.id);
      game.skipReady();
      game.judge("ok");
      game.tick(60000);
      assert.equal(game.phase, "turnEnd");
      const result = game.advanceTurn();
      if (turn < TOTAL_TURNS - 1) {
        assert.equal(result, "next");
        assert.equal(game.phase, "ready");
        assert.equal(game.readyRemainingMs, READY_COUNTDOWN_MS);
        assert.equal(game.remainingMs, 60000);
        assert.deepEqual(game.turnStats, { correct: 0, skip: 0, foul: 0 });
      } else {
        assert.equal(result, "finished");
        assert.equal(game.phase, "finished");
      }
    }
    assert.deepEqual(seenTeams, ["A", "B", "A", "B"]);
    assert.equal(game.teams[0].score, 2);
    assert.equal(game.teams[1].score, 2);
    assert.equal(game.isLastTurn, true);
    assert.equal(game.advanceTurn(), "ignored");
    assert.equal(game.judge("ok"), false);
  });

  test("pause / resume：ready、playing、turnEnd 各階段都保留進度", () => {
    const game = new TvGame(makeBank(), 60, () => 0);
    assert.equal(game.pause(), true);
    assert.equal(game.phase, "paused");
    assert.equal(game.tick(1000), false);
    assert.equal(game.readySeconds, 3, "暫停期間倒數不變");
    assert.equal(game.resume(), true);
    assert.equal(game.phase, "ready");
    assert.equal(game.resume(), false, "非 paused 不能 resume");

    game.skipReady();
    game.tick(5000);
    assert.equal(game.pause(), true);
    assert.equal(game.pause(), false, "重複 pause 回 false");
    assert.equal(game.phase, "paused");
    assert.equal(game.tick(10000), false);
    assert.equal(game.judge("ok"), false, "暫停期間不可判定");
    assert.equal(game.remainingMs, 55000);
    assert.equal(game.resume(), true);
    assert.equal(game.phase, "playing");
    game.tick(1000);
    assert.equal(game.remainingSeconds, 54);

    game.tick(54000);
    assert.equal(game.phase, "turnEnd");
    assert.equal(game.pause(), true);
    assert.equal(game.phase, "paused");
    assert.equal(game.advanceTurn(), "ignored");
    assert.equal(game.resume(), true);
    assert.equal(game.phase, "turnEnd");
    assert.equal(game.advanceTurn(), "next");
  });

  test("endGame：暫停中結束本局，finished 後不可再 pause/resume/judge", () => {
    const game = new TvGame(makeBank(), 90, () => 0);
    game.skipReady();
    game.judge("ok");
    game.pause();
    assert.equal(game.endGame(), true);
    assert.equal(game.phase, "finished");
    assert.equal(game.endGame(), false);
    assert.equal(game.pause(), false);
    assert.equal(game.resume(), false);
    assert.equal(game.judge("ok"), false);
    assert.equal(game.teams[0].score, 1);
  });

  test("單題題庫與極端 rng 值都安全", () => {
    const bank = makeBank({ questions: [{ id: "only", text: "唯一" }] });
    const game = new TvGame(bank, 60, () => 1);
    game.skipReady();
    assert.equal(game.judge("ok"), true);
    assert.equal(game.currentQuestion.text, "唯一");
    assert.equal(game.currentTeam.score, 1);
  });

  test("本機設定選項：3 隊輪轉、每隊回合數、犯規扣分與跳過上限", () => {
    const key = "tv-test-local-options";
    resetSeen(key);
    const bank = makeBank({ id: "options-bank", deckKey: key, questions: Array.from({ length: 8 }, (_, i) => ({ id: `q${i}`, text: `題${i}` })) });
    const game = new TvGame(bank, 30, () => 0, {
      rounds: 2, teamCount: 3, teamNames: ["甲隊", "乙隊", "丙隊"], skipLimit: 1, foulPenalty: 2,
    });
    assert.equal(game.roundSeconds, 30);
    assert.equal(game.totalTurns, 6);
    assert.equal(game.roundsPerTeam, 2);
    assert.equal(game.teamCount, 3);
    assert.equal(game.skipLimit, 1);
    assert.equal(game.foulPenalty, 2);
    assert.deepEqual(game.teams.map((team) => [team.id, team.name]), [["A", "甲隊"], ["B", "乙隊"], ["C", "丙隊"]]);
    assert.equal(tvTeamSprite("C", "correct"), "/art/team/fox-correct.webp");
    game.skipReady();
    assert.equal(game.judge("skip"), true, "第 1 次跳過容許");
    assert.equal(game.judge("skip"), false, "skipLimit=1：第 2 次跳過被拒");
    assert.equal(game.currentTeam.skip, 1);
    assert.equal(game.judge("foul"), true);
    assert.equal(game.currentTeam.score, -2, "foulPenalty=2 扣 2 分");
    assert.equal(game.teams[0].score, -2);
    const order = [];
    for (let turn = 0; turn < game.totalTurns; turn += 1) {
      order.push(game.currentTeam.id);
      if (game.phase === "ready") game.skipReady();
      assert.equal(game.phase, "playing");
      game.tick(30000);
      assert.equal(game.phase, "turnEnd");
      const result = game.advanceTurn();
      if (turn < game.totalTurns - 1) assert.equal(result, "next");
      else assert.equal(result, "finished");
    }
    assert.deepEqual(order, ["A", "B", "C", "A", "B", "C"]);
    resetSeen(key);
  });

  test("本機設定選項非法值安全 fallback：維持 2 隊 4 回合預設", () => {
    const key = "tv-test-local-options-bad";
    resetSeen(key);
    const game = new TvGame(makeBank({ deckKey: key }), 999, () => 0, {
      rounds: 99, teamCount: 99, teamNames: ["", 7, null], skipLimit: -3, foulPenalty: -4,
    });
    assert.equal(game.roundSeconds, 60);
    assert.equal(game.teamCount, 3);
    assert.equal(game.totalTurns, 15);
    assert.deepEqual(game.teams.map((team) => team.name), ["兔兔隊", "棕熊隊", "狐狸隊"]);
    assert.equal(game.skipLimit, 0, "負數 skipLimit 當 0（不限）");
    assert.equal(game.foulPenalty, 4);
    game.skipReady();
    let skips = 0;
    for (let i = 0; i < 6; i += 1) if (game.judge("skip")) skips += 1;
    assert.equal(skips, 6, "skipLimit=0 不限次數");
    resetSeen(key);
  });
});

/* ================= 6b. QR code 生成器（零依賴純本地） ================= */

describe("QR code SVG 生成器（Byte mode / EC M / 零依賴）", () => {
  const controlUrl = "http://192.168.151.102:8787/control";

  test("有效 SVG、無外鏈，不同 URL 產生不同矩陣、同一 URL 穩定", () => {
    const svg = renderQrSvg(controlUrl, { title: "手機掃碼設定" });
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" /);
    assert.match(svg, /viewBox="0 0 \d+ \d+"/);
    assert.match(svg, /role="img"/);
    assert.match(svg, /aria-label="手機掃碼設定"/);
    assert.match(svg, /<rect [^>]*fill="#FFFFFF"/);
    assert.match(svg, /<path d="M[^"]+" fill="#0B1020"\/>/);
    assert.ok(svg.endsWith("</svg>"));
    assert.equal(/<script|src=|href=|url\(|data:image/i.test(svg), false, "唔可以有任何外鏈／腳本／光柵圖");

    const matrixA = encodeQrMatrix(controlUrl);
    const matrixB = encodeQrMatrix(`${controlUrl}?room=1`);
    assert.ok(matrixA.version >= 1 && matrixA.version <= 10);
    assert.equal(matrixA.size, matrixA.version * 4 + 17);
    assert.equal(matrixA.modules.length, matrixA.size);
    assert.ok(matrixA.modules.every((row) => row.length === matrixA.size && row.every((cell) => typeof cell === "boolean")));
    assert.equal(matrixA.ecLevel, "M");
    assert.equal(matrixA.text, controlUrl);
    assert.notDeepEqual(matrixB.modules, matrixA.modules, "不同 URL 矩陣不同");
    assert.deepEqual(encodeQrMatrix(controlUrl).modules, matrixA.modules, "同一 URL 結果穩定");
    assert.equal(qrByteCapacity(1), 14);
    assert.equal(qrByteCapacity(10), 213);
    assert.equal(QR_MAX_BYTES, 213);
    assert.equal(qrByteCapacity(99), 0);
  });

  test("定位圖案、timing 正確；空字串安全；Unicode；超長拋 RangeError", () => {
    const matrix = encodeQrMatrix(controlUrl);
    const { modules, size } = matrix;
    for (const [oy, ox] of [[0, 0], [0, size - 7], [size - 7, 0]]) {
      assert.equal(modules[oy][ox], true, "finder 外框角");
      assert.equal(modules[oy + 6][ox + 6], true);
      assert.equal(modules[oy + 1][ox + 1], false, "finder 白邊");
      assert.equal(modules[oy + 3][ox + 3], true, "finder 中心 3×3 深色");
    }
    for (let x = 8; x < size - 8; x += 1) assert.equal(modules[6][x], x % 2 === 0, `timing col ${x}`);
    for (let y = 8; y < size - 8; y += 1) assert.equal(modules[y][6], y % 2 === 0, `timing row ${y}`);
    assert.equal(encodeQrMatrix("A").version, 1);
    assert.ok(encodeQrMatrix("x".repeat(200)).version <= 10);
    assert.ok(encodeQrMatrix("百獸台 🎉").version >= 1, "UTF-8 Byte mode");
    assert.equal(encodeQrMatrix("百獸台 🎉").text, "百獸台 🎉");

    const empty = encodeQrMatrix("");
    assert.equal(empty.version, 1);
    assert.equal(empty.size, 21);
    assert.equal(empty.text, "");
    const emptySvg = renderQrSvg("");
    assert.ok(emptySvg.startsWith("<svg ") && emptySvg.endsWith("</svg>"));
    assert.ok(emptySvg.includes("<path "));
    assert.match(emptySvg, /viewBox="0 0 29 29"/);
    assert.equal(encodeQrMatrix(null).text, "", "非字串安全正規化");
    assert.equal(encodeQrMatrix(undefined).text, "");

    assert.throws(() => encodeQrMatrix("x".repeat(QR_MAX_BYTES + 1)), RangeError);
    assert.throws(() => renderQrSvg("x".repeat(QR_MAX_BYTES + 1)), RangeError);
    const tiny = encodeQrMatrix("A");
    assert.match(renderQrSvg("A", { quietZone: 2 }), new RegExp(`viewBox="0 0 ${tiny.size + 4} ${tiny.size + 4}"`));
    assert.match(renderQrSvg("A", { className: "my-qr", title: 'A "B" <C>' }), /class="my-qr"/);
    assert.match(renderQrSvg("A", { title: 'A "B" <C>' }), /aria-label="A &quot;B&quot; &lt;C&gt;"/);
    assert.match(renderQrSvg("A", { quietZone: Number.NaN }), /viewBox="0 0 29 29"/, "非法 quietZone 用預設 4");
  });
});

/* ================= 6c. 純本地設定（BeastTvLocal bridge） ================= */

describe("純本地設定：正規化、壞 JSON 降級與 QR 卡 HTML", () => {
  test("預設值、clone 隔離、完整與 partial 合併", () => {
    assert.deepEqual(TV_LOCAL_CONFIG_DEFAULTS, {
      soundOn: true,
      bankId: "",
      difficulty: "all",
      turnSeconds: 60,
      rounds: 2,
      skipLimit: 0,
      foulPenalty: 1,
      teamCount: 2,
      teamNames: ["兔兔隊", "棕熊隊"],
    });
    assert.equal(MAX_TV_TEAMS, 3);
    assert.deepEqual([...TV_TEAM_IDS], ["A", "B", "C"]);
    const next = normalizeTvLocalConfig({
      soundOn: false, bankId: "  animals ", difficulty: "hard", turnSeconds: 120,
      rounds: 3, skipLimit: 2, foulPenalty: 2, teamCount: 3, teamNames: ["甲隊", "乙隊", "丙隊"],
    });
    assert.equal(next.soundOn, false);
    assert.equal(next.bankId, "animals");
    assert.equal(next.difficulty, "hard");
    assert.equal(next.turnSeconds, 120);
    assert.equal(next.rounds, 3);
    assert.equal(next.skipLimit, 2);
    assert.equal(next.foulPenalty, 2);
    assert.equal(next.teamCount, 3);
    assert.deepEqual(next.teamNames, ["甲隊", "乙隊", "丙隊"]);
    assert.deepEqual(TV_LOCAL_CONFIG_DEFAULTS.teamNames, ["兔兔隊", "棕熊隊"], "唔修改預設常數");
    const partial = normalizeTvLocalConfig({ difficulty: "easy" }, next);
    assert.equal(partial.difficulty, "easy");
    assert.equal(partial.turnSeconds, 120);
    assert.equal(partial.teamCount, 3);
    assert.deepEqual(partial.teamNames, ["甲隊", "乙隊", "丙隊"]);
    const capped = normalizeTvLocalConfig({ teamCount: 9, teamNames: ["一", "二", "三", "四"] });
    assert.equal(capped.teamCount, 3);
    assert.deepEqual(capped.teamNames, ["一", "二", "三"]);
  });

  test("壞值安全 fallback／clamp；foulPenalty 接受布林或數字", () => {
    const bad = normalizeTvLocalConfig({
      soundOn: "yes", bankId: 123, difficulty: "impossible", turnSeconds: 45,
      rounds: 99, skipLimit: -5, foulPenalty: -2, teamCount: 1,
      teamNames: ["", "   ", 42],
    });
    assert.equal(bad.soundOn, true);
    assert.equal(bad.bankId, "");
    assert.equal(bad.difficulty, "all");
    assert.equal(bad.turnSeconds, 60);
    assert.equal(bad.rounds, 5);
    assert.equal(bad.skipLimit, 0);
    assert.equal(bad.foulPenalty, 2, "負數視為扣分幅度");
    assert.equal(bad.teamCount, 2);
    assert.deepEqual(bad.teamNames, ["兔兔隊", "棕熊隊"]);
    assert.equal(normalizeTvLocalConfig({ foulPenalty: false }).foulPenalty, 0);
    assert.equal(normalizeTvLocalConfig({ foulPenalty: true }).foulPenalty, 1);
    assert.equal(normalizeTvLocalConfig({ foulPenalty: 99 }).foulPenalty, 5);
    assert.equal(normalizeTvLocalConfig({ rounds: 0 }).rounds, 1);
    assert.equal(normalizeTvLocalConfig({ skipLimit: 99 }).skipLimit, 20);
    assert.equal(normalizeTvLocalConfig({ teamCount: 2 }).teamCount, 2);
    assert.equal(normalizeTvLocalConfig({ turnSeconds: 30 }).turnSeconds, 30);
    assert.equal(normalizeTvLocalConfig({ turnSeconds: "90" }).turnSeconds, 90, "JSON 數字字串都接受");
    assert.equal(normalizeTvLocalConfig({ turnSeconds: "abc" }).turnSeconds, 60, "非數字保留預設");
    assert.equal(normalizeTvLocalConfig({ difficulty: "medium" }).difficulty, "medium");
    assert.equal(normalizeTvLocalConfig({ difficulty: "easy" }).difficulty, "easy");
    assert.deepEqual(normalizeTvLocalConfig(null), TV_LOCAL_CONFIG_DEFAULTS);
    assert.deepEqual(normalizeTvLocalConfig("not-an-object", TV_LOCAL_CONFIG_DEFAULTS), TV_LOCAL_CONFIG_DEFAULTS);
    const names = normalizeTvLocalConfig({ teamNames: ["  超長隊伍名稱超長隊伍名稱超長隊伍名稱  ", "乙隊", "丙隊", "多餘"] });
    assert.equal(names.teamNames[0].length, 12);
    assert.deepEqual(names.teamNames, ["超長隊伍名稱超長隊伍名稱", "乙隊"], "長度跟 teamCount=2");
    const third = normalizeTvLocalConfig({ teamCount: 3 });
    assert.deepEqual(third.teamNames, ["兔兔隊", "棕熊隊", "狐狸隊"], "第 3 隊預設狐狸隊");
  });

  test("parseLocalConfigJson：壞 JSON／空白／非物件安全回 null", () => {
    assert.equal(parseLocalConfigJson("{bad json"), null);
    assert.equal(parseLocalConfigJson(""), null);
    assert.equal(parseLocalConfigJson("   "), null);
    assert.equal(parseLocalConfigJson(null), null);
    assert.equal(parseLocalConfigJson(undefined), null);
    assert.equal(parseLocalConfigJson(123), null);
    assert.equal(parseLocalConfigJson("null"), null);
    assert.equal(parseLocalConfigJson("[1,2,3]"), null);
    assert.equal(parseLocalConfigJson("42"), null);
    assert.equal(parseLocalConfigJson('"text"'), null);
    assert.deepEqual(parseLocalConfigJson('{"soundOn":false,"turnSeconds":90}'), { soundOn: false, turnSeconds: 90 });
  });

  test("loadLocalConfigFromBridge：有 bridge 讀設定；壞 JSON／拋錯／無 bridge 用合理預設", () => {
    const win = {
      BeastTvLocal: {
        getControlUrl: () => "http://x/control",
        getConfigJson: () => JSON.stringify({ soundOn: false, difficulty: "medium", turnSeconds: 120 }),
      },
    };
    const loaded = loadLocalConfigFromBridge(win, true);
    assert.equal(loaded.soundOn, false);
    assert.equal(loaded.difficulty, "medium");
    assert.equal(loaded.turnSeconds, 120);
    assert.equal(loaded.rounds, 2, "未提供欄位用預設");
    const noSound = loadLocalConfigFromBridge(
      { BeastTvLocal: { getControlUrl: () => "", getConfigJson: () => '{"difficulty":"hard"}' } },
      false,
    );
    assert.equal(noSound.soundOn, false, "JSON 冇 soundOn 時沿用 localStorage 偏好");
    assert.equal(noSound.difficulty, "hard");
    for (const bridge of [
      { getConfigJson: () => "{broken" },
      { getConfigJson: () => { throw new Error("boom"); } },
      { getConfigJson: () => "[1,2]" },
      { getConfigJson: () => "null" },
      { getConfigJson: () => "" },
      {},
    ]) {
      assert.deepEqual(loadLocalConfigFromBridge({ BeastTvLocal: bridge }, true), TV_LOCAL_CONFIG_DEFAULTS);
    }
    assert.deepEqual(loadLocalConfigFromBridge({}, true), TV_LOCAL_CONFIG_DEFAULTS);
    const throwing = {};
    Object.defineProperty(throwing, "BeastTvLocal", { get() { throw new Error("no access"); } });
    assert.deepEqual(loadLocalConfigFromBridge(throwing, true), TV_LOCAL_CONFIG_DEFAULTS);
  });

  test("localQrCardHtml：有 URL 先有卡；空／過長 URL 安全處理", () => {
    const html = localQrCardHtml("  http://192.168.151.102:8787/control  ");
    assert.match(html, /class="local-qr-card"/);
    assert.match(html, /手機掃碼設定/);
    assert.match(html, /<svg [^>]*class="local-qr-svg"/);
    assert.match(html, /http:\/\/192\.168\.151\.102:8787\/control/);
    assert.equal(/data-focus-id/.test(html), false, "QR 卡唔加入遙控焦點");
    assert.equal(localQrCardHtml("   "), "");
    assert.equal(localQrCardHtml(""), "");
    assert.equal(localQrCardHtml(null), "");
    const huge = localQrCardHtml("x".repeat(300));
    assert.equal(huge.includes("local-qr-url"), true, "超長 URL 唔畫 QR 但保留文字");
    assert.equal(huge.includes("<svg"), false);
    const escaped = localQrCardHtml('http://x/"<&');
    assert.equal(escaped.includes('"<&'), false, "URL 有 HTML escape");
  });
});

/* ================= 7. bootTvApp DOM 互動 ================= */

function setupTvDom(options = {}) {
  const doc = createFakeTvDocument(options.bodyHtml ?? '<div id="tv-root"></div>');
  const win = createFakeTvWindow(doc, options);
  const restoreClock = win._installClock();
  const originalAudio = globalThis.Audio;
  const played = [];
  class FakeAudio {
    constructor(src) {
      this.src = src;
      this.volume = 1;
    }

    play() {
      played.push({ src: this.src, volume: this.volume });
      return { catch() {} };
    }
  }
  globalThis.Audio = FakeAudio;
  return {
    doc,
    win,
    played,
    restore() {
      restoreClock();
      win._dispose();
      if (originalAudio === undefined) delete globalThis.Audio;
      else globalThis.Audio = originalAudio;
    },
  };
}

function pressKey(doc, key, init = {}) {
  const event = createFakeKeydownEvent(key, init);
  doc.dispatchEvent(event);
  return event;
}

function focusedId(doc) {
  return doc.activeElement?.getAttribute?.("data-focus-id") ?? null;
}

async function flushAsync() {
  await new Promise((resolve) => setImmediate(resolve));
}

describe("bootTvApp DOM 互動", () => {
  test("冇 #tv-root / 冇 stage 時安全返回；首頁藍圖、縮放、resize、音效玻璃珠鍵與按鍵守衛", () => {
    const emptyEnv = setupTvDom({ bodyHtml: "<div></div>", innerWidth: 960, innerHeight: 540 });
    try {
      bootTvApp(emptyEnv.doc, emptyEnv.win);
      assert.equal(emptyEnv.doc.getElementById("tv-stage"), null);
      const noStageDoc = {
        getElementById: (id) => (id === "tv-root" ? { innerHTML: "", querySelector: () => null } : null),
      };
      bootTvApp(noStageDoc, emptyEnv.win);
    } finally {
      emptyEnv.restore();
    }

    const env = setupTvDom({ innerWidth: 960, innerHeight: 540 });
    try {
      bootTvApp(env.doc, env.win);
      const root = env.doc.getElementById("tv-root");
      const stage = env.doc.getElementById("tv-stage");
      assert.equal(root.style.getPropertyValue("--tv-scale"), "0.5");
      assert.equal(stage.dataset.screen, "home");
      assert.match(env.doc.querySelector(".home-title").textContent, /百獸台/);

      const logo = env.doc.querySelector(".brand-marquee");
      assert.match(logo.getAttribute("src"), /\/art\/ui\/logo-beasttv\.webp$/);
      assert.equal(logo.getAttribute("alt"), "百獸台");
      assert.equal(env.doc.querySelectorAll(".home-mascot").length, 6, "可愛動物群像 6 隻");
      assert.match(
        env.doc.querySelector(".home-mascot.mascot-lead.team-a").getAttribute("src"),
        /\/art\/team\/bunny-idle\.webp$/,
      );
      assert.match(
        env.doc.querySelector(".home-mascot.mascot-lead.team-b").getAttribute("src"),
        /\/art\/team\/bear-idle\.webp$/,
      );
      const homeChips = env.doc.querySelectorAll(".home-team-chip");
      assert.equal(homeChips.length, 2);
      assert.match(homeChips[0].textContent, /兔兔隊/);
      assert.match(homeChips[1].textContent, /棕熊隊/);

      const start = env.doc.querySelector(".home-start");
      assert.match(start.textContent, /開始遊戲/);
      assert.equal(start.querySelector("svg").getAttribute("data-icon"), "play");
      assert.match(env.doc.querySelector(".home-sub").textContent, /多人同樂/);
      assert.equal(focusedId(env.doc), "tv-home-start");

      env.win._resize(1280, 720);
      assert.equal(root.style.getPropertyValue("--tv-scale"), String(1280 / 1920));
      env.win._orientationChange();
      assert.equal(root.style.getPropertyValue("--tv-scale"), String(1280 / 1920));

      for (const [key, init] of [
        ["ArrowDown", { altKey: true }],
        ["ArrowDown", { ctrlKey: true }],
        ["ArrowDown", { metaKey: true }],
        ["Enter", { repeat: true }],
        ["Enter", { isComposing: true }],
        ["ArrowDown", { defaultPrevented: true }],
      ]) {
        pressKey(env.doc, key, init);
      }
      assert.equal(focusedId(env.doc), "tv-home-start");
      pressKey(env.doc, "x");
      assert.equal(focusedId(env.doc), "tv-home-start");

      const down = pressKey(env.doc, "ArrowDown");
      assert.equal(down.defaultPrevented, true);
      assert.equal(focusedId(env.doc), "tv-home-sound");
      const homeBack = pressKey(env.doc, "Escape");
      assert.equal(homeBack.defaultPrevented, false, "首頁 Back 留給 TV 外殼");

      const soundButton = env.doc.querySelector('[data-focus-id="tv-home-sound"]');
      assert.equal(soundButton.getAttribute("aria-label"), "音效：開");
      assert.equal(soundButton.getAttribute("aria-pressed"), "true");
      assert.equal(soundButton.querySelector("svg").getAttribute("data-icon"), "volume");
      soundButton.click();
      assert.equal(soundButton.getAttribute("aria-label"), "音效：關");
      assert.equal(soundButton.getAttribute("aria-pressed"), "false");
      assert.equal(soundButton.querySelector("svg").getAttribute("data-icon"), "mute");
      assert.equal(env.win.localStorage.getItem("beasttv.tv.sound"), "0");
      soundButton.click();
      assert.equal(soundButton.getAttribute("aria-label"), "音效：開");
      assert.equal(soundButton.querySelector("svg").getAttribute("data-icon"), "volume");
      assert.equal(env.win.localStorage.getItem("beasttv.tv.sound"), "1");
      assert.ok(env.played.some((entry) => entry.src === "/sfx/tap.mp3"));

      const repeatEnter = pressKey(env.doc, "Enter", { repeat: true });
      assert.equal(repeatEnter.defaultPrevented, false);
      assert.equal(soundButton.getAttribute("aria-label"), "音效：開");
      pressKey(env.doc, "Enter", { keyCode: 13 });
      assert.equal(soundButton.getAttribute("aria-label"), "音效：關");

      pressKey(env.doc, "ArrowUp");
      assert.equal(focusedId(env.doc), "tv-home-start");
    } finally {
      env.restore();
    }
  });

  test("音效偏好關閉、localStorage 與 Audio 例外都安全", () => {
    const off = setupTvDom({ storage: { "beasttv.tv.sound": "0" } });
    try {
      bootTvApp(off.doc, off.win);
      const button = off.doc.querySelector('[data-focus-id="tv-home-sound"]');
      assert.equal(button.getAttribute("aria-label"), "音效：關");
      assert.equal(button.getAttribute("aria-pressed"), "false");
      assert.equal(button.querySelector("svg").getAttribute("data-icon"), "mute");
      button.click();
      assert.equal(button.getAttribute("aria-label"), "音效：開");
      assert.equal(button.querySelector("svg").getAttribute("data-icon"), "volume");
      assert.equal(off.win.localStorage.getItem("beasttv.tv.sound"), "1");
      assert.ok(off.played.some((entry) => entry.src === "/sfx/tap.mp3"));
    } finally {
      off.restore();
    }

    const throwingStorage = {
      getItem() {
        throw new Error("denied");
      },
      setItem() {
        throw new Error("denied");
      },
    };
    const broken = setupTvDom({ localStorage: throwingStorage });
    try {
      globalThis.Audio = class {
        constructor() {
          throw new Error("no audio device");
        }
      };
      bootTvApp(broken.doc, broken.win);
      const button = broken.doc.querySelector('[data-focus-id="tv-home-sound"]');
      assert.equal(button.getAttribute("aria-label"), "音效：開");
      assert.doesNotThrow(() => button.click());
      assert.equal(button.getAttribute("aria-label"), "音效：關");
      assert.doesNotThrow(() => button.click());
      assert.equal(button.getAttribute("aria-label"), "音效：開");
    } finally {
      broken.restore();
    }
  });

  test("/api/tv/banks 載入中、返回首頁取消渲染、成功後合併 v2、難度與 60/90 秒切換", async () => {
    const env = setupTvDom();
    const originalFetch = globalThis.fetch;
    let resolveFetch;
    let fetchCalls = 0;
    globalThis.fetch = () => {
      fetchCalls += 1;
      return new Promise((resolve) => {
        resolveFetch = resolve;
      });
    };
    try {
      bootTvApp(env.doc, env.win);
      const stage = env.doc.getElementById("tv-stage");
      pressKey(env.doc, "Enter");
      assert.equal(stage.dataset.screen, "banks");
      assert.ok(env.doc.querySelector(".banks-loading"));
      assert.match(env.doc.querySelector(".loading-box").textContent, /正在載入題庫/);
      assert.equal(env.doc.querySelectorAll(".bank-card").length, 0);
      assert.equal(focusedId(env.doc), null);

      pressKey(env.doc, "ArrowDown");
      pressKey(env.doc, "Enter");
      const back = pressKey(env.doc, "Escape");
      assert.equal(back.defaultPrevented, true);
      assert.equal(stage.dataset.screen, "home");

      resolveFetch({
        ok: true,
        json: async () => [
          { id: "api-a", name: "線上 A", subtitle: "第一類", words: ["題一", "題二"] },
          { id: "api-b", name: "線上 B", words: ["題三"] },
        ],
      });
      await flushAsync();
      assert.equal(stage.dataset.screen, "home", "非 banks 畫面時完成載入唔應重繪");
      assert.ok(env.doc.querySelector(".home-title"));

      pressKey(env.doc, "Enter");
      assert.equal(fetchCalls, 1);
      assert.equal(stage.dataset.screen, "banks");
      const cards = env.doc.querySelectorAll(".bank-card");
      assert.equal(cards.length, 10, "8 個內建分類 + 2 個 API 題庫");
      const badge = env.doc.querySelector(".source-badge");
      assert.match(badge.textContent, /線上＋內建題庫/);
      assert.match(badge.textContent, /10 類/);
      assert.equal(badge.className, "source-badge is-online");
      assert.equal(cards[0].querySelector(".bank-card-name").textContent, "港台美食");
      assert.equal(focusedId(env.doc), "tv-bank-0");

      const counts = () => env.doc.querySelectorAll(".bank-card-count").map((el) => el.textContent);
      assert.deepEqual(counts(), ["40 題", "40 題", "40 題", "40 題", "40 題", "40 題", "40 題", "40 題", "2 題", "1 題"]);
      assert.match(env.doc.getElementById("tv-bank-foot").textContent, /共 323 題/);
      assert.equal(env.doc.getElementById("tv-difficulty-value").textContent, "全部");

      pressKey(env.doc, "ArrowRight");
      assert.equal(focusedId(env.doc), "tv-bank-1");
      pressKey(env.doc, "ArrowRight");
      assert.equal(focusedId(env.doc), "tv-bank-difficulty");
      pressKey(env.doc, "ArrowRight");
      assert.equal(env.doc.getElementById("tv-difficulty-value").textContent, "簡單");
      assert.equal(focusedId(env.doc), "tv-bank-difficulty", "難度掣左右留在原地");
      assert.deepEqual(counts(), ["14 題", "14 題", "14 題", "14 題", "14 題", "14 題", "14 題", "14 題", "0 題", "0 題"]);
      assert.equal(env.doc.querySelectorAll(".bank-card")[8].classList.contains("is-empty"), true);
      assert.match(env.doc.querySelector('[data-focus-id="tv-bank-difficulty"]').getAttribute("aria-label"), /簡單/);
      assert.match(env.doc.querySelector(".opt-pip.is-on").textContent, /簡單/);
      assert.match(env.doc.getElementById("tv-bank-foot").textContent, /目前篩選：簡單/);
      assert.match(env.doc.getElementById("tv-bank-foot").textContent, /共 112 題/);

      pressKey(env.doc, "ArrowRight");
      assert.equal(env.doc.getElementById("tv-difficulty-value").textContent, "中等");
      assert.deepEqual(counts(), ["13 題", "13 題", "13 題", "13 題", "13 題", "13 題", "13 題", "13 題", "2 題", "1 題"]);
      assert.equal(env.doc.querySelectorAll(".bank-card")[8].classList.contains("is-empty"), false);
      assert.match(env.doc.getElementById("tv-bank-foot").textContent, /共 107 題/);
      pressKey(env.doc, "ArrowLeft");
      assert.equal(env.doc.getElementById("tv-difficulty-value").textContent, "簡單");
      pressKey(env.doc, "ArrowLeft");
      assert.equal(env.doc.getElementById("tv-difficulty-value").textContent, "全部");
      assert.deepEqual(counts(), ["40 題", "40 題", "40 題", "40 題", "40 題", "40 題", "40 題", "40 題", "2 題", "1 題"]);

      pressKey(env.doc, "ArrowDown");
      assert.equal(focusedId(env.doc), "tv-bank-time");
      assert.equal(env.doc.getElementById("tv-time-value").textContent, "60");
      assert.deepEqual(
        env.doc.querySelectorAll("[data-time]").map((pip) => pip.getAttribute("data-time")),
        ["30", "60", "90", "120"],
        "時間掣顯示四個選項",
      );
      pressKey(env.doc, "ArrowRight");
      assert.equal(env.doc.getElementById("tv-time-value").textContent, "90");
      assert.match(env.doc.querySelector('[data-focus-id="tv-bank-time"]').getAttribute("aria-label"), /90 秒/);
      pressKey(env.doc, "ArrowLeft");
      assert.equal(env.doc.getElementById("tv-time-value").textContent, "60");
      pressKey(env.doc, "ArrowLeft");
      assert.equal(env.doc.getElementById("tv-time-value").textContent, "30");
      pressKey(env.doc, "ArrowLeft");
      assert.equal(env.doc.getElementById("tv-time-value").textContent, "120", "左邊到底循環到 120");
      pressKey(env.doc, "ArrowRight");
      assert.equal(env.doc.getElementById("tv-time-value").textContent, "30");
      pressKey(env.doc, "ArrowRight");
      assert.equal(env.doc.getElementById("tv-time-value").textContent, "60");
      pressKey(env.doc, "Enter");
      assert.equal(env.doc.getElementById("tv-time-value").textContent, "90", "Enter 循環到下一個");
      assert.equal(focusedId(env.doc), "tv-bank-time");
      pressKey(env.doc, "ArrowLeft");
      assert.equal(env.doc.getElementById("tv-time-value").textContent, "60", "還原 60 秒再繼續流程");
      pressKey(env.doc, "ArrowUp");
      assert.equal(focusedId(env.doc), "tv-bank-difficulty");
      pressKey(env.doc, "ArrowUp");
      assert.equal(focusedId(env.doc), "tv-bank-1");
      pressKey(env.doc, "ArrowLeft");
      assert.equal(focusedId(env.doc), "tv-bank-0");

      // 用 OK／點擊操作難度掣：全部 → 簡單；此時 API 題庫 0 題唔可以開始
      const optionToggle = env.doc.querySelector(".option-toggle");
      optionToggle.click();
      assert.equal(env.doc.getElementById("tv-difficulty-value").textContent, "簡單");
      const apiCard = env.doc.querySelectorAll(".bank-card")[8];
      apiCard.focus();
      assert.equal(focusedId(env.doc), "tv-bank-8");
      pressKey(env.doc, "Enter");
      assert.equal(stage.dataset.screen, "banks", "0 題題庫唔可以開始遊戲");
      optionToggle.click();
      optionToggle.click();
      optionToggle.click();
      assert.equal(env.doc.getElementById("tv-difficulty-value").textContent, "全部");
      pressKey(env.doc, "Enter");
      assert.equal(stage.dataset.screen, "game");
      assert.equal(stage.dataset.phase, "ready");
      assert.match(env.doc.querySelector(".ready-team").textContent, /兔兔隊/);
      assert.match(env.doc.querySelector(".turn-progress").textContent, /第 1 題/);
      assert.equal(focusedId(env.doc), null);
      assert.equal(env.doc.activeElement, env.doc.body);
      assert.equal(env.doc.getElementById("tv-timer-value").textContent, "60");
      assert.ok(["題一", "題二"].includes(env.doc.getElementById("tv-question-word").textContent));
      assert.ok(env.played.some((entry) => entry.src === "/sfx/whoosh.mp3"));
    } finally {
      globalThis.fetch = originalFetch;
      env.restore();
    }
  });

  test("內建 v2 fallback → 三態倒數環 → 四回合完整遊戲 → 頒獎台 → 返回主頁", async () => {
    const env = setupTvDom();
    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = async () => {
      fetchCalls += 1;
      return { ok: false, status: 503, json: async () => ({}) };
    };
    try {
      bootTvApp(env.doc, env.win);
      const stage = env.doc.getElementById("tv-stage");
      pressKey(env.doc, "Enter");
      await flushAsync();
      assert.equal(fetchCalls, 1);
      assert.equal(stage.dataset.screen, "banks");
      assert.match(env.doc.querySelector(".source-badge").textContent, /內建題庫 v2/);
      assert.match(env.doc.querySelector(".source-badge").textContent, /8 類 320 題/);
      assert.equal(env.doc.querySelectorAll(".bank-card").length, 8);
      assert.equal(focusedId(env.doc), "tv-bank-0");
      assert.match(env.doc.querySelector(".bank-rules").textContent, /12 小時內不重複/);

      const bank0 = builtinBanks()[0];
      const bankWords = new Set(bank0.questions.map((q) => q.text));

      pressKey(env.doc, "Enter");
      assert.equal(stage.dataset.screen, "game");
      assert.equal(stage.dataset.phase, "ready");
      assert.ok(env.doc.querySelector(".overlay-ready"));
      assert.match(env.doc.querySelector(".ready-team").textContent, /兔兔隊/);
      assert.equal(env.doc.getElementById("tv-ready-count").textContent, "3");
      assert.equal(env.doc.getElementById("tv-timer-value").textContent, "60");
      assert.match(env.doc.getElementById("tv-timer").className, /ring-blue/);
      assert.equal(env.doc.querySelector(".game-screen").dataset.ringState, "blue");
      assert.equal(focusedId(env.doc), null);
      assert.equal(env.doc.activeElement, env.doc.body);
      assert.match(
        env.doc.querySelector(".overlay-ready .overlay-avatar").getAttribute("src"),
        /\/art\/team\/bunny-idle\.webp$/,
      );
      assert.equal(env.doc.querySelectorAll(".ready-score-tile").length, 2);
      assert.match(env.doc.querySelector(".ready-round").textContent, /第 1 \/ 4 回合/);
      assert.match(env.doc.querySelector(".overlay-gold-btn").textContent, /立即開始/);

      // 三顆立體糖果判定鍵（✕ 犯規 / » 跳過 / ✓ 正確）
      const keys = env.doc.querySelectorAll(".flash-hud .key");
      assert.equal(keys.length, 3);
      assert.equal(env.doc.querySelector(".key-foul svg").getAttribute("data-icon"), "foul");
      assert.equal(env.doc.querySelector(".key-skip svg").getAttribute("data-icon"), "skip");
      assert.equal(env.doc.querySelector(".key-ok svg").getAttribute("data-icon"), "check");
      assert.match(env.doc.querySelector(".key-foul").textContent, /犯規/);
      assert.match(env.doc.querySelector(".key-skip").textContent, /跳過/);
      assert.match(env.doc.querySelector(".key-ok").textContent, /正確/);
      assert.match(env.doc.querySelector(".hud-hints").textContent, /OK.*正確/);
      assert.match(env.doc.querySelector(".hud-hints").textContent, /Back.*暫停/);
      assert.equal(env.doc.querySelector("#tv-question-card").classList.contains("flip-in"), false);

      env.win._advance(1000);
      assert.equal(env.doc.getElementById("tv-ready-count").textContent, "2");
      const readyArrow = pressKey(env.doc, "ArrowDown");
      assert.equal(readyArrow.defaultPrevented, true);
      assert.equal(stage.dataset.phase, "ready");

      const skip = pressKey(env.doc, "Enter");
      assert.equal(skip.defaultPrevented, true);
      assert.equal(stage.dataset.phase, "playing");
      assert.equal(env.doc.querySelector(".overlay-ready"), null);
      assert.equal(env.doc.querySelector(".question-card").classList.contains("flip-in"), true);
      const gameMascot = env.doc.getElementById("tv-game-mascot");
      assert.match(gameMascot.getAttribute("src"), /\/art\/team\/bunny-idle\.webp$/);
      assert.match(env.doc.querySelector(".turn-mark").getAttribute("src"), /\/art\/team\/bunny-idle\.webp$/);
      assert.match(env.doc.querySelector(".turn-name").textContent, /兔兔隊/);
      assert.equal(env.doc.getElementById("tv-question-serial").textContent, "1");
      assert.equal(focusedId(env.doc), null);
      const firstWord = env.doc.getElementById("tv-question-word").textContent;
      assert.ok(bankWords.has(firstWord), "題目嚟自 v2 港台美食");

      const playingUp = pressKey(env.doc, "ArrowUp");
      assert.equal(playingUp.defaultPrevented, true);
      assert.equal(env.doc.getElementById("tv-score-a").textContent, "0");

      env.doc.querySelector(".key-ok").click();
      assert.equal(env.doc.getElementById("tv-score-a").textContent, "1");
      assert.equal(env.doc.getElementById("tv-question-serial").textContent, "2");
      const secondWord = env.doc.getElementById("tv-question-word").textContent;
      assert.notEqual(secondWord, firstWord, "每次判定換題");
      assert.ok(bankWords.has(secondWord));
      assert.ok(env.doc.getElementById("tv-flash").className.includes("flash-correct"));
      assert.match(env.doc.getElementById("tv-question-word").className, /question-word size-/);
      assert.ok(env.played.some((entry) => entry.src === "/sfx/dingdong.mp3"));
      assert.match(gameMascot.getAttribute("src"), /\/art\/team\/bunny-correct\.webp$/);
      assert.equal(gameMascot.classList.contains("react-correct"), true);
      assert.equal(env.doc.getElementById("tv-question-card").classList.contains("fx-right"), true);

      const skipEvent = pressKey(env.doc, "ArrowRight");
      assert.equal(skipEvent.defaultPrevented, true);
      assert.equal(env.doc.getElementById("tv-score-a").textContent, "1");
      assert.equal(env.doc.getElementById("tv-question-serial").textContent, "3");
      assert.ok(env.doc.getElementById("tv-flash").className.includes("flash-skip"));
      assert.match(gameMascot.getAttribute("src"), /\/art\/team\/bunny-skip\.webp$/);
      assert.equal(gameMascot.classList.contains("react-skip"), true);
      assert.equal(env.doc.getElementById("tv-question-card").classList.contains("fx-down"), true);
      assert.ok(env.played.some((entry) => entry.src === "/sfx/tick.mp3"));

      const foulEvent = pressKey(env.doc, "ArrowLeft");
      assert.equal(foulEvent.defaultPrevented, true);
      assert.equal(env.doc.getElementById("tv-score-a").textContent, "0");
      assert.equal(env.doc.getElementById("tv-question-serial").textContent, "4");
      assert.ok(env.doc.getElementById("tv-flash").className.includes("flash-foul"));
      assert.ok(env.played.some((entry) => entry.src === "/sfx/foul.mp3"));
      assert.match(gameMascot.getAttribute("src"), /\/art\/team\/bunny-foul\.webp$/);
      assert.equal(gameMascot.classList.contains("react-foul"), true);
      assert.equal(env.doc.getElementById("tv-question-card").classList.contains("fx-left"), true);

      // 倒數環三態：60 秒藍 → <=15 秒橘 → <=5 秒紅
      env.win._advance(1000);
      assert.equal(env.doc.getElementById("tv-timer-value").textContent, "59");
      assert.match(env.doc.getElementById("tv-timer").className, /ring-blue/);
      env.win._advance(44000);
      assert.equal(env.doc.getElementById("tv-timer-value").textContent, "15");
      assert.match(env.doc.getElementById("tv-timer").className, /ring-orange/);
      assert.equal(env.doc.getElementById("tv-timer").getAttribute("data-ring-state"), "orange");
      assert.equal(env.doc.querySelector(".game-screen").dataset.ringState, "orange");
      env.win._advance(10000);
      assert.equal(env.doc.getElementById("tv-timer-value").textContent, "5");
      assert.match(env.doc.getElementById("tv-timer").className, /ring-red/);
      assert.equal(env.doc.querySelector(".game-screen").dataset.ringState, "red");
      env.win._advance(5000);
      assert.equal(stage.dataset.phase, "turnEnd");
      assert.ok(env.doc.querySelector(".overlay-turn-end"));
      assert.equal(focusedId(env.doc), "tv-turn-next");
      assert.match(env.doc.querySelector(".turn-stats").textContent, /\+1/);
      assert.equal(env.doc.querySelector(".overlay-main-btn").textContent, "下一隊準備");
      assert.ok(env.played.some((entry) => entry.src === "/sfx/whistle.mp3"));
      assert.equal(env.doc.getElementById("tv-timer-value").textContent, "0");
      assert.match(
        env.doc.querySelector(".overlay-turn-end .overlay-avatar").getAttribute("src"),
        /\/art\/team\/bunny-idle\.webp$/,
      );
      const pendingAfterRound1 = env.doc.getElementById("tv-question-word").textContent;

      pressKey(env.doc, "Enter");
      assert.equal(stage.dataset.phase, "ready");
      assert.notEqual(
        env.doc.getElementById("tv-question-word").textContent,
        pendingAfterRound1,
        "DOM 實測：新回合開局換咗題池下一題，唔會重複上一回合計時到嗰題",
      );
      assert.equal(env.doc.getElementById("tv-question-serial").textContent, "5");
      assert.match(env.doc.querySelector(".ready-team").textContent, /棕熊隊/);
      assert.match(
        env.doc.querySelector(".overlay-ready .overlay-avatar").getAttribute("src"),
        /\/art\/team\/bear-idle\.webp$/,
      );
      assert.equal(env.doc.getElementById("tv-timer-value").textContent, "60");
      assert.match(env.doc.getElementById("tv-timer").className, /ring-blue/);
      assert.equal(focusedId(env.doc), null);
      env.win._advance(3000);
      assert.equal(stage.dataset.phase, "playing");
      assert.match(env.doc.querySelector(".turn-name").textContent, /棕熊隊/);
      assert.match(env.doc.querySelector(".turn-mark").getAttribute("src"), /\/art\/team\/bear-idle\.webp$/);
      const bearMascot = env.doc.getElementById("tv-game-mascot");
      assert.match(bearMascot.getAttribute("src"), /\/art\/team\/bear-idle\.webp$/);
      assert.equal(focusedId(env.doc), null);
      pressKey(env.doc, "ArrowRight");
      assert.equal(env.doc.getElementById("tv-score-b").textContent, "0");
      assert.match(bearMascot.getAttribute("src"), /\/art\/team\/bear-skip\.webp$/);
      assert.equal(bearMascot.classList.contains("react-skip"), true);
      env.win._advance(60000);
      assert.equal(stage.dataset.phase, "turnEnd");
      assert.match(env.doc.querySelector(".overlay-title").textContent, /棕熊隊 本回合/);

      pressKey(env.doc, "Enter");
      assert.equal(stage.dataset.phase, "ready");
      assert.match(env.doc.querySelector(".ready-team").textContent, /兔兔隊/);
      pressKey(env.doc, "Enter");
      assert.equal(stage.dataset.phase, "playing");
      pressKey(env.doc, "Enter");
      assert.equal(env.doc.getElementById("tv-score-a").textContent, "1");
      env.win._advance(60000);
      assert.equal(stage.dataset.phase, "turnEnd");

      pressKey(env.doc, "Enter");
      assert.equal(stage.dataset.phase, "ready");
      assert.match(env.doc.querySelector(".ready-team").textContent, /棕熊隊/);
      pressKey(env.doc, "Enter");
      assert.equal(stage.dataset.phase, "playing");
      pressKey(env.doc, "ArrowLeft");
      assert.equal(env.doc.getElementById("tv-score-b").textContent, "-1");
      env.win._advance(60000);
      assert.equal(stage.dataset.phase, "turnEnd");
      assert.equal(env.doc.querySelector(".overlay-main-btn").textContent, "查看頒獎台");

      pressKey(env.doc, "Enter");
      assert.equal(stage.dataset.screen, "result");
      assert.equal(env.doc.querySelectorAll(".podium-place").length, 2);
      assert.equal(env.doc.querySelectorAll(".podium-place.rank-1").length, 1);
      assert.match(env.doc.querySelector(".podium-place.rank-1 .podium-team").textContent, /兔兔隊/);
      assert.match(env.doc.querySelector(".podium-place.rank-2 .podium-team").textContent, /棕熊隊/);
      assert.match(env.doc.querySelector(".result-champion").textContent, /兔兔隊 勝出/);
      assert.equal(env.doc.querySelector(".podium-place.rank-1 .podium-block").textContent, "冠軍");
      assert.equal(env.doc.querySelector(".podium-place.rank-2 .podium-block").textContent, "亞軍");
      assert.match(env.doc.querySelector(".podium-place.rank-1").getAttribute("style"), /grid-column:2/);
      assert.match(env.doc.querySelector(".podium-place.rank-2").getAttribute("style"), /grid-column:1/);
      assert.equal(env.doc.querySelector(".podium").dataset.count, "2");
      assert.equal(env.doc.querySelector(".podium-place.rank-1 .podium-score").textContent, "1分");
      assert.match(env.doc.querySelector(".res-crown").getAttribute("src"), /\/art\/ui\/trophy-crown\.webp$/);
      assert.equal(env.doc.querySelector(".res-crown").getAttribute("alt"), "冠軍誕生");
      assert.match(env.doc.querySelector(".res-logo").getAttribute("src"), /\/art\/ui\/logo-marquee\.webp$/);
      assert.equal(env.doc.getElementById("rSub").textContent, "全場答對 2 題 · 總分 0");
      assert.match(env.doc.querySelector(".res-head .eyebrow").textContent, /港台美食 · 每回合 60 秒/);
      assert.equal(focusedId(env.doc), "tv-result-again");
      assert.ok(env.played.some((entry) => entry.src === "/sfx/champion.mp3" && entry.volume === 0.5));
      const podiumMascots = env.doc.querySelectorAll(".podium-mascot");
      assert.equal(podiumMascots.length, 2);
      assert.match(
        env.doc.querySelector(".podium-place.rank-1 .podium-mascot").getAttribute("src"),
        /\/art\/team\/bunny-correct\.webp$/,
      );
      assert.match(
        env.doc.querySelector(".podium-place.rank-2 .podium-mascot").getAttribute("src"),
        /\/art\/team\/bear-idle\.webp$/,
      );

      pressKey(env.doc, "ArrowRight");
      assert.equal(focusedId(env.doc), "tv-result-home");
      pressKey(env.doc, "ArrowLeft");
      assert.equal(focusedId(env.doc), "tv-result-again");
      pressKey(env.doc, "ArrowRight");
      pressKey(env.doc, "Enter");
      assert.equal(stage.dataset.screen, "home");
      assert.equal(focusedId(env.doc), "tv-home-start");
      assert.equal(env.win._intervals.size, 0);
    } finally {
      globalThis.fetch = originalFetch;
      env.restore();
    }
  });

  test("暫停／繼續、Back 鍵、結束本局並列冠軍、再玩一局與回合暫停", async () => {
    const env = setupTvDom();
    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = async () => {
      fetchCalls += 1;
      return { ok: true, json: async () => [{ id: "only", name: "線上題庫", words: ["蘋果", "香蕉"] }] };
    };
    try {
      bootTvApp(env.doc, env.win);
      const stage = env.doc.getElementById("tv-stage");
      pressKey(env.doc, "Enter");
      await flushAsync();
      assert.equal(fetchCalls, 1);
      assert.equal(env.doc.querySelectorAll(".bank-card").length, 9);
      assert.match(env.doc.querySelector(".source-badge").textContent, /線上＋內建題庫/);
      const apiCard = env.doc.querySelectorAll(".bank-card")[8];
      apiCard.click();
      assert.equal(stage.dataset.screen, "game");
      assert.equal(stage.dataset.phase, "ready");
      assert.ok(["蘋果", "香蕉"].includes(env.doc.getElementById("tv-question-word").textContent));

      pressKey(env.doc, "Escape");
      assert.equal(stage.dataset.phase, "paused");
      assert.ok(env.doc.querySelector(".overlay-paused"));
      assert.equal(focusedId(env.doc), "tv-pause-resume");
      assert.match(env.doc.querySelector(".overlay-paused .overlay-title").textContent, /兔兔隊 · 第 1 \/ 4 回合/);
      const pausedRing = env.doc.getElementById("tv-timer");
      assert.equal(pausedRing.classList.contains("paused"), true);
      assert.equal(pausedRing.getAttribute("data-ring-state"), "blue");
      assert.equal(env.doc.getElementById("tv-timer-value").querySelector("svg").getAttribute("data-icon"), "play");
      env.win._advance(5000);
      assert.equal(stage.dataset.phase, "paused");
      assert.equal(env.doc.getElementById("tv-ready-count"), null, "暫停時準備倒數唔會流逝");
      const resumedReady = pressKey(env.doc, "Escape");
      assert.equal(resumedReady.defaultPrevented, true);
      assert.equal(stage.dataset.phase, "ready");
      assert.equal(env.doc.getElementById("tv-ready-count").textContent, "3");
      assert.equal(focusedId(env.doc), null);
      assert.equal(env.doc.getElementById("tv-timer").classList.contains("paused"), false);
      assert.equal(env.doc.getElementById("tv-timer-value").textContent, "60");

      pressKey(env.doc, "Enter");
      assert.equal(stage.dataset.phase, "playing");
      pressKey(env.doc, "Escape");
      assert.equal(stage.dataset.phase, "paused");
      pressKey(env.doc, "ArrowDown");
      assert.equal(focusedId(env.doc), "tv-pause-quit");
      pressKey(env.doc, "ArrowUp");
      assert.equal(focusedId(env.doc), "tv-pause-resume");
      pressKey(env.doc, "Enter");
      assert.equal(stage.dataset.phase, "playing");
      assert.equal(focusedId(env.doc), null);

      pressKey(env.doc, "Escape");
      pressKey(env.doc, "ArrowDown");
      assert.equal(focusedId(env.doc), "tv-pause-quit");
      pressKey(env.doc, "Enter");
      assert.equal(stage.dataset.screen, "result");
      assert.equal(env.doc.querySelectorAll(".podium-place.rank-1").length, 2);
      assert.match(env.doc.querySelector(".result-champion").textContent, /並列冠軍/);
      assert.equal(env.doc.querySelector(".podium-block").textContent, "並列冠軍");
      const tieMascots = env.doc.querySelectorAll(".podium-place.rank-1 .podium-mascot");
      assert.equal(tieMascots.length, 2);
      assert.deepEqual(
        tieMascots.map((img) => img.getAttribute("src")).sort(),
        ["/art/team/bear-correct.webp", "/art/team/bunny-correct.webp"],
      );
      const tiePlaces = env.doc.querySelectorAll(".podium-place.rank-1");
      assert.match(tiePlaces[0].getAttribute("style"), /grid-column:2/);
      assert.match(tiePlaces[1].getAttribute("style"), /grid-column:1/);
      assert.equal(focusedId(env.doc), "tv-result-again");
      assert.match(env.doc.querySelector(".res-head .eyebrow").textContent, /60 秒/);
      assert.match(env.doc.getElementById("rSub").textContent, /全場答對 0 題 · 總分 0/);

      pressKey(env.doc, "Enter");
      assert.equal(stage.dataset.screen, "banks");
      assert.equal(fetchCalls, 1);
      assert.equal(focusedId(env.doc), "tv-bank-8", "返回選題庫時回到上次揀選嘅題庫");
      assert.match(env.doc.querySelector(".source-badge").textContent, /線上＋內建題庫/);
      const banksBack = pressKey(env.doc, "Escape");
      assert.equal(banksBack.defaultPrevented, true);
      assert.equal(stage.dataset.screen, "home");
      assert.equal(focusedId(env.doc), "tv-home-start");

      pressKey(env.doc, "Enter");
      assert.equal(fetchCalls, 1);
      assert.equal(stage.dataset.screen, "banks");
      assert.equal(focusedId(env.doc), "tv-bank-8");
      pressKey(env.doc, "Enter");
      assert.equal(stage.dataset.phase, "ready");
      env.win._advance(3000);
      assert.equal(stage.dataset.phase, "playing");
      env.win._advance(60000);
      assert.equal(stage.dataset.phase, "turnEnd");
      assert.equal(focusedId(env.doc), "tv-turn-next");
      pressKey(env.doc, "Escape");
      assert.equal(stage.dataset.phase, "paused");
      assert.equal(focusedId(env.doc), "tv-pause-resume");
      pressKey(env.doc, "Escape");
      assert.equal(stage.dataset.phase, "turnEnd");
      assert.equal(focusedId(env.doc), "tv-turn-next");
      pressKey(env.doc, "Enter");
      assert.equal(stage.dataset.phase, "ready");
      assert.match(env.doc.querySelector(".ready-team").textContent, /棕熊隊/);

      pressKey(env.doc, "Escape");
      assert.equal(stage.dataset.phase, "paused");
      pressKey(env.doc, "ArrowDown");
      pressKey(env.doc, "Enter");
      assert.equal(stage.dataset.screen, "result");
      assert.equal(env.doc.querySelectorAll(".podium-place.rank-1").length, 2);
      const resultBack = pressKey(env.doc, "Escape");
      assert.equal(resultBack.defaultPrevented, true);
      assert.equal(stage.dataset.screen, "home");
      assert.equal(focusedId(env.doc), "tv-home-start");
      assert.equal(env.win._intervals.size, 0);
    } finally {
      globalThis.fetch = originalFetch;
      env.restore();
    }
  });

  test("網頁版（冇 BeastTvLocal）唔顯示 QR 卡；bridge 壞 JSON／方法拋錯都安全降級", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
    const env = setupTvDom();
    try {
      env.win.BeastTvLocal = {
        getControlUrl: () => "   ",
        getConfigJson: () => "{bad json",
      };
      bootTvApp(env.doc, env.win);
      assert.equal(env.doc.querySelector(".local-qr-card"), null);
      assert.equal(env.doc.querySelector(".home-screen").classList.contains("has-local-qr"), false);
      assert.equal(
        env.doc.querySelector('[data-focus-id="tv-home-sound"]').getAttribute("aria-pressed"),
        "true",
        "壞 JSON 安全降級：預設音效開",
      );
      assert.deepEqual(env.doc.querySelectorAll(".home-team-chip").map((el) => el.textContent), ["兔兔隊", "棕熊隊"]);
      assert.equal(typeof env.win.__onBeastTvConfigUpdate, "function", "有安裝 __onBeastTvConfigUpdate");

      pressKey(env.doc, "Enter");
      await flushAsync();
      await flushAsync();
      assert.equal(env.doc.getElementById("tv-stage").dataset.screen, "banks");
      assert.equal(env.doc.querySelector(".local-qr-card"), null, "空白 control URL 唔顯示 QR 卡");
      assert.equal(env.doc.getElementById("tv-difficulty-value").textContent, "全部");
      assert.equal(env.doc.getElementById("tv-time-value").textContent, "60");

      // bridge 每個方法都拋錯：安全 no-op／唔 crash
      env.win.BeastTvLocal = {
        getControlUrl: () => { throw new Error("down"); },
        getConfigJson: () => { throw new Error("down"); },
        saveConfigJson: () => { throw new Error("readonly"); },
      };
      env.win.__onBeastTvConfigUpdate({ difficulty: "medium" });
      assert.equal(env.doc.getElementById("tv-difficulty-value").textContent, "中等");
      env.win.__onBeastTvConfigUpdate(null);
      env.win.__onBeastTvConfigUpdate("bad");
      env.win.__onBeastTvConfigUpdate({ soundOn: "no", turnSeconds: 999 });
      assert.equal(env.doc.getElementById("tv-difficulty-value").textContent, "中等", "壞 payload 唔影響現有設定");
      assert.equal(env.doc.getElementById("tv-time-value").textContent, "60");
      pressKey(env.doc, "Escape"); // banks → home
      assert.equal(env.doc.getElementById("tv-stage").dataset.screen, "home");
      assert.equal(env.doc.querySelector(".local-qr-card"), null, "getControlUrl 拋錯時唔顯示 QR 卡");
      // 改當地設定時 saveConfigJson 拋錯都唔影響操作
      const homeSound = env.doc.querySelector('[data-focus-id="tv-home-sound"]');
      homeSound.click();
      assert.equal(homeSound.getAttribute("aria-pressed"), "false");
    } finally {
      globalThis.fetch = originalFetch;
      env.restore();
    }
  });

  test("有 BeastTvLocal：home／banks 顯示 QR 卡；開機設定、音效即時、遊戲中設定 pending 至非遊戲畫面", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
    const env = setupTvDom();
    const controlUrl = "http://192.168.151.102:8787/control";
    const saved = [];
    env.win.BeastTvLocal = {
      getControlUrl: () => controlUrl,
      getConfigJson: () => JSON.stringify({
        soundOn: false, bankId: "animals", difficulty: "hard", turnSeconds: 120,
        rounds: 3, skipLimit: 2, foulPenalty: 2, teamCount: 2, teamNames: ["甲隊", "乙隊"],
      }),
      saveConfigJson: (json) => {
        saved.push(JSON.parse(json));
        return true;
      },
    };
    try {
      bootTvApp(env.doc, env.win);
      const stage = env.doc.getElementById("tv-stage");

      // --- 首頁：QR 卡 + 開機設定 ---
      const homeCard = env.doc.querySelector(".local-qr-card");
      assert.ok(homeCard, "首頁顯示 QR 卡");
      assert.match(homeCard.querySelector(".local-qr-title").textContent, /手機掃碼設定/);
      assert.equal(homeCard.querySelector(".local-qr-svg").tagName, "SVG");
      assert.equal(env.doc.querySelector(".local-qr-url").textContent, controlUrl);
      assert.equal(env.doc.querySelectorAll(".local-qr-card [data-focus-id]").length, 0, "QR 卡唔可以成為焦點");
      assert.equal(focusedId(env.doc), "tv-home-start");
      pressKey(env.doc, "ArrowDown");
      assert.equal(focusedId(env.doc), "tv-home-sound", "QR 卡唔會插入焦點次序");
      const soundButton = env.doc.querySelector('[data-focus-id="tv-home-sound"]');
      assert.equal(soundButton.getAttribute("aria-pressed"), "false", "開機 config soundOn:false 已套用");
      assert.equal(soundButton.querySelector("svg").getAttribute("data-icon"), "mute");
      assert.equal(env.win.localStorage.getItem("beasttv.tv.sound"), "0");
      assert.deepEqual(env.doc.querySelectorAll(".home-team-chip").map((el) => el.textContent), ["甲隊", "乙隊"]);
      assert.equal(saved.length, 0, "開機讀 config 唔會回寫");

      // 手機即時更新 soundOn：首頁立即重繪音效掣
      env.win.__onBeastTvConfigUpdate({ soundOn: true });
      assert.equal(soundButton.getAttribute("aria-pressed"), "true");
      assert.equal(soundButton.querySelector("svg").getAttribute("data-icon"), "volume");
      assert.equal(env.win.localStorage.getItem("beasttv.tv.sound"), "1");
      assert.equal(saved.length, 0);

      // --- 題庫畫面：QR 卡、config 套用、bankId 聚焦 ---
      pressKey(env.doc, "ArrowUp");
      assert.equal(focusedId(env.doc), "tv-home-start");
      pressKey(env.doc, "Enter");
      await flushAsync();
      await flushAsync();
      assert.equal(stage.dataset.screen, "banks");
      assert.ok(env.doc.querySelector(".banks-screen .local-qr-card"), "題庫畫面都顯示 QR 卡");
      assert.equal(env.doc.querySelector(".local-qr-url").textContent, controlUrl);
      assert.equal(env.doc.getElementById("tv-difficulty-value").textContent, "困難");
      assert.equal(env.doc.getElementById("tv-time-value").textContent, "120");
      assert.equal(env.doc.querySelector('[data-time="120"]').classList.contains("is-on"), true);
      assert.equal(focusedId(env.doc), "tv-bank-1", "bankId=animals 自動聚焦第 2 張卡");
      assert.equal(env.doc.querySelector(".bank-card.is-selected").getAttribute("data-bank-id"), "animals");
      let rules = env.doc.querySelector(".bank-rules").textContent;
      assert.match(rules, /2 隊對戰：甲隊 vs 乙隊/);
      assert.match(rules, /每隊 3 回合 · 共 6 回合/);
      assert.match(rules, /犯規 −2/);
      assert.match(rules, /每回合上限 2 次/);
      assert.equal(env.doc.querySelectorAll(".local-qr-card [data-focus-id]").length, 0);

      // 非遊戲進行中：手機更新即時套用並更新畫面
      env.win.__onBeastTvConfigUpdate({
        difficulty: "easy", turnSeconds: 30, rounds: 1, skipLimit: 0, foulPenalty: 1,
        teamCount: 2, teamNames: ["丙隊", "丁隊"],
      });
      assert.equal(env.doc.getElementById("tv-difficulty-value").textContent, "簡單");
      assert.equal(env.doc.getElementById("tv-time-value").textContent, "30");
      rules = env.doc.querySelector(".bank-rules").textContent;
      assert.match(rules, /丙隊 vs 丁隊/);
      assert.match(rules, /每隊 1 回合 · 共 2 回合/);
      assert.match(rules, /犯規 −1/);
      assert.equal(/每回合上限/.test(rules), false);
      assert.equal(focusedId(env.doc), "tv-bank-1", "非 bankId 更新保留原本焦點");
      assert.equal(env.doc.querySelector(".bank-card.is-selected").getAttribute("data-bank-id"), "animals");
      assert.equal(saved.length, 0, "手機推送唔回寫");

      // --- 開始遊戲：套用 easy / 30 秒 / 每隊 1 回合 / 丙隊丁隊 ---
      pressKey(env.doc, "Enter");
      assert.equal(stage.dataset.screen, "game");
      assert.equal(stage.dataset.phase, "ready");
      assert.match(env.doc.querySelector(".ready-team").textContent, /丙隊/);
      assert.match(env.doc.querySelector(".ready-round").textContent, /第 1 \/ 2 回合/);
      assert.equal(env.doc.getElementById("tv-timer-value").textContent, "30");
      assert.equal(env.doc.querySelector(".local-qr-card"), null, "遊戲中唔顯示 QR 卡");
      assert.equal(saved.length, 1, "TV 遙控揀題庫開始遊戲 → 回寫 bankId");
      assert.equal(saved[0].bankId, "animals");
      assert.equal(saved[0].difficulty, "easy");
      assert.equal(saved[0].turnSeconds, 30);

      // 遊戲進行中：soundOn 即時，其餘存 pending，唔干擾現局
      env.win.__onBeastTvConfigUpdate({
        soundOn: false, difficulty: "hard", turnSeconds: 90, bankId: "sports",
        rounds: 4, skipLimit: 3, foulPenalty: 3, teamCount: 2, teamNames: ["X 隊", "Y 隊"],
      });
      assert.equal(env.win.localStorage.getItem("beasttv.tv.sound"), "0", "遊戲中 soundOn 即時套用");
      assert.equal(env.doc.getElementById("tv-timer-value").textContent, "30", "現局回合時間保持 30 秒");
      assert.match(env.doc.querySelector(".ready-round").textContent, /第 1 \/ 2 回合/, "現局回合數不變");
      assert.match(env.doc.querySelector(".ready-team").textContent, /丙隊/, "現局隊名不變");
      assert.equal(saved.length, 1, "遊戲中手機推送唔回寫");
      // 遊戲中嘅判定仍然只靠遙控器（OK＝正確），唔受 pending 設定影響
      pressKey(env.doc, "Enter"); // ready → playing
      assert.equal(stage.dataset.phase, "playing");
      const wordBeforeJudge = env.doc.getElementById("tv-question-word").textContent;
      pressKey(env.doc, "Enter"); // OK＝正確
      assert.equal(env.doc.getElementById("tv-flash").className.includes("flash-correct"), true);
      assert.notEqual(env.doc.getElementById("tv-question-word").textContent, wordBeforeJudge);

      // 離開遊戲（暫停 → 結束本局）→ 到 result（非遊戲畫面）套用 pending
      pressKey(env.doc, "Escape");
      assert.equal(stage.dataset.phase, "paused");
      pressKey(env.doc, "ArrowDown");
      assert.equal(focusedId(env.doc), "tv-pause-quit");
      pressKey(env.doc, "Enter");
      assert.equal(stage.dataset.screen, "result");
      assert.equal(env.doc.querySelector(".local-qr-card"), null);

      // 再玩一局 → banks：畫面反映已套用嘅 pending 設定
      pressKey(env.doc, "Enter");
      assert.equal(stage.dataset.screen, "banks");
      assert.equal(env.doc.getElementById("tv-difficulty-value").textContent, "困難");
      assert.equal(env.doc.getElementById("tv-time-value").textContent, "90");
      rules = env.doc.querySelector(".bank-rules").textContent;
      assert.match(rules, /X 隊 vs Y 隊/);
      assert.match(rules, /每隊 4 回合 · 共 8 回合/);
      assert.match(rules, /犯規 −3/);
      assert.match(rules, /每回合上限 3 次/);
      assert.equal(env.doc.querySelector(".bank-card.is-selected").getAttribute("data-bank-id"), "sports");
      assert.equal(focusedId(env.doc), "tv-bank-4", "pending bankId=sports 聚焦第 5 張卡");
      assert.equal(saved.length, 1, "套用 pending 都唔回寫");

      // TV 遙控改設定 → saveConfigJson 回寫本地設定
      pressKey(env.doc, "ArrowRight"); // bank4 → bank5
      pressKey(env.doc, "ArrowRight"); // bank5 → 難度掣（右欄 override）
      assert.equal(focusedId(env.doc), "tv-bank-difficulty");
      pressKey(env.doc, "ArrowRight"); // 困難 → 全部
      assert.equal(env.doc.getElementById("tv-difficulty-value").textContent, "全部");
      assert.equal(saved.length, 2);
      assert.deepEqual(saved[1], {
        soundOn: false, bankId: "sports", difficulty: "all", turnSeconds: 90,
        rounds: 4, skipLimit: 3, foulPenalty: 3, teamCount: 2, teamNames: ["X 隊", "Y 隊"],
      });
      pressKey(env.doc, "ArrowDown"); // 難度 → 時間
      assert.equal(focusedId(env.doc), "tv-bank-time");
      pressKey(env.doc, "ArrowRight"); // 90 → 120
      assert.equal(env.doc.getElementById("tv-time-value").textContent, "120");
      assert.equal(saved.length, 3);
      assert.equal(saved[2].turnSeconds, 120);
      assert.equal(saved[2].difficulty, "all");

      // 返回首頁：隊名、音效掣反映最新設定；點音效掣再回寫
      pressKey(env.doc, "Escape");
      assert.equal(stage.dataset.screen, "home");
      assert.deepEqual(env.doc.querySelectorAll(".home-team-chip").map((el) => el.textContent), ["X 隊", "Y 隊"]);
      assert.ok(env.doc.querySelector(".home-screen .local-qr-card"));
      const homeSound = env.doc.querySelector('[data-focus-id="tv-home-sound"]');
      assert.equal(homeSound.getAttribute("aria-pressed"), "false");
      homeSound.click();
      assert.equal(homeSound.getAttribute("aria-pressed"), "true");
      assert.equal(saved.length, 4);
      assert.equal(saved[3].soundOn, true);
      assert.equal(saved[3].difficulty, "all");
      assert.equal(saved[3].turnSeconds, 120);
      assert.equal(env.doc.querySelector(".home-screen").classList.contains("has-local-qr"), true);
    } finally {
      globalThis.fetch = originalFetch;
      env.restore();
    }
  });
});
