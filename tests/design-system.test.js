/**
 * 網頁版 Design System 測試
 *
 * 覆蓋：
 * - css/tokens.css 抽出 :root token，styles.css 最先載入，SW 預快取
 * - css/02~06、08 的明顯重複色碼與圓角已改走 token
 * - src/icons.ts 的圖示名稱、currentColor、內嵌 SVG 與 aria-hidden
 * - index.html 主要按鍵的純圖示／圖示＋短字／保留文字契約
 * - i18n 對應翻譯與 app.ts 動態更新（pause play icon、label span）
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Parser } from "htmlparser2";

import { ICON_NAMES, ICON_PATHS, hasIcon, icon } from "../src/shared/icons.ts";
import { EN } from "../src/shared/i18n.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const read = (file) => readFileSync(resolve(ROOT, file), "utf8").replace(/\r\n?/g, "\n");

const INDEX_HTML = read("index.html");
const WEB_CSS_FILES = [
  "src/features/home/home.css",
  "src/features/setup/setup.css",
  "src/styles/buttons.css",
  "src/features/play/play.css",
  "src/features/play/screens.css",
  "src/styles/responsive.css",
];

/** 解析 index.html 內所有帶 id 的 <button>，記下 aria/title、文字與內嵌圖示。 */
function parseButtons(html) {
  const buttons = new Map();
  const stack = [];
  let current = null;
  const parser = new Parser(
    {
      onopentag(name, attribs) {
        stack.push(name);
        const judgeKey = { foul: "key-foul", skip: "key-pass", ok: "key-ok" }[attribs["data-judge"]];
        const buttonId = attribs.id || judgeKey;
        if (name === "button" && buttonId) {
          current = {
            id: buttonId,
            attribs,
            icons: [],
            text: "",
            depth: stack.length,
          };
          buttons.set(buttonId, current);
        } else if (current && name === "svg" && attribs["data-icon"]) {
          current.icons.push(attribs["data-icon"]);
        }
      },
      ontext(text) {
        if (current) current.text += text;
      },
      onclosetag() {
        const depth = stack.length;
        stack.pop();
        if (current && depth <= current.depth) current = null;
      },
    },
    { decodeEntities: true, recognizeSelfClosing: true },
  );
  parser.write(html);
  parser.end();
  for (const button of buttons.values()) {
    button.text = button.text.replace(/\s+/g, " ").trim();
  }
  return buttons;
}

const BUTTONS = parseButtons(INDEX_HTML);

describe("design tokens", () => {
  test("tokens.css 包含原有 token 與新增的語意色／圓角 token", () => {
    const tokens = read("src/styles/tokens.css");
    assert.match(tokens, /:root\s*\{/);
    for (const token of [
      "--bg:", "--bg-deep:", "--bg-mid:", "--ink:", "--ink-2:", "--ink-3:",
      "--surface:", "--glass:", "--glass-border:", "--sheet-veil:",
      "--gold:", "--gold-ink:", "--gold-soft:", "--gold-pale:", "--gold-cream:",
      "--gold-deep:", "--blue:", "--green:", "--red:", "--amber:", "--on-accent:",
      "--white:", "--white-rgb:", "--shadow-rgb:", "--shadow-deep-rgb:",
      "--panel-rgb:", "--ice-rgb:", "--ice-soft-rgb:", "--gold-rgb:",
      "--r-2xl:", "--r-xl:", "--r-dialog:", "--r-card:", "--r-lg:", "--r-panel:",
      "--r-tile:", "--r-md:", "--r-sm:", "--r-xs:", "--pill:",
      "--dur:", "--ease:", "--spring:", "--font-display:", "--font-body:", "--font-mono:",
    ]) {
      assert.ok(tokens.includes(token), `tokens.css 缺少 ${token}`);
    }
  });

  test("styles.css 先 @import tokens.css 再 01-base.css，01-base 不再定義 :root", () => {
    const styles = read("src/styles/index.css");
    const imports = [...styles.matchAll(/@import url\("([^"]+)"\);/g)].map((m) => m[1]);
    assert.equal(imports[0], "/src/styles/tokens.css");
    assert.equal(imports[1], "/src/styles/base.css");
    assert.equal(imports.length, 9);

    const base = read("src/styles/base.css");
    assert.doesNotMatch(base, /:root\s*\{/);
    assert.doesNotMatch(base, /--bg\s*:/);
    assert.ok(base.includes("var(--bg-deep)"));
  });

  test("sw.js SHELL 預快取 tokens.css，讓首次離線載入不會漏樣式", () => {
    const sw = read("public/sw.js");
    assert.ok(sw.includes('"/src/styles/tokens.css"'));
    assert.ok(sw.includes('"/src/styles/index.css"'));
  });

  test("02~06、08 的明顯重複色碼與圓角已改走 token", () => {
    for (const file of WEB_CSS_FILES) {
      const css = read(file);
      assert.doesNotMatch(css, /rgba\(4,10,30,/, `${file} 仍有硬編碼陰影色`);
      assert.doesNotMatch(css, /rgba\(5,12,34,/, `${file} 仍有硬編碼深陰影色`);
      assert.doesNotMatch(css, /rgba\(255,255,255,/, `${file} 仍有硬編碼白色透明度`);
      assert.doesNotMatch(css, /rgba\(255,214,92,/, `${file} 仍有硬編碼金色透明度`);
      assert.doesNotMatch(css, /rgba\(8,22,64,/, `${file} 仍有硬編碼面板藍`);
      assert.doesNotMatch(css, /#FFFFFF\b/i, `${file} 仍有硬編碼 #FFFFFF`);
      assert.doesNotMatch(css, /#fff\b/i, `${file} 仍有硬編碼 #fff`);
      assert.doesNotMatch(css, /#FFE066\b/i, `${file} 仍有硬編碼 #FFE066`);
      assert.doesNotMatch(css, /#FFE58F\b/i, `${file} 仍有硬編碼 #FFE58F`);
      assert.doesNotMatch(css, /#3A1F00\b/i, `${file} 仍有硬編碼 #3A1F00`);
      assert.doesNotMatch(css, /#CBD5E1\b/i, `${file} 仍有硬編碼 #CBD5E1`);
      assert.doesNotMatch(css, /border-radius:(?:30|24|22|20|18|16|12|10)px/, `${file} 仍有硬編碼圓角`);
    }
    assert.ok(read("src/features/home/home.css").includes("var(--white-rgb)"));
    assert.ok(read("src/features/setup/setup.css").includes("var(--r-2xl)"));
    assert.ok(read("src/styles/buttons.css").includes("var(--r-lg)"));
    assert.ok(read("src/features/play/play.css").includes("var(--shadow-rgb)"));
    assert.ok(read("src/features/play/screens.css").includes("var(--gold-soft)"));
    assert.ok(read("src/styles/responsive.css").includes("var(--r-tile)"));
  });

  test("02~06、08 引用的 CSS 自訂屬性都有定義（執行期注入的 --tc 等除外）", () => {
    const cssFiles = [
      "src/styles/tokens.css", "src/styles/base.css", ...WEB_CSS_FILES, "src/features/result/result.css",
    ];
    const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");
    const defined = new Set();
    for (const file of cssFiles) {
      const css = stripComments(read(file));
      for (const match of css.matchAll(/--([a-z0-9-]+)\s*:/gi)) defined.add(match[1]);
    }
    const runtimeVars = new Set(["tc", "d", "i", "mark", "label", "cols"]);
    const missing = [];
    for (const file of WEB_CSS_FILES) {
      const css = stripComments(read(file));
      for (const match of css.matchAll(/var\(--([a-z0-9-]+)/gi)) {
        const name = match[1];
        if (!defined.has(name) && !runtimeVars.has(name)) {
          missing.push(`${file}: --${name}`);
        }
      }
    }
    assert.deepEqual(missing, []);
  });
});

describe("src/icons.ts 圖示系統", () => {
  const REQUIRED = [
    "pause", "play", "undo", "exit", "back", "close", "flag", "globe",
    "volume", "mute", "home", "settings", "replay", "link", "reset", "check", "skip", "foul", "crown",
  ];

  test("提供全部指定圖示，ICON_NAMES 與 ICON_PATHS 一致", () => {
    assert.deepEqual([...ICON_NAMES].sort(), [...REQUIRED].sort());
    assert.deepEqual(Object.keys(ICON_PATHS).sort(), [...REQUIRED].sort());
  });

  test("icon() 輸出 currentColor 內嵌 SVG、aria-hidden、data-icon，且不含 emoji", () => {
    for (const name of REQUIRED) {
      const markup = icon(name);
      assert.ok(markup.startsWith("<svg "), `${name} 應以 <svg 開頭`);
      assert.ok(markup.endsWith("</svg>"), `${name} 應以 </svg> 結尾`);
      assert.ok(markup.includes('viewBox="0 0 24 24"'));
      assert.ok(markup.includes('width="1em"'));
      assert.ok(markup.includes('height="1em"'));
      assert.ok(markup.includes('stroke="currentColor"'));
      assert.ok(markup.includes('aria-hidden="true"'));
      assert.ok(markup.includes('focusable="false"'));
      assert.ok(markup.includes(`class="icon icon-${name}"`));
      assert.ok(markup.includes(`data-icon="${name}"`));
      assert.ok(markup.includes(ICON_PATHS[name]));
      assert.match(markup, /^[\u0020-\u007E]+$/, `${name} 圖示標記不應含 emoji 或非 ASCII 字元`);
      assert.doesNotMatch(markup, /<text\b/i);
    }
  });

  test("icon() 可附加 class，未知圖示回空字串，hasIcon 只接受已知名稱", () => {
    assert.ok(icon("close", "i-close").includes('class="icon icon-close i-close"'));
    assert.equal(icon("nope"), "");
    assert.equal(hasIcon("pause"), true);
    assert.equal(hasIcon("nope"), false);
    assert.equal(hasIcon("toString"), false);
    assert.equal(hasIcon("__proto__"), false);
  });
});

describe("index.html 主要按鍵圖示化", () => {
  const PURE_ICON_BUTTONS = {
    btnPause: ["pause"],
    btnUndo: ["undo"],
    btnExit: ["close", "back"],
    btnQuitFloat: ["close"],
    btnStepBack: ["back"],
    adminClose: ["close"],
    btnSound: ["volume"],
    adminCopyShare: ["link"],
    keysReset: ["reset"],
    "key-foul": ["foul"],
    "key-pass": ["skip"],
    "key-ok": ["check"],
  };

  test("純圖示按鍵：有指定 SVG、非空 aria-label 與 title，沒有 emoji 文字", () => {
    for (const [id, expectedIcons] of Object.entries(PURE_ICON_BUTTONS)) {
      const button = BUTTONS.get(id);
      assert.ok(button, `index.html 找不到按鈕 #${id}`);
      assert.deepEqual(button.icons, expectedIcons, `#${id} 圖示不符`);
      assert.ok(button.attribs["aria-label"]?.trim(), `#${id} 缺少 aria-label`);
      assert.ok(button.attribs.title?.trim(), `#${id} 缺少 title`);
      if (id === "btnPause") {
        // 計時環內保留倒數數字；圖示與文字都不可是 emoji
        assert.match(button.text, /^\d+$/);
      } else {
        assert.equal(button.text, "", `#${id} 應為純圖示，但仍有文字「${button.text}」`);
      }
      assert.doesNotMatch(button.text, /\p{Extended_Pictographic}/u);
    }
  });

  test("圖示＋短字按鍵：圖示與精簡文字符合規格", () => {
    const cases = {
      btnEnter: { icons: ["play"], text: "開始遊戲" },
      btnLang: { icons: ["globe"], text: "EN" },
    };
    for (const [id, expected] of Object.entries(cases)) {
      const button = BUTTONS.get(id);
      assert.ok(button, `index.html 找不到按鈕 #${id}`);
      assert.deepEqual(button.icons, expected.icons, `#${id} 圖示不符`);
      assert.equal(button.text, expected.text, `#${id} 精簡文字不符`);
      if (id !== "btnEnter") {
        assert.ok(button.attribs["aria-label"]?.trim(), `#${id} 缺少 aria-label`);
      }
    }
    assert.ok(BUTTONS.get("btnLang").attribs.title?.trim(), "#btnLang 缺少 title");
    assert.doesNotMatch(BUTTONS.get("btnEnter").text, /\p{Extended_Pictographic}/u);
  });

  test("判定鍵改為純圖示＋右上角 data-badge 角標，保留完整 aria-label／title 與快捷鍵提示", () => {
    const badges = {
      "key-foul": { badge: "−1", shortcut: "←", word: "犯規" },
      "key-pass": { badge: "3/3", shortcut: "↓", word: "跳過" },
      "key-ok": { badge: undefined, shortcut: "→", word: "正確" },
    };
    for (const [id, expected] of Object.entries(badges)) {
      const button = BUTTONS.get(id);
      assert.ok(button, `index.html 找不到按鈕 #${id}`);
      assert.equal(button.text, "", `#${id} 應為純圖示，不可殘留可見文字`);
      assert.equal(button.attribs["data-badge"], expected.badge, `#${id} data-badge 不符`);
      assert.equal(button.attribs["aria-label"], expected.word, `#${id} aria-label 不符`);
      assert.ok(button.attribs.title?.startsWith(expected.word), `#${id} title 應以動作名開頭`);
      assert.ok(button.attribs.title.includes(expected.shortcut), `#${id} title 應附快捷鍵 ${expected.shortcut}`);
    }
    const play = read("src/features/play/play.css");
    assert.ok(
      play.includes(".flash-hud .key::after{content:attr(data-badge); position:absolute; top:9px; right:12px;"),
      "角標應以 ::after + data-badge 定位在右上角",
    );
    assert.ok(play.includes(".flash-hud:not(.bad-foul) .key-foul::after"), "未啟用犯規扣分時應隱藏 −1 角標");
    assert.ok(play.includes(".flash-hud .key:not([data-badge])::after"), "無角標的判定鍵不應顯示 ::after");
    assert.match(play, /\.flash-hud \.key \.icon\{width:clamp\(48px, 7vh, 60px\)/, "判定鍵圖示應放大置中");
    assert.ok(!play.includes('content:"−1"'), "−1 不應再以行內偽元素文字顯示");
    assert.ok(!INDEX_HTML.includes('<span class="btn-label">犯規</span>'));
    assert.ok(!INDEX_HTML.includes('<span class="btn-label">跳過</span>'));
    assert.ok(!INDEX_HTML.includes('<span class="btn-label">正確</span>'));
  });

  test("保留文字按鍵：btnPlayAgain／btnBackHome／btnNext／exitConfirm 不含圖示", () => {
    const cases = {
      btnPlayAgain: "再玩一局",
      btnBackHome: "返回主頁",
      btnNext: "開始遊戲",
      exitConfirm: "退出",
    };
    for (const [id, expectedText] of Object.entries(cases)) {
      const button = BUTTONS.get(id);
      assert.ok(button, `index.html 找不到按鈕 #${id}`);
      assert.deepEqual(button.icons, [], `#${id} 應保留文字、不加圖示`);
      assert.equal(button.text, expectedText);
    }
  });

  test("index.html 每個內嵌圖示都與 src/icons.ts 的定義一致", () => {
    let count = 0;
    for (const match of INDEX_HTML.matchAll(/<svg\b([^>]*\bdata-icon="([^"]+)"[^>]*)>([\s\S]*?)<\/svg>/g)) {
      const [, attrs, name, inner] = match;
      count += 1;
      assert.ok(hasIcon(name), `index.html 引用了未定義圖示 ${name}`);
      assert.equal(inner.trim(), ICON_PATHS[name], `${name} 的 SVG 內容與 icons.ts 不同步`);
      assert.match(attrs, /\bclass="[^"]*\bicon\b[^"]*"/);
      assert.ok(attrs.includes(`icon-${name}`), `${name} 缺少 icon-${name} class`);
      assert.ok(attrs.includes('stroke="currentColor"'));
      assert.ok(attrs.includes('aria-hidden="true"'));
      assert.ok(attrs.includes('viewBox="0 0 24 24"'));
    }
    assert.ok(count >= 16, `index.html 只找到 ${count} 個圖示，低於預期`);
  });

  test("settings 圖示為標準齒輪（閉合齒形輪廓＋中心圓），btnEditHome 已同步", () => {
    const paths = ICON_PATHS.settings;
    assert.equal((paths.match(/<path\b/g) ?? []).length, 1, "齒輪應為單一閉合輪廓");
    assert.equal((paths.match(/<circle\b/g) ?? []).length, 1, "齒輪應有一個中心圓孔");
    assert.match(paths, /^<path d="M10\.325 4\.317c[^"]+z"\/><circle cx="12" cy="12" r="3"\/>$/, "應為標準齒形路徑");
    assert.ok((paths.match(/a1\.724 1\.724 0 0 0/g) ?? []).length >= 7, "齒形應包含多段圓弧齒根，而非直線拼湊");
    assert.ok(!paths.includes("M4 7h9"), "settings 不應再使用滑桿橫線");
    assert.ok(!paths.includes("<line"), "settings 不應以直線拼湊齒輪");

    const markup = icon("settings");
    assert.ok(markup.includes('viewBox="0 0 24 24"'));
    assert.ok(markup.includes('stroke="currentColor"'));
    assert.ok(markup.includes('aria-hidden="true"'));

    const anchor = INDEX_HTML.match(
      /<a class="landing-link orb-btn" id="btnEditHome"[\s\S]*?<\/a>/,
    );
    assert.ok(anchor, "index.html 找不到 #btnEditHome");
    const inline = anchor[0].match(
      /<svg\b([^>]*\bdata-icon="settings"[^>]*)>([\s\S]*?)<\/svg>/,
    );
    assert.ok(inline, "#btnEditHome 缺少 settings SVG");
    assert.equal(inline[2].trim(), paths, "#btnEditHome 齒輪內容應與 icons.ts 同步");
    assert.ok(inline[1].includes('viewBox="0 0 24 24"'));
    assert.ok(inline[1].includes('stroke="currentColor"'));
    assert.ok(inline[1].includes('aria-hidden="true"'));
  });
});

describe("新 UI 素材（設計藍圖透明底素材）接入", () => {
  const homeHtml = INDEX_HTML.slice(
    INDEX_HTML.indexOf('id="v-home"'),
    INDEX_HTML.indexOf('id="v-setup"'),
  );
  const resultHtml = INDEX_HTML.slice(
    INDEX_HTML.indexOf('id="v-result"'),
    INDEX_HTML.indexOf('id="exitSheet"'),
  );

  test("首頁主視覺使用 logo-beasttv.webp、alt=百獸台、自適應尺寸屬性", () => {
    assert.match(
      homeHtml,
      /<img class="brand-marquee" src="\/art\/ui\/logo-beasttv\.webp" alt="百獸台" width="1024" height="584"/,
    );
    assert.ok(!homeHtml.includes("logo-marquee.webp"));
    const css = read("src/features/home/home.css");
    assert.match(css, /\.brand-marquee\{display:block; width:clamp\(280px, 44vw, 500px\); max-width:92vw;/);
    assert.ok(css.includes("@media (max-width:640px)"));
  });

  test("結算頁頒獎台上方使用 trophy-crown.webp，保留語意 h1", () => {
    assert.match(
      resultHtml,
      /<div class="res-head">\s*<img class="res-crown" src="\/art\/ui\/trophy-crown\.webp" alt="冠軍誕生" width="1024" height="585"/,
    );
    assert.ok(!resultHtml.includes("/art/ui/trophy.webp"));
    assert.ok(resultHtml.includes("<h1>最終排名</h1>"));
  });

  test("btn-orb-glass.webp 用於首頁右上角與主要圓形圖示按鈕，並有 focus-visible", () => {
    assert.match(INDEX_HTML, /class="landing-link orb-btn lang-toggle" id="btnLang"/);
    assert.match(
      INDEX_HTML,
      /<a class="landing-link orb-btn" id="btnEditHome" href="\/edit" aria-label="設定" title="設定">/,
    );
    assert.match(INDEX_HTML, /data-icon="settings"/);
    const editHomeHtml = INDEX_HTML.slice(
      INDEX_HTML.indexOf('id="btnEditHome"'),
      INDEX_HTML.indexOf("</a>", INDEX_HTML.indexOf('id="btnEditHome"')),
    );
    assert.ok(!editHomeHtml.includes("btn-label"), "#btnEditHome 應只保留置中 settings 圖示，不再顯示「設定」文字");
    assert.match(editHomeHtml, /aria-label="設定" title="設定"/);
    const home = read("src/features/home/home.css");
    assert.ok(home.includes('url("/art/ui/btn-orb-glass.webp")'));
    assert.ok(home.includes(".home-tools .landing-link:focus-visible"));
    assert.ok(home.includes("#btnEditHome{gap:0}"), "設定鍵應以單一圖示置中");
    assert.ok(home.includes(".home-tools .landing-link.lang-toggle .icon{width:19px; height:19px;"), "語言鍵地球圖示應縮小");
    assert.ok(home.includes(".home-tools .landing-link.lang-toggle .btn-label{font-size:9px;"), "語言鍵短碼應縮小字級並與地球緊密排列");
    const play = read("src/features/play/play.css");
    assert.ok(play.includes('url("/art/ui/btn-orb-glass.webp")'));
    assert.ok(play.includes(".icon-btn:focus-visible"));
    assert.ok(play.includes(".undo-btn:focus-visible"));
    const setup = read("src/features/setup/setup.css");
    assert.ok(setup.includes('url("/art/ui/btn-orb-glass.webp")'));
    assert.ok(setup.includes(".rules-close:focus-visible"));
  });

  test("trophy-crown 跟隨五幕 reveal data-rv-act 淡入／蓄勢／彈出，並支援 reduced-motion", () => {
    const css = read("src/features/result/result.css");
    for (const act of [1, 2, 3, 4, 5]) {
      assert.ok(css.includes(`.rv-ritual[data-rv-act="${act}"] .res-crown`), `缺少第 ${act} 幕招牌樣式`);
    }
    assert.ok(css.includes("@keyframes rvCrownPop"));
    assert.ok(css.includes("@keyframes rvCrownHush"));
    assert.ok(css.includes("@keyframes rvCrownFloat"));
    assert.ok(css.includes(".rv-ritual.rv-reduced .res-crown"));
    assert.ok(css.includes(".rv-ritual .res-head, .rv-ritual .res-crown"));
    assert.ok(css.includes("@media (min-width: 720px) and (min-height: 540px) and (max-height: 1060px)"));
  });

  test("sw.js SHELL 預快取三張新素材且實體檔案存在", () => {
    const sw = read("public/sw.js");
    for (const asset of [
      "/art/ui/logo-beasttv.webp",
      "/art/ui/trophy-crown.webp",
      "/art/ui/btn-orb-glass.webp",
    ]) {
      assert.ok(sw.includes(`"${asset}"`), `sw.js SHELL 缺少 ${asset}`);
      assert.ok(existsSync(resolve(ROOT, "public", asset.slice(1))), `素材不存在：${asset}`);
    }
  });
});

describe("設定頁單步對齊綜藝棚藍圖（W141）", () => {
  const setupHtml = INDEX_HTML.slice(
    INDEX_HTML.indexOf('id="v-setup"'),
    INDEX_HTML.indexOf('id="v-play"'),
  );
  const setupCss = read("src/features/setup/setup.css");
  const responsiveCss = read("src/styles/responsive.css");
  const app = read("src/main.ts");

  test("頂部：藍色圓珠返回鍵＋中央金框單步標題＋右側「− 4隊 +」步進膠囊與玻璃齒輪", () => {
    assert.match(
      setupHtml,
      /<button class="icon-btn" id="btnStepBack"[^>]*aria-label="上一步"[^>]*title="上一步（Esc）"/,
    );
    const top = setupHtml.slice(setupHtml.indexOf('<div class="setup-top">'), setupHtml.indexOf('<div class="stage"'));
    assert.equal((top.match(/id="btnStepBack"/g) ?? []).length, 1);
    assert.match(top, /<div class="setup-title-wrap">\s*<div class="setup-heading" id="setupHeading">隊伍與陣容<\/div>/);
    assert.ok(!top.includes('data-go-step="1"'), "舊雙步第二格不應再出現");
    assert.match(setupHtml, /id="stepPills"[^>]*role="tablist" aria-label="設定步驟"[^>]*hidden/);
    assert.match(top, /<div class="team-stepper" role="group" aria-label="隊伍數量">/);
    assert.match(top, /<button type="button" class="stepper-btn" id="teamMinus"[^>]*>−<\/button>/);
    assert.match(top, /<span class="team-stepper-value" id="teamStepperValue"[^>]*>4隊<\/span>/);
    assert.match(top, /<button type="button" class="stepper-btn" id="teamPlus"[^>]*>\+<\/button>/);
    assert.match(top, /<input id="teamInput"[^>]*type="number"[^>]*min="2"[^>]*max="8"[^>]*hidden>/);
    assert.match(top, /<button type="button" class="setup-gear" id="btnSetupSettings" aria-label="設定" title="設定">/);
    assert.ok(top.includes('data-icon="settings"'), "齒輪設定鍵應使用標準 settings 圖示");
    assert.ok(setupCss.includes('background:url("/art/ui/btn-blue-orb.webp") center / contain no-repeat'));
    assert.ok(setupCss.includes("#btnStepBack .icon{display:none}"));
    assert.ok(setupCss.includes('background:url("/art/ui/btn-orb-glass.webp") center / contain no-repeat'));
    assert.ok(setupCss.includes(".setup-gear:focus-visible{outline:3px solid var(--gold)"));
    assert.ok(setupCss.includes(".team-stepper{display:inline-flex;"));
    assert.ok(setupCss.includes("#teamMinus,\n  #teamPlus{width:clamp(42px, 5.8vh, 50px)"));
    assert.ok(setupCss.includes(".setup-heading{position:relative; display:inline-flex;"));
    assert.ok(setupCss.includes("background:linear-gradient(180deg, var(--gold-hi) 0%, var(--gold) 48%, var(--gold-mid) 100%)"));
  });

  test("控制台：console-frame.webp、隱藏相容膠囊條、隊伍卡與四色唯讀規則徽章", () => {
    assert.match(setupHtml, /<div class="setup-console">/);
    assert.match(setupHtml, /<div class="team-presets" id="teamPresets" role="group" aria-label="隊伍數量" hidden>/);
    const presets = [
      ...setupHtml.matchAll(
        /<button type="button" class="team-preset" data-teams="(\d+)" aria-pressed="(true|false)">(\d+隊)<\/button>/g,
      ),
    ];
    assert.deepEqual(presets.map((m) => m[1]), ["2", "3", "4", "6", "8"]);
    assert.equal(presets.filter((m) => m[2] === "true").length, 1, "只可有一個隱藏預設選中");
    assert.equal(presets.find((m) => m[2] === "true")[1], "4");
    for (const id of [
      "teamMinus", "teamInput", "teamPlus", "teamStepperValue", "btnSetupSettings", "nameList",
      "rulesBanner", "rulesSummaryText", "btnNext",
    ]) {
      assert.ok(setupHtml.includes(`id="${id}"`), `設定頁缺少既有 id #${id}`);
    }
    assert.match(setupHtml, /<div class="setup-counters" hidden>/);
    assert.ok(setupCss.includes('background:url("/art/ui/console-frame.webp") center / 100% 100% no-repeat'));
    assert.ok(setupCss.includes('.team-preset[aria-pressed="true"]{background:url("/art/ui/btn-gold.webp") center / 100% 100% no-repeat'));
    assert.ok(setupCss.includes(".setup-counters{display:none}"));
    assert.ok(setupCss.includes("min-height:clamp(380px, 59vh, 460px)"));
    assert.ok(setupCss.includes("width:min(880px, 100%)"));
  });

  test("規則徽章：青藍 90s／金 2回合/隊／橙 ×3／紅 −1，唯讀顯示且即時更新", () => {
    for (const [rule, cls, text] of [
      ["time", "rule-time", "90s"],
      ["rounds", "rule-rounds", "2回合/隊"],
      ["skips", "rule-skips", "×3"],
      ["penalty", "rule-penalty", "−1"],
    ]) {
      assert.match(
        setupHtml,
        new RegExp(`<span class="rule-chip ${cls}" data-rule="${rule}"[^>]*>.*?<b data-rule-value>${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</b></span>`),
        `缺少 ${rule} 徽章或預設文字不符`,
      );
    }
    assert.ok(setupHtml.includes('id="rulesBanner" role="group" aria-label="遊戲規則摘要"'));
    assert.ok(setupCss.includes(".rules-banner{position:absolute; z-index:3;"));
    assert.ok(setupCss.includes("background-color:var(--rule-color)"));
    assert.ok(setupCss.includes("mask:var(--rule-mask) center / contain no-repeat"));
    assert.ok(setupCss.includes(".rule-time{--rule-color:var(--rule-cyan)"));
    assert.ok(setupCss.includes(".rule-rounds{--rule-color:var(--gold)"));
    assert.ok(setupCss.includes(".rule-skips{--rule-color:var(--rule-orange)"));
    assert.ok(setupCss.includes(".rule-penalty{--rule-color:var(--red)"));
    assert.ok(read("src/styles/tokens.css").includes("--rule-cyan:#2ED3FF; --rule-orange:#FF9F1A;"));
    assert.ok(app.includes('$$("#rulesBanner .rule-chip").forEach'));
    assert.ok(app.includes('chips[chip.dataset.rule as string]'));
    assert.ok(app.includes('penaltyOn ? "−1" : "0"'));
    assert.ok(app.includes('cfg.skipCap === 0 ? "∞" : `×${cfg.skipCap}`'));
    assert.ok(app.includes('label: en ? "Rounds per team" : "每隊回合"'));
  });

  test("隊伍卡：立體漸層、圓形動物徽章突出卡頂、可編輯粗體隊名、chick 深啡字與窄屏換行", () => {
    assert.ok(setupCss.includes(".name-row{--avatar:clamp(88px, 14vh, 118px);"));
    assert.ok(setupCss.includes("min-height:calc(var(--avatar) + 86px)"));
    assert.ok(setupCss.includes("top:calc(var(--avatar) * -.42)"));
    assert.ok(setupCss.includes("font-family:var(--font-display); font-size:clamp(20px, 3.1vh, 27px); font-weight:900"));
    assert.ok(setupCss.includes('.name-row[data-team="chick"] input{color:var(--gold-ink)'));
    assert.ok(read("src/styles/tokens.css").includes("--gold-ink:#3A1F00"));
    assert.ok(setupCss.includes('.namegrid[data-count="2"]'));
    assert.ok(setupCss.includes('.namegrid[data-count="8"]'));
    assert.match(
      responsiveCss,
      /@media \(max-width:520px\) and \(min-height:421px\)\{[\s\S]*?\.namegrid,\.namegrid\[data-count\]\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/,
    );
    assert.match(responsiveCss, /@media \(max-width:360px\) and \(min-height:421px\)\{/);
  });

  test("底部主鍵：btn-gold.webp 質感、文字「開始遊戲」、嚴禁方向箭嘴", () => {
    assert.match(
      setupHtml,
      /<div class="setup-foot">\s*<button class="btn-primary" id="btnNext">開始遊戲<\/button>/,
    );
    const button = BUTTONS.get("btnNext");
    assert.equal(button.text, "開始遊戲");
    assert.deepEqual(button.icons, []);
    assert.ok(!/[▶►→➜➤]/.test(button.text), "開始遊戲主鍵不可含方向箭嘴");
    assert.ok(!setupHtml.includes("btn-next-arrow"));
    assert.ok(setupCss.includes(".setup-foot .btn-primary{position:relative; min-width:270px; height:76px;"));
    assert.ok(read("src/styles/buttons.css").includes('background:url("/art/ui/btn-gold.webp") center / 100% 100% no-repeat;'));
    assert.ok(app.includes('next.textContent = ok ? T("開始遊戲") : T("重試載入");'));
  });

  test("齒輪設定鍵開啟 #adminDrawer，既有 DOM 契約與藍圖素材保留", () => {
    assert.ok(app.includes('$("#btnSetupSettings").addEventListener("click", ()=> openAdminDrawer("rules"))'));
    assert.ok(app.includes('$("#teamInput").onchange = e=> setTeams('));
    assert.ok(app.includes('$("#teamMinus").onclick = ()=> setTeams(cfg.teams - 1)'));
    assert.ok(app.includes('$("#teamPlus").onclick  = ()=> setTeams(cfg.teams + 1)'));
    assert.ok(app.includes("teamVal.textContent = isEn() ? `${cfg.teams} teams` : `${cfg.teams}隊`"));
    assert.ok(app.includes('teamVal.dataset.count = String(cfg.teams)'));
    const sw = read("public/sw.js");
    for (const asset of [
      "/art/ui/btn-blue-orb.webp",
      "/art/ui/console-frame.webp",
      "/art/ui/btn-gold.webp",
      "/art/ui/btn-orb-glass.webp",
    ]) {
      assert.ok(sw.includes(`"${asset}"`), `sw.js SHELL 缺少 ${asset}`);
      assert.ok(existsSync(resolve(ROOT, "public", asset.slice(1))), `素材不存在：${asset}`);
    }
  });
});

describe("主頁與結算頁對齊綜藝棚藍圖（W137）", () => {
  const homeHtml = INDEX_HTML.slice(
    INDEX_HTML.indexOf('id="v-home"'),
    INDEX_HTML.indexOf('id="v-setup"'),
  );
  const resultHtml = INDEX_HTML.slice(
    INDEX_HTML.indexOf('id="v-result"'),
    INDEX_HTML.indexOf('id="exitSheet"'),
  );
  const homeCss = read("src/features/home/home.css");
  const resultCss = read("src/features/result/result.css");
  const app = read("src/main.ts");
  const sfx = read("src/shared/sfx.ts");

  test("首頁：金色「開始遊戲 ▶」主按鈕（btn-gold、上光、下唇陰影、呼吸動畫）", () => {
    const button = BUTTONS.get("btnEnter");
    assert.equal(button.text, "開始遊戲");
    assert.deepEqual(button.icons, ["play"]);
    assert.match(
      homeHtml,
      /<button class="btn-primary landing-go has-icon" id="btnEnter"><span class="btn-label">開始遊戲<\/span><svg[^>]*data-icon="play"/,
    );
    assert.ok(homeCss.includes("box-shadow:inset 0 3px 0 rgba(var(--white-rgb),.5), 0 7px 0 var(--gold-deep),"));
    assert.ok(homeCss.includes(".landing-go::before"));
    assert.ok(homeCss.includes("@keyframes landingBreathe"));
    assert.ok(homeCss.includes("landingBreathe 2.8s ease-in-out 1s infinite"));
    assert.ok(read("src/styles/buttons.css").includes('url("/art/ui/btn-gold.webp")'));
    assert.ok(app.includes('setButtonLabel(b, empty ? T("先設定題目") : T("開始遊戲"))'));
    assert.ok(app.includes('b.querySelector(".icon"); if(play) play.toggleAttribute("hidden", empty)'));
  });

  test("首頁：右上角第 3 顆音效圓珠鍵（orb-btn、音量／靜音 icon、同步持久狀態）", () => {
    assert.match(
      homeHtml,
      /<button type="button" class="landing-link orb-btn sound-toggle" id="btnSound" aria-label="關閉音效" title="關閉音效" aria-pressed="true">\s*<svg[^>]*data-icon="volume"/,
    );
    assert.match(homeHtml, /id="btnSound"[\s\S]*?id="btnLang"[\s\S]*?id="btnEditHome"/);
    const soundBlock = homeHtml.slice(homeHtml.indexOf('id="btnSound"'), homeHtml.indexOf('id="btnLang"'));
    assert.ok(!soundBlock.includes("btn-label"), "音效鍵應為純圖示");
    assert.ok(homeCss.includes(".home-tools .landing-link.sound-toggle{gap:0}"));
    assert.ok(homeCss.includes(".home-tools .landing-link.sound-toggle .icon{width:24px; height:24px}"));
    assert.ok(app.includes('icon(on ? "volume" : "mute")'));
    assert.ok(app.includes("refreshSoundPreference()"));
    assert.ok(app.includes('e.key !== "beasttv.tv.sound"'));
    assert.ok(sfx.includes('export const SOUND_KEY = "beasttv.tv.sound"'));
    assert.ok(sfx.includes("if (!SOUND_ON) return false;"));
    assert.ok(sfx.includes("if (!SOUND_ON || !BGM_WANT) return;"));
    assert.ok(sfx.includes("export function setSoundOn(on: boolean): boolean"));
  });

  test("首頁：底部「多人同樂 ›」玻璃小膠囊", () => {
    assert.match(homeHtml, /<p class="landing-sub tagline">多人同樂 ›<\/p>/);
    assert.ok(homeCss.includes(".landing-sub{display:inline-flex;"));
    assert.ok(homeCss.includes("backdrop-filter:blur(10px)"));
    assert.ok(!homeCss.includes(".landing-sub{display:none}"));
    assert.ok(app.includes('p.textContent = s || T("多人同樂 ›")'));
    assert.ok(app.includes('p.classList.toggle("tagline", !s)'));
  });

  test("結算頁：移除調整隊伍，只留金色「再玩一局」與玻璃藍「返回主頁」", () => {
    assert.ok(!INDEX_HTML.includes("btnAdjustTeams"));
    assert.ok(!app.includes("btnAdjustTeams"));
    assert.ok(!read("src/shared/dom.ts").includes("BTN_ADJUST_TEAMS"));
    const actions = [...resultHtml.matchAll(/<button[^>]*id="([^"]+)"[^>]*>([^<]*)<\/button>/g)]
      .map((m) => [m[1], m[2]]);
    assert.deepEqual(actions, [["btnPlayAgain", "再玩一局"], ["btnBackHome", "返回主頁"]]);
    assert.ok(!resultHtml.includes("has-icon"), "結果頁主按鈕應為乾淨文字按鈕");
    assert.ok(!resultHtml.includes('data-icon="home"'));
    assert.ok(resultCss.includes(".result-actions .btn-big{flex:0 1 250px; min-width:190px; height:72px;"));
    assert.ok(resultCss.includes("font-size:23px; font-weight:900; letter-spacing:.05em}"));
    assert.ok(!read("src/styles/buttons.css").includes("#btnBackHome{flex:0 0 68px"));
    assert.ok(!read("src/styles/responsive.css").includes("#btnBackHome{flex:0 0 54px"));
    assert.ok(read("src/features/result/result.css").includes('.result-actions .btn-glass{'));
  });

  test("結算頁：2–1–3 金銀銅圓柱頒獎台、動物站台慶祝、緞帶分數牌與第 4 名後台下小列表", () => {
    for (const file of ["podium-1st.webp", "podium-2nd.webp", "podium-3rd.webp"]) {
      assert.ok(resultCss.includes(`url("/art/ui/${file}") center bottom / contain no-repeat`), `缺少 ${file}`);
      assert.ok(existsSync(resolve(ROOT, "public/art/ui", file)), `素材不存在：${file}`);
    }
    assert.match(resultCss, /\.rank\.podium\{display:grid; grid-template-columns:1fr 1\.15fr 1fr;/);
    assert.ok(resultCss.includes('.rank.podium .rk[data-pos="2"]{grid-column:1; grid-row:1}'));
    assert.ok(resultCss.includes('.rank.podium .rk[data-pos="1"]{grid-column:2; grid-row:1}'));
    assert.ok(resultCss.includes('.rank.podium .rk[data-pos="3"]{grid-column:3; grid-row:1}'));
    assert.ok(resultCss.includes(".rank.podium .rk[data-pos=\"1\"] .rk-mascot,"));
    assert.ok(resultCss.includes('.rank.podium .rk[data-pos="4"],'));
    assert.ok(resultCss.includes("grid-column:1 / -1; width:100%; padding:8px 16px;"));
    assert.ok(app.includes('<div class="rk-mascot" aria-hidden="true">${idx < 3 ? spriteImg(t.id, idx === 0 ? "correct" : "idle") : ""}</div>'));
    assert.ok(app.includes('RES = startReveal($("#v-result"), ranked, {'));
  });
});

describe("遊戲主舞台對齊 03-play 藍圖", () => {
  const playHtml = INDEX_HTML.slice(
    INDEX_HTML.indexOf('id="v-play"'),
    INDEX_HTML.indexOf('id="v-result"'),
  );
  const playCss = read("src/features/play/play.css");
  const ringCss = read("src/shared/ui/ring.ts");

  test("移除回報問題按鈕，左上只留一顆藍底圓形返回控制", () => {
    assert.ok(!INDEX_HTML.includes('id="btnReport"'), "#btnReport 應已移除");
    assert.ok(!playHtml.includes('data-icon="flag"'), "遊戲畫面不應再嵌入 flag 圖示");
    assert.ok(!read("src/main.ts").includes("btnReport"), "app.ts 不應再查詢或綁定 #btnReport");
    assert.ok(!read("src/shared/dom.ts").includes('BTN_REPORT'), "dom.ts 不應再宣告已移除的按鈕");
    const topLeft = playHtml.match(/<div class="top-left">([\s\S]*?)<\/div>/)?.[1] ?? "";
    assert.equal((topLeft.match(/<button\b/g) ?? []).length, 1, "top-left 只可有一顆控制鍵");
    assert.match(topLeft, /id="btnExit"/);
    assert.ok(playCss.includes('url("/art/ui/btn-blue-orb.webp") center / contain no-repeat'));
    assert.ok(playCss.includes("#btnExit,\n  #btnQuitFloat{background:url(\"/art/ui/btn-blue-orb.webp\")"));
    assert.ok(playCss.includes(".icon-btn .icon{display:none}"));
    assert.ok(!playCss.includes(".icon-btn.report"));
  });

  test("共用倒數環放大並具備 60s 藍、<=15s 橘、<=5s 紅（脈動＋微震動）三段樣式", () => {
    assert.ok(ringCss.includes("export function renderRing"));
    assert.ok(ringCss.includes("export function ringState"));
    assert.ok(ringCss.includes("RING_WARN_SECONDS = 15"));
    assert.ok(ringCss.includes("RING_URGENT_SECONDS = 5"));
    assert.match(playCss, /\.ring\{--ring-color:var\(--ring-blue\); --ring-rgb:var\(--ring-blue-rgb\);/);
    assert.ok(playCss.includes("width:clamp(112px, 15vh, 140px); height:clamp(112px, 15vh, 140px);"));
    assert.ok(playCss.includes('.ring[data-ring-state="orange"]'));
    assert.ok(playCss.includes('.ring[data-ring-state="red"]'));
    assert.ok(playCss.includes(".ring::before{content:\"\"; position:absolute; inset:-13%;"));
    assert.ok(playCss.includes("background:radial-gradient(circle, rgba(var(--ring-orange-rgb),.62) 0%"));
    assert.ok(playCss.includes("background:radial-gradient(circle, rgba(var(--ring-red-rgb),.68) 0%"));
    assert.ok(playCss.includes("@keyframes ringUrgent"));
    assert.ok(playCss.includes("translate3d(1.4px,0,0)"), "紅環應包含微震動位移");
    assert.ok(playCss.includes("@keyframes ringHalo"));
    assert.ok(playCss.includes(".ring.ring-red:not(.paused)"));
    const tokens = read("src/styles/tokens.css");
    assert.ok(tokens.includes("--ring-blue:") && tokens.includes("--ring-orange:") && tokens.includes("--ring-red:"));
  });

  test("題目卡白底金框、四角微星裝飾與右下角探出吉祥物", () => {
    for (const corner of ["tl", "tr", "bl", "br"]) {
      assert.ok(playHtml.includes(`class="stage-star stage-star-${corner}"`), `缺少 ${corner} 角微星`);
    }
    assert.ok(playCss.includes("background:linear-gradient(180deg, var(--white) 0%, #FFFBF0 100%)"));
    assert.ok(playCss.includes("border:5px solid var(--gold)"));
    assert.ok(playCss.includes("inset 0 0 0 4px var(--white)"));
    assert.ok(playCss.includes("inset 0 0 0 7px rgba(var(--gold-rgb),.55)"));
    assert.ok(playCss.includes(".stage-star{position:absolute;"));
    assert.ok(playCss.includes(".stage-star-tl{top:10px; left:14px;"));
    assert.ok(playCss.includes(".stage-star-tr{top:8px; right:14px;"));
    assert.ok(playCss.includes(".stage-star-bl{bottom:8px; left:15px;"));
    assert.ok(playCss.includes(".stage-star-br{bottom:10px; right:16px;"));
    assert.ok(playCss.includes(".stage-mascot{position:absolute; right:clamp(-34px, -2.4vw, -14px); bottom:clamp(-36px, -3.4vh, -20px);"));
    assert.ok(playCss.includes("width:clamp(112px, 22vh, 208px); height:clamp(112px, 22vh, 208px);"));
    assert.ok(playCss.includes("z-index:4"), "吉祥物應疊在題卡上探出");
  });

  test("三顆糖果判定鍵具半透明玻璃底座與明顯 Pressed 下沉回饋，保留角標", () => {
    assert.ok(playCss.includes(".flash-hud .key::before{content:\"\"; position:absolute; z-index:-1;"));
    assert.ok(playCss.includes("background:linear-gradient(180deg, rgba(var(--white-rgb),.30) 0%"));
    assert.ok(playCss.includes("backdrop-filter:blur(8px)"));
    assert.ok(playCss.includes(".flash-hud .key:active,\n  .flash-hud .key.pressed{transform:translateY(7px) scale(.955);"));
    assert.ok(playCss.includes("filter:brightness(.90) saturate(1.06)"));
    assert.ok(playCss.includes(".flash-hud .key.pressed::before"));
    assert.ok(playCss.includes(".flash-hud .key::after{content:attr(data-badge); position:absolute; top:9px; right:12px;"));
    assert.ok(playCss.includes(".flash-hud:not(.bad-foul) .key-foul::after"));
    assert.ok(playCss.includes('.flash-hud .key[data-badge=""]::after'));
    assert.ok(read("src/main.ts").includes('judgeBtn.classList.add("pressed")'));
    assert.ok(read("src/main.ts").includes('from "./shared/ui/ring.ts"'));
    assert.ok(read("src/main.ts").includes("renderRing(ring, {"));
  });
});

describe("圖示化相關 i18n 與 app.ts 動態更新", () => {
  test("i18n 保留／補齊圖示按鍵會用到的翻譯", () => {
    const expected = {
      再玩: "Play again",
      再玩一局: "Play again",
      下一步: "Next",
      切換語言: "Switch language",
      關閉音效: "Turn sound off",
      開啟音效: "Turn sound on",
      "多人同樂 ›": "Play together ›",
      返回主頁: "Back to home",
      關閉: "Close",
      還原預設: "Reset to default",
      複製連結: "Copy link",
      已複製: "Copied",
      上一步: "Back",
      "上一步（Esc）": "Back (Esc)",
      暫停: "Pause",
      "暫停（Esc）": "Pause (Esc)",
      "繼續（Esc）": "Continue (Esc)",
      退出遊戲: "Exit game",
      回報問題: "Report",
      "回報問題（空白題目等）": "Report a problem (blank question etc.)",
    };
    for (const [key, value] of Object.entries(expected)) {
      assert.equal(EN[key], value, `EN["${key}"] 不符`);
    }
  });

  test("app.ts 以 icons.ts 產生動態圖示，不再寫死 ▶／↺ glyph", () => {
    const app = read("src/main.ts");
    assert.ok(app.includes('from "./shared/icons.ts"'));
    assert.ok(app.includes('el.innerHTML = icon("play")'));
    assert.ok(app.includes('icon(copied ? "check" : "link")'));
    assert.ok(app.includes("setButtonLabel"));
    assert.ok(app.includes("b.dataset.badge = inf ?"), "跳過次數應寫入 data-badge 角標");
    assert.ok(!app.includes('setButtonLabel(b, skipText)'), "跳過鍵不應再把次數寫成中央文字");
    assert.ok(app.includes("function syncTeamPresets"), "隊伍數 preset 應同步 aria-pressed 與雙語文字");
    assert.ok(app.includes('$$(".team-preset").forEach'), "隊伍數 preset 應綁定點擊事件");
    assert.ok(app.includes('b.innerHTML = icon(on ? "volume" : "mute")'), "音效鍵應以 icon() 切換音量／靜音");
    assert.ok(app.includes("function paintSoundButton"), "音效鍵狀態由 paintSoundButton 同步");
    assert.ok(!app.includes("▶"));
    assert.ok(!app.includes("↺"));
    assert.ok(!app.includes('textContent = "English"'));
  });
});

describe("全屏管理抽屜遊戲規則分頁對齊 07-admin-rules 藍圖（W140）", () => {
  const adminHtml = INDEX_HTML.slice(
    INDEX_HTML.lastIndexOf('<!-- ========== 全屏管理抽屜', INDEX_HTML.indexOf('id="adminDrawer"')),
    INDEX_HTML.indexOf('id="gate"'),
  );
  const setupCss = read("src/features/setup/setup.css");
  const mainTs = read("src/main.ts");

  test("外框：藍金金屬框玻璃面板、標題、綠色 ✓ 已儲存膠囊與圓珠關閉鍵", () => {
    assert.ok(adminHtml.includes('class="admin-drawer" id="adminDrawer"'));
    assert.ok(adminHtml.includes('<div class="admin-panel">'));
    assert.ok(adminHtml.includes('<h2 class="admin-title" id="adminTitle">設定</h2>'));
    assert.match(adminHtml, /<span class="admin-state ok on" id="adminState" aria-live="polite">已儲存<\/span>/);
    assert.ok(adminHtml.includes('id="adminClose"'));
    assert.match(adminHtml, /id="adminClose"[\s\S]*?data-icon="close"/);
    assert.ok(setupCss.includes("width:min(620px, 100%); height:min(720px, calc(100dvh - 28px))"));
    assert.ok(setupCss.includes("border:2.5px solid var(--gold-edge)"));
    assert.ok(setupCss.includes("0 0 0 5px rgba(var(--ring-blue-rgb),.58)"));
    assert.ok(setupCss.includes(".admin-panel::before"));
    assert.ok(setupCss.includes(".admin-panel::after"));
    assert.ok(setupCss.includes(".admin-state.ok::before{content:\"✓\""));
    assert.ok(mainTs.includes('if(!ADMIN_SAVING && !ADMIN_DIRTY) setAdminState(T("已儲存"), "ok");'));
  });

  test("三段分頁玻璃膠囊（選中金色發光）＋摘要膠囊即時更新", () => {
    const tabs = [...adminHtml.matchAll(
      /<button type="button" class="admin-tab[^"]*" data-admin-tab="([^"]+)"[^>]*aria-selected="(true|false)">([^<]+)<\/button>/g,
    )].map((m) => [m[1], m[2], m[3]]);
    assert.deepEqual(tabs, [
      ["bank", "true", "題庫"],
      ["rules", "false", "遊戲規則"],
      ["brand", "false", "品牌與帳號"],
    ]);
    assert.ok(setupCss.includes(".admin-tab.cur{color:var(--gold-ink); padding-bottom:3px;"));
    assert.ok(setupCss.includes("background:linear-gradient(180deg, var(--gold-cream) 0%, var(--gold-button) 34%, var(--gold-bright) 100%);"));
    assert.ok(setupCss.includes(".admin-tab.cur::before,"));
    assert.ok(adminHtml.includes('id="roundSum"'));
    assert.ok(adminHtml.includes('id="rulesEstTime"'));
    assert.ok(mainTs.includes('const sum = $("#roundSum");'));
    assert.match(mainTs, /sum\.textContent = (?:en|isEn\(\))[\s\S]*?teams ×[\s\S]*?回合 = 共/);
    assert.ok(setupCss.includes("#adminTabRules .round-sum-pill{min-height:30px;"));
    assert.ok(setupCss.includes("#adminTabRules .rules-est-time{min-height:30px;"));
  });

  test("雙欄大卡片：藍色立體 −／+ 圓鈕、超大回合數、大字 90 秒與金色膠囊選項", () => {
    for (const id of ["rpMinus", "rpPlus", "rpInput", "secInput"]) {
      assert.ok(adminHtml.includes(`id="${id}"`), `index.html 缺少 #${id}`);
    }
    assert.deepEqual(
      [...adminHtml.matchAll(/<button type="button" data-sec="(\d+)">/g)].map((m) => m[1]),
      ["30", "60", "90", "120"],
    );
    assert.ok(setupCss.includes("#adminTabRules .rules-sheet-grid{grid-template-columns:1fr 1fr; gap:12px; align-items:stretch; margin-top:8px}"));
    assert.ok(setupCss.includes("var(--blue-fill) 46%, var(--blue-fill-press) 100%"));
    assert.ok(setupCss.includes("box-shadow:0 4px 0 var(--blue-lip), 0 6px 12px rgba(var(--shadow-deep-rgb),.40), inset 0 2px 0 rgba(var(--white-rgb),.45);"));
    assert.ok(setupCss.includes("#adminTabRules #rpInput{width:1.4ch; font-size:clamp(40px, 5.8vh, 52px);"));
    assert.ok(setupCss.includes("#adminTabRules .rules-sec-compact input{width:2.9ch; font-size:clamp(38px, 5.4vh, 48px);"));
    assert.ok(setupCss.includes('#adminTabRules .chips button[aria-pressed="true"]{color:var(--gold-ink);'));
  });

  test("規則開關列表卡：可跳過／子項每回合可跳 − 3 +／跳過扣分／犯規扣分", () => {
    for (const id of ["ruleSkip", "ruleSkipPen", "ruleFoulPen", "swSkip", "swSkipPen", "swFoulPen", "scMinus", "scVal", "scPlus"]) {
      assert.ok(adminHtml.includes(`id="${id}"`), `index.html 缺少 #${id}`);
    }
    assert.ok(adminHtml.includes('id="ruleSkipCap"'));
    assert.match(adminHtml, /<div class="rule sub" id="ruleSkipCap">/);
    for (const id of ["swSkip", "swSkipPen", "swFoulPen"]) {
      assert.match(adminHtml, new RegExp(`id="${id}" role="switch"`));
    }
    assert.ok(setupCss.includes("#adminTabRules .rules{display:flex; flex-direction:column;"));
    assert.ok(setupCss.includes("#adminTabRules .rule.sub .rule-txt span{display:block;"));
    assert.ok(setupCss.includes('#adminTabRules .switch[aria-checked="true"]{'));
    assert.ok(setupCss.includes("0 0 12px rgba(46,224,110,.32)"));
  });

  test("底部可摺疊鍵盤快捷鍵：▸ 摘要列與展開內容完整", () => {
    assert.ok(adminHtml.includes('<details class="key-details">'));
    assert.ok(adminHtml.includes('<summary class="key-summary">鍵盤快捷鍵（選填）</summary>'));
    assert.ok(adminHtml.includes('id="keyRows"'));
    assert.ok(adminHtml.includes('id="keysReset"'));
    assert.ok(setupCss.includes('#adminTabRules .key-summary::before{content:"▸";'));
    assert.ok(setupCss.includes("#adminTabRules .key-details[open] .key-summary::before{transform:rotate(90deg)}"));
    assert.ok(!setupCss.includes("#adminTabRules .key-details{width:100%; margin-top:0; padding:0; overflow:hidden;"));
  });

  test("既有管理抽屜 DOM id、規則事件與自動儲存保持完整", () => {
    for (const id of [
      "adminDrawer", "adminTitle", "adminState", "adminClose", "adminGate", "authForm",
      "adminBody", "adminTabBank", "adminTabRules", "adminTabBrand", "roundSum", "rulesEstTime",
      "rpMinus", "rpInput", "rpPlus", "secInput", "secChips", "swSkip", "scMinus", "scVal",
      "scPlus", "swSkipPen", "swFoulPen", "keyRows", "keysReset", "adminText", "adminMeta",
    ]) {
      assert.ok(INDEX_HTML.includes(`id="${id}"`), `index.html 缺少 #${id}`);
    }
    for (const marker of [
      'openAdminDrawer("bank")',
      "closeAdminDrawer",
      "switchAdminTab(tab)",
      "scheduleAdminSave()",
      'setAdminState(T("已儲存"), "ok")',
    ]) {
      assert.ok(mainTs.includes(marker), `src/main.ts 缺少 ${marker}`);
    }
  });
});
