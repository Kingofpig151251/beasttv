/**
 * src/** 未覆蓋行為的補充測試（#W31）
 *
 * 只透過公開 API 測試既有行為，不改動 src 實作。
 * 覆蓋重點：
 * - state：canNextTurn / reset / 不合法狀態下的 pause、resume
 * - game：legacy phase、paused 寫入、canPause / canResume，drawQuestion 的空白跳過與補底
 * - sfx：suspended context 自動 resume、isSfxLoading、buffer 就緒播放、resumeBgmIfNeeded、
 *        visibilitychange 監聽
 * - i18n：translateTree(null)、空白文字節點、沒有 querySelectorAll 的 root
 *
 * 執行：node --test tests/src-coverage.test.js
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";

import { GameStateMachine, State } from "../src/shared/state.ts";
import { createGame, drawQuestion } from "../src/shared/game.ts";
import * as i18n from "../src/shared/i18n.ts";
import { ApiError, logout, submitReport } from "../src/shared/api.ts";

/* sfx 在 import 時就會註冊 visibilitychange，所以先備好假 document 再動態載入。 */
const docListeners = {};
globalThis.NodeFilter = { SHOW_TEXT: 4 };
globalThis.document = {
  hidden: false,
  addEventListener(type, callback) {
    docListeners[type] = callback;
  },
};
const sfx = await import("../src/shared/sfx.ts");

// ─────────────────────────── state ───────────────────────────

describe("state：剩餘查詢與重設", () => {
  test("canNextTurn() 只在 INTERSTITIAL 為 true", () => {
    const m = new GameStateMachine();
    assert.equal(m.canNextTurn(), false);

    m.start();
    m.goCountdown();
    m.begin();
    assert.equal(m.canNextTurn(), false, "遊玩中不可開始下一回合");

    m.turnEnd();
    assert.equal(m.canNextTurn(), true);

    m.nextTurn();
    assert.equal(m.canNextTurn(), false);
  });

  test("pause()、resume() 在不合法狀態下回 false", () => {
    const m = new GameStateMachine();
    assert.equal(m.pause(), false, "IDLE 不可暫停");

    m.start();
    m.goCountdown();
    m.begin();
    assert.equal(m.resume(), false, "未暫停不可 resume");

    m.pause();
    assert.equal(m.pause(), false, "已暫停不可再暫停");
  });

  test("reset() 清空歷史並回到 IDLE，之後可重新開始", () => {
    const m = new GameStateMachine();
    m.start();
    m.goCountdown();
    m.begin();

    m.reset();

    assert.equal(m.state, State.IDLE);
    assert.deepEqual(m.history, [State.IDLE]);
    assert.equal(m.start(), true);
  });
});

// ─────────────────────────── game ───────────────────────────

const settings = {
  sec: 60,
  allowSkip: true,
  skipPenalty: false,
  foulPenalty: true,
  roundsPer: 2,
  skipCap: 3,
};
const profiles = [
  { name: "Team A", id: "fox", color: "red" },
  { name: "Team B", id: "bear", color: "blue" },
];

describe("game：legacy 介面與抽題邊界", () => {
  test("phase / paused 寫入會回報，canPause / canResume / canJudge 跟狀態機一致", () => {
    const writes = [];
    const game = createGame(settings, profiles, ["one", "two"], (field, value) => {
      writes.push([field, value]);
    });

    game.phase = "running";
    game.paused = true;

    assert.deepEqual(writes, [
      ["phase", "running"],
      ["paused", true],
    ]);
    assert.equal(game.phase, "ready", "直接寫入不應改變狀態機");
    assert.equal(game.paused, false);
    assert.equal(game.canJudge(), false);
    assert.equal(game.canPause(), false);
    assert.equal(game.canResume(), false);
  });

  test("drawQuestion 跳過空白題目", () => {
    const game = createGame(settings, profiles, [], () => {});
    game.pool = [{ t: "good" }, { t: "   " }];

    const item = drawQuestion(game, ["fallback"], () => {});

    assert.equal(item.t, "good");
    assert.equal(game.pool.length, 0);
  });

  test("drawQuestion 題庫全空時用第一個非空字詞補底", () => {
    const game = createGame(settings, profiles, [], () => {});
    game.pool = [];
    game.used = [];
    game.cur = null;

    const item = drawQuestion(game, ["  ", "real-word"], () => {});

    assert.equal(item.t, "real-word");
  });
});

// ─────────────────────────── api ───────────────────────────

describe("api：submitReport 失敗路徑", () => {
  test("回應失敗時拋 ApiError 並帶狀態碼", async () => {
    const originalFetch = globalThis.fetch;
    let request;
    globalThis.fetch = async (url, options) => {
      request = { url, options };
      return { ok: false, status: 500 };
    };
    try {
      await assert.rejects(submitReport({ kind: "broken" }), (error) => {
        assert.ok(error instanceof ApiError);
        assert.equal(error.status, 500);
        return true;
      });
      assert.equal(request.url, "/api/report");
      assert.deepEqual(JSON.parse(request.options.body), { kind: "broken" });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("logout 失敗時拋 ApiError", async () => {
    const originalFetch = globalThis.fetch;
    let request;
    globalThis.fetch = async (url, options) => {
      request = { url, options };
      return { ok: false, status: 401 };
    };
    try {
      await assert.rejects(logout("expired-token"), (error) => {
        assert.ok(error instanceof ApiError);
        assert.equal(error.status, 401);
        return true;
      });
      assert.equal(request.url, "/api/logout");
      assert.equal(request.options.headers.authorization, "Bearer expired-token");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

// ─────────────────────────── sfx ───────────────────────────

function installAudio({ suspended = false } = {}) {
  const state = { created: 0, started: [], resumed: 0 };
  class GainNode {
    constructor() {
      this.gain = { value: 0 };
    }
    connect() {
      return this;
    }
  }
  class BufferSource {
    constructor() {
      this.buffer = null;
      this.loop = false;
      this.loopStart = 0;
      this.loopEnd = 0;
      this.onended = null;
      this.playbackRate = {
        value: 1,
        setValueAtTime() {},
        linearRampToValueAtTime() {},
      };
    }
    connect(node) {
      return node;
    }
    start() {
      state.started.push(this);
    }
    stop() {}
  }
  class FakeCtx {
    constructor() {
      state.created += 1;
      this.state = suspended ? "suspended" : "running";
      this.currentTime = 10;
      this.destination = {};
    }
    createBufferSource() {
      return new BufferSource();
    }
    createGain() {
      return new GainNode();
    }
    resume() {
      state.resumed += 1;
      this.state = "running";
      return Promise.resolve();
    }
    decodeAudioData() {
      return Promise.resolve({ duration: 12 });
    }
  }
  globalThis.window = { AudioContext: FakeCtx };
  return state;
}

describe("sfx：剩餘行為", () => {
  test("audioCtx() 遇到 suspended context 會自動 resume", () => {
    /* 必須是第一個 audio 測試：模組會快取 AudioContext。 */
    const state = installAudio({ suspended: true });
    const ctx = sfx.audioCtx();

    assert.ok(ctx);
    assert.equal(state.resumed, 1);
    assert.equal(ctx.state, "running");
  });

  test("resume 失敗時只警告，不拋錯", async () => {
    const ctx = sfx.audioCtx();
    assert.ok(ctx);
    const originalResume = ctx.resume;
    const originalWarn = console.warn;
    const warnings = [];
    ctx.state = "suspended";
    ctx.resume = () => Promise.reject(new Error("resume failed"));
    console.warn = (...args) => warnings.push(args.map(String).join(" "));
    try {
      sfx.audioCtx();
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.ok(warnings.some((line) => line.includes("Unable to resume audio context")));
    } finally {
      ctx.resume = originalResume;
      ctx.state = "running";
      console.warn = originalWarn;
    }
  });

  test("isSfxLoading() 反映載入進度", async () => {
    installAudio();
    let release;
    globalThis.fetch = () => new Promise((resolve) => {
      release = resolve;
    });

    const pending = sfx.loadSfx(["tick"]);
    assert.equal(sfx.isSfxLoading(), true);

    release({ arrayBuffer: async () => new ArrayBuffer(8) });
    await pending;
    assert.equal(sfx.isSfxLoading(), false);
  });

  test("buffer 就緒後 sfx() 回 true（含音量、速率與延遲）", async () => {
    installAudio();
    globalThis.fetch = async () => ({ arrayBuffer: async () => new ArrayBuffer(8) });
    await sfx.loadSfx(["foul"]);

    assert.equal(sfx.sfx("foul", 0.5, 1.5, 250), true);
  });

  test("resumeBgmIfNeeded()：沒有想播的 BGM 時安全返回", () => {
    sfx.stopBgm();
    assert.doesNotThrow(() => sfx.resumeBgmIfNeeded());
  });

  test("resumeBgmIfNeeded()：BGM 中斷後重新接上", async () => {
    installAudio();
    globalThis.fetch = async () => ({ arrayBuffer: async () => new ArrayBuffer(8) });
    await sfx.loadSfx(["champion"]);

    const ctx = sfx.audioCtx();
    assert.ok(ctx);
    const sources = [];
    const createSource = ctx.createBufferSource.bind(ctx);
    ctx.createBufferSource = () => {
      const source = createSource();
      sources.push(source);
      return source;
    };

    sfx.bgm("champion");
    assert.equal(sfx.isBgmPlaying(), true);

    /* 模擬播放中斷：ended 會清掉 BGM，但保留「想播」意圖。 */
    sources.at(-1).onended();
    assert.equal(sfx.isBgmPlaying(), false);

    sfx.resumeBgmIfNeeded();
    assert.equal(sfx.isBgmPlaying(), true);
    sfx.stopBgm();
  });

  test("visibilitychange：隱藏時不動，回到前景才恢復", () => {
    const listener = docListeners.visibilitychange;
    assert.equal(typeof listener, "function");

    sfx.stopBgm();
    globalThis.document.hidden = true;
    assert.doesNotThrow(() => listener());
    globalThis.document.hidden = false;
    assert.doesNotThrow(() => listener());
  });
});

// ─────────────────────────── i18n ───────────────────────────

describe("i18n：translateTree 邊界", () => {
  test("translateTree(null) 安全返回", () => {
    assert.doesNotThrow(() => i18n.translateTree(null));
  });

  test("空白文字節點直接記住現值，不查字典", () => {
    const node = {
      nodeType: 3,
      nodeValue: "  ",
      parentElement: null,
      __zh: undefined,
      __applied: undefined,
    };
    let served = false;
    globalThis.document.createTreeWalker = () => ({
      currentNode: node,
      nextNode() {
        if (served) return null;
        served = true;
        return node;
      },
    });

    i18n.translateTree({ querySelectorAll: () => [] });

    assert.equal(node.__applied, "  ");
    assert.equal(node.nodeValue, "  ");
  });

  test("root 沒有 querySelectorAll 時只翻譯文字節點", () => {
    globalThis.document.createTreeWalker = () => ({ nextNode: () => null });

    assert.doesNotThrow(() => i18n.translateTree({}));
  });
});
