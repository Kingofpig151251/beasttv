/**
 * 共用載入器：在 node:vm 沙箱裡載入真實 app.js。
 *
 * 背景
 * ────
 * app.js 原本是 classic script，所有測試都用 vm.Script 直接載入。
 * 現在逐步改成 ES module（頂部有 import），而 vm.Script 不支援 ESM 語法，
 * 會拋 "Cannot use import statement outside a module"。
 *
 * 做法（同步，讓既有測試的 before() 不必改成 async）
 * ────────────────────────────────────────────────
 * 1. 讀取 app.js 原始碼
 * 2. 把頂部所有 `import { ... } from "...";` 行抽掉
 * 3. 這些 export 的函式由本檔靜態 import 取得，透過 `injected` 注入沙箱全域
 *
 * 這不是「改測試來遷就實作」：測試仍然跑真實 app.js 的所有函式，
 * 只不過把 module 的 import 邊界還原成沙箱能理解的形式。
 * 被注入的函式來自真正的 src/ 模組，與瀏覽器打包後用的是同一份。
 *
 * 若日後 app.js 的 import 變多，只要在 IMPORT_BINDINGS 補上即可。
 */
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import vm from "node:vm";
import ts from "typescript";

import { esc, fmtScore, statLine } from "../../src/shared/format.ts";
import { State, GameStateMachine, StateError } from "../../src/shared/state.ts";
import { getLang, setLang as setI18nLang, isEn, T, translateTree } from "../../src/shared/i18n.ts";
import {
  loadSfx, sfx, drumRoll, stopDrumRoll, bgm, stopBgm,
  SFX_CORE, SFX_REST, isBgmWanted, isSoundOn, setSoundOn, refreshSoundPreference,
} from "../../src/shared/sfx.ts";
import {
  KEY_DEF, KEY_WHAT, KEY_ORDER, loadKeys, saveKeys, keyLabel, codeOf,
} from "../../src/shared/keys.ts";
import {
  KEYS as STORAGE_KEYS, readJson, writeJson, getToken, setToken, clearToken, getBrand, setBrand, addReport,
} from "../../src/shared/storage.ts";
import { wakeOn, wakeOff, installWakeVisibility } from "../../src/shared/audio-ui.ts";
import { diagPush, getDiag, getDiagLog } from "../../src/shared/diag.ts";
import { ApiError, authenticate, fetchBankText, fetchConfig, fetchCurrentUser, logout, saveBankText, submitReport } from "../../src/shared/api.ts";
import { createGame, drawQuestion, currentTeam } from "../../src/shared/game.ts";
import { icon, ICON_NAMES, ICON_PATHS, hasIcon } from "../../src/shared/icons.ts";
import { renderRing } from "../../src/shared/ui/ring.ts";
import { startReveal, REVEAL_TIMINGS } from "../../src/features/result/reveal.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(HERE, "..", "..");
export const APP_TS = resolve(ROOT, "src/main.ts");

/**
 * 需在「沙箱內」重新定義的函式，而不是直接注入模組函式。
 *
 * 原因：`src/dom.js` 的 `$` 內部用到自由變數 `document`。若把該函式直接
 * 從模組注入 vm sandbox，它保留的是 Node 模組作用域，找不到 sandbox 的
 * `document`，會拋 "document is not defined"。
 * 原本 app.js 內的 `const $ = s => document.querySelector(s)` 是在沙箱內
 * 編譯的，`document` 自然指向沙箱。這裡用等價的字串在沙箱內重建。
 */
const SANDBOX_DEFS = Object.freeze({
  "queryElement": `(sel, root) => (root || document).querySelector(sel)`,
  "queryElements": `(sel, root) => Array.from((root || document).querySelectorAll(sel))`,
});

/** import 規格 → 要注入沙箱的函式對照（DOM selectors are sandbox-local） */
const IMPORT_BINDINGS = Object.freeze({
  "./shared/format.ts": { esc, fmtScore, statLine },
  "./shared/state.ts": { State, GameStateMachine, StateError },
  "./shared/dom.ts": { $: null, $$: null }, // 佔位，實際由 SANDBOX_DEFS 產生
  "./shared/sfx.ts": { loadSfx, sfx, drumRoll, stopDrumRoll, bgm, stopBgm, SFX_CORE, SFX_REST, isBgmWanted, isSoundOn, setSoundOn, refreshSoundPreference },
  "./shared/i18n.ts": { getLang, setLang: setI18nLang, isEn, T, translateTree },
  "./shared/keys.ts": { KEY_DEF, KEY_WHAT, KEY_ORDER, loadKeys, saveKeys, keyLabel, codeOf },
  "./shared/storage.ts": { KEYS: STORAGE_KEYS, readJson, writeJson, getToken, setToken, clearToken, getBrand, setBrand, addReport },
  "./shared/audio-ui.ts": { wakeOn, wakeOff, installWakeVisibility },
  "./shared/diag.ts": { diagPush, getDiag, getDiagLog },
  "./shared/api.ts": { ApiError, authenticate, fetchBankText, fetchConfig, fetchCurrentUser, logout, saveBankText, submitReport },
  "./shared/game.ts": { createGame, drawQuestion, currentTeam },
  "./shared/icons.ts": { icon, ICON_NAMES, ICON_PATHS, hasIcon },
  "./shared/ui/ring.ts": { renderRing },
  "./features/result/reveal.ts": { startReveal, REVEAL_TIMINGS },
});

/** 取出 app.js 源碼（含 import），供需要自行解析的測試使用 */
export function readAppSource() {
  return readFileSync(APP_TS, "utf8");
}

/**
 * 取得「module 化之前」的 app.js 原始碼，供「與原版逐項比對」的測試當基準。
 *
 * 為什麼需要：app.js 改成 module 後，原本定義在檔內的純函式改由 src/ 注入。
 * 若比對測試仍從工作區 app.js 取「原版」，拿到的其實是新模組，比對就失去意義。
 * 因此直接從 git 取出 module 化前的最後一個 commit，那才是真正的原版。
 *
 * 這個 commit 是固定的：module 化接線前的狀態。若日後要更新基準，
 * 必須明確改這裡，不能 implicitly 跟著 HEAD 跑。
 */
export const LEGACY_COMMIT = "7ad1252";

export function legacyAppCode() {
  return execFileSync("git", ["show", `${LEGACY_COMMIT}:app.js`], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
  });
}

/**
 * 把 app.ts 轉成 vm.Script 能吃的程式碼。
 *
 * `sourceMap` / `inlineSourceMap` 讓 Node 內建 coverage 可以經 source map
 * 把 V8 的行號對應返 app.ts；`inlineSources: false` 避免重複內嵌整份原始碼。
 * import 行以同數量的空白行取代、defs 亦只接在第一行同一行，確保載入器
 * 不會令轉譯後程式的行號位移，source map 才能準確回映。
 * @returns {{ code: string, injected: Record<string, Function> }}
 */
export function prepareAppCode() {
  const raw = ts.transpileModule(readAppSource(), {
    fileName: APP_TS,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      sourceMap: true,
      inlineSourceMap: true,
      inlineSources: false,
    },
  }).outputText;
  const injected = {};
  const lines = [];

  for (const line of raw.split("\n")) {
    const m = line.match(/^\s*import\s+\{([^}]+)\}\s+from\s+["']([^"']+)["']\s*;?\s*$/);
    if (m) {
      const names = m[1].split(",").map((s) => s.trim()).filter(Boolean);
      const bindings = IMPORT_BINDINGS[m[2]];
      if (!bindings) {
        throw new Error(`load-app: 未登錄的 import 來源「${m[2]}」，請在 IMPORT_BINDINGS 補上`);
      }
      for (const rawName of names) {
        // 支援 `import { setLang as setI18nLang }`：查 binding 用原名，
        // 注入沙箱用別名（app.js 已有自己的 setLang，必須避開撞名）。
        const parts = rawName.split(/\s+as\s+/);
        const exportName = parts[0].trim();
        const localName = (parts[1] || parts[0]).trim();
        if (bindings[exportName] === undefined) {
          throw new Error(`load-app: ${m[2]} 沒有 export「${exportName}」`);
        }
        // DOM selectors 不能在 Node 模組作用域注入，改由 SANDBOX_DEFS 在沙箱內定義
        if (bindings[exportName] !== null) injected[localName] = bindings[exportName];
      }
      lines.push(""); // 以空白行取代 import 行，保留原本行數
      continue;
    }
    if (/^\s*import\s/.test(line)) {
      throw new Error(`load-app: 不支援的 import 語法：${line.trim()}`);
    }
    lines.push(line);
  }

  // 在沙箱作用域內重建 DOM selectors（用沙箱的 document）
  const defs = Object.entries(SANDBOX_DEFS)
    .map(([name, expr]) => `const ${name} = ${expr};`)
    .join("\n");

  // 不插入新行：defs 接在第一行同一行；最後一行的 inlineSourceMap comment 保持不變
  lines[0] = defs.replace(/\n/g, " ") + lines[0];

  return { code: lines.join("\n"), injected };
}

/** 需注入沙箱的函式（供呼叫方 Object.assign 到 sandbox） */
export function injectedGlobals() {
  return { GameStateMachine, ...prepareAppCode().injected };
}

/** vm.Script 可執行的 app.ts 原始碼（保留 inline source map） */
export function runnableAppCode() {
  return prepareAppCode().code;
}

/** 以 app.ts 絕對路徑建立 vm.Script，讓 Node coverage 可對應 source map 回 app.ts */
export function compileApp() {
  return new vm.Script(runnableAppCode(), { filename: APP_TS });
}
