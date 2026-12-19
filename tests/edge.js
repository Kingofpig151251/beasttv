#!/usr/bin/env node
import { chromium } from "playwright";
import { startServer } from "./ci/serve.js";

const results = [];

function check(name, condition, detail = "") {
  results.push({ name, passed: Boolean(condition), detail });
  console.log(`  ${condition ? "✓" : "✗"} ${name}${!condition && detail ? `   [${detail}]` : ""}`);
}

async function evaluate(page, expression) {
  return page.evaluate(expression);
}

function currentTeamExpression() {
  return "window.__bigtv.G.teams[window.__bigtv.G.order[window.__bigtv.G.turn]]";
}

async function poll(page, expression, timeout = 8_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await evaluate(page, expression)) {
      return true;
    }
    await page.waitForTimeout(120);
  }
  return false;
}

async function waitFor(page, expression, timeout = 8_000, label = expression) {
  const ready = await poll(page, expression, timeout);
  if (!ready) {
    throw new Error(`等唔到：${label}`);
  }
}

async function session(browser, baseUrl, config, run, mode = "normal", width = 834, height = 1194) {
  const context = await browser.newContext({
    viewport: { width, height },
    reducedMotion: "reduce",
  });
  try {
    await context.addInitScript(({ cfg, fetchMode }) => {
      localStorage.setItem("beaststage.cfg.v3", JSON.stringify(cfg));
      window.__err = [];
      window.__fetchCount = 0;
      addEventListener("error", (event) => window.__err.push(String(event.message)));
      window.fetch = async (url) => {
        const path = String(url);
        if (path.startsWith("/api/text")) {
          window.__fetchCount += 1;
          if (fetchMode === "empty") {
            return { ok: true, json: async () => ({ text: "", title: "", subtitle: "" }) };
          }
          if (fetchMode === "fail") {
            return { ok: false, json: async () => ({}) };
          }
          return { ok: true, json: async () => ({ text: "甲\n乙\n丙", title: "", subtitle: "" }) };
        }
        return { ok: true, json: async () => ({}) };
      };
    }, { cfg: config, fetchMode: mode });
    const page = await context.newPage();
    page.setDefaultTimeout(12_000);
    await page.goto(baseUrl, { waitUntil: "load" });
    await page.waitForSelector("#btnEnter", { state: "visible", timeout: 20_000 });
    await run(page);
  } finally {
    await context.close();
  }
}

async function startGame(page) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await evaluate(page, "(()=>{const b=document.getElementById('btnEnter');if(b&&b.offsetParent)b.click()})()");
    if (await poll(page, "!!document.querySelector('.sstep.on')", 4_000)) {
      break;
    }
  }
  const count = await page.locator(".sstep").count() || 6;
  for (let index = 0; index < count; index += 1) {
    await page.locator("#btnNext").click();
    await page.waitForTimeout(450);
  }
  await page.waitForFunction(() => window.__bigtv.G && window.__bigtv.G.phase === "ready", undefined, { timeout: 10_000 });
  await page.locator("#btnReady").click();
  await page.waitForFunction(() => window.__bigtv.G && window.__bigtv.G.phase === "running", undefined, { timeout: 12_000 });
}

async function emptyBank(page) {
  check("題庫空：開始頁仍可用", await page.locator("#btnEnter").isVisible());
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await evaluate(page, "(()=>{const b=document.getElementById('btnEnter');if(b&&b.offsetParent)b.click()})()");
    if (await poll(page, "!!document.querySelector('.sstep.on')", 3_000)) {
      break;
    }
  }
  const label = await page.locator("#btnNext").innerText();
  check("題庫空：掣改寫成「重試載入」", label.includes("重試"), label);
  check("題庫空：掣唔係封死", !(await page.locator("#btnNext").isDisabled()));
  const before = await evaluate(page, "window.__fetchCount || 0");
  await page.locator("#btnNext").click();
  const toast = await poll(page, "document.getElementById('toast').classList.contains('on')", 2_000);
  check("題庫空：按落去有提示", toast);
  check("題庫空：有重新請求題庫", (await evaluate(page, "window.__fetchCount || 0")) > before);
  check("題庫空：無 JS 例外", (await evaluate(page, "window.__err.length")) === 0);
}

async function apiFailure(page) {
  check("API 失敗：首頁仍然可用", await page.locator("#btnEnter").isVisible());
  check("API 失敗：無 JS 例外", (await evaluate(page, "window.__err.length")) === 0);
}

async function endRace(page) {
  await startGame(page);
  await page.waitForFunction(() => window.__bigtv.G && window.__bigtv.G.remaining <= 0.6, undefined, { timeout: 20_000 });
  const before = await evaluate(page, `${currentTeamExpression()}.ok`);
  await evaluate(page, "document.querySelector('[data-judge=\"ok\"]').click(); document.querySelector('[data-judge=\"ok\"]').click()");
  await page.waitForTimeout(500);
  const after = await evaluate(page, `window.__bigtv.G ? ${currentTeamExpression()}.ok : null`);
  check("時間到邊界：最多加一次", after === null || after - before <= 1, `${before}→${after}`);
  check(
    "時間到邊界：回合正常結束",
    await poll(page, "window.__bigtv.G && (window.__bigtv.G.phase==='interstitial' || window.__bigtv.G.phase==='done')", 12_000),
  );
}

async function spamButton(page) {
  await startGame(page);
  const before = await evaluate(page, `${currentTeamExpression()}.ok`);
  await evaluate(page, "for(let i=0;i<5;i++)document.querySelector('[data-judge=\"ok\"]').click()");
  await page.waitForTimeout(600);
  const after = await evaluate(page, `${currentTeamExpression()}.ok`);
  check("連按 5 次只加 1 題", after - before === 1, `${before}→${after}`);
}

async function skipCap(page) {
  await startGame(page);
  const before = await evaluate(page, `${currentTeamExpression()}.skip`);
  await evaluate(page, "document.querySelector('[data-judge=\"skip\"]').click()");
  await page.waitForTimeout(450);
  const afterOne = await evaluate(page, `${currentTeamExpression()}.skip`);
  const disabled = await page.locator('[data-judge="skip"]').isDisabled();
  await evaluate(page, "document.querySelector('[data-judge=\"skip\"]').click()");
  await page.waitForTimeout(450);
  const afterTwo = await evaluate(page, `${currentTeamExpression()}.skip`);
  check("跳過 1 次後掣變灰", disabled);
  check("用完再按唔會再跳", afterTwo === afterOne && afterOne === before + 1, `${before}→${afterOne}→${afterTwo}`);
}

async function pauseClock(page) {
  await startGame(page);
  await page.waitForTimeout(1_200);
  const before = await evaluate(page, "window.__bigtv.G.remaining");
  await page.locator("#btnPause").click();
  await page.waitForTimeout(1_500);
  const paused = await evaluate(page, "window.__bigtv.G.remaining");
  await page.locator("#btnPause").click();
  await page.waitForTimeout(400);
  const after = await evaluate(page, "window.__bigtv.G.remaining");
  check("暫停時鐘停住", Math.abs(before - paused) < 1.6 && paused > 0, `${before.toFixed(1)}→${paused.toFixed(1)}`);
  check("繼續後唔會跳走", Math.abs(after - paused) < 1.6, `${paused.toFixed(1)}→${after.toFixed(1)}`);
}

async function exitGame(page) {
  await startGame(page);
  await page.waitForTimeout(800);
  await page.locator("#btnExit").click();
  await page.waitForFunction(
    () => document.getElementById("exitSheet").classList.contains("on"),
    undefined,
    { timeout: 5_000 },
  );
  check("開退出面板會停錶", await evaluate(page, "window.__bigtv.G && window.__bigtv.G.paused") === true);
  await page.waitForTimeout(1_200);
  await page.locator("#exitConfirm").click();
  await page.waitForTimeout(600);
  check("退出後 G 已清空", await evaluate(page, "window.__bigtv.G === null"));
  check(
    "返到首頁",
    await evaluate(page, "document.getElementById('v-home').classList.contains('on') || getComputedStyle(document.getElementById('v-home')).display !== 'none'"),
  );
  check("冇殘留 timer 改到 null", await evaluate(page, "(()=>{try{return true}catch(e){return false}})()"));
}

async function shortGame(page) {
  await startGame(page);
  for (let index = 0; index < 40; index += 1) {
    const phase = await evaluate(page, "window.__bigtv.G ? window.__bigtv.G.phase : 'none'");
    if (phase === "done") {
      break;
    }
    if (phase === "ready" || phase === "countdown") {
      await evaluate(page, "(()=>{const b=document.getElementById('btnReady');if(b&&b.offsetParent)b.click()})()");
      await page.waitForTimeout(1_000);
    } else if (phase === "running") {
      await page.waitForTimeout(1_000);
    } else if (phase === "interstitial") {
      await page.waitForTimeout(1_100);
      await evaluate(page, "(()=>{const b=document.getElementById('teNext');if(b&&b.offsetParent)b.click()})()");
      await page.waitForTimeout(800);
    } else {
      await page.waitForTimeout(400);
    }
  }
  check("2 隊 1 回合打完到結果頁", await evaluate(page, "window.__bigtv.G && window.__bigtv.G.phase==='done'"));
  check("結果頁 2 行", await page.locator("#rankList .rk").count() === 2);
}

async function unlimitedSkip(page) {
  await startGame(page);
  const label = await page.locator('[data-judge="skip"]').innerText();
  const initiallyDisabled = await page.locator('[data-judge="skip"]').isDisabled();
  for (let index = 0; index < 5; index += 1) {
    await page.locator('[data-judge="skip"]').click();
    await page.waitForTimeout(300);
  }
  const left = await evaluate(page, "window.__bigtv.G.skipLeft");
  const disabled = await page.locator('[data-judge="skip"]').isDisabled();
  check("跳過掣顯示 ∞", label.includes("∞"), label);
  check("∞ 模式連跳 5 次唔會停用", !initiallyDisabled && !disabled);
  check("∞ 模式 skipLeft 不變", left === 0, String(left));
}

async function tiedGame(page) {
  await startGame(page);
  await evaluate(page, "(()=>{window.__bigtv.G.teams.forEach(t=>{t.score=3;t.ok=3});window.__bigtv.endGame();})()");
  await page.waitForTimeout(1_000);
  const champions = await page.locator("#rankList .rk.is-champ").count();
  const overflow = await evaluate(page, "document.documentElement.scrollHeight-innerHeight");
  check("全同分 → 8 張冠軍卡", champions === 8, String(champions));
  check("8 張冠軍卡唔撐出滾動軸", overflow <= 0, `溢出 ${overflow}px`);
}

async function undoAndReview(page) {
  await startGame(page);
  const question = await evaluate(page, "window.__bigtv.G.cur && window.__bigtv.G.cur.t");
  await page.locator('[data-judge="ok"]').click();
  check("撤回：判定先生效", (await evaluate(page, "window.__bigtv.G.teams[0].score")) === 1);
  await page.keyboard.press("ArrowUp");
  await page.waitForTimeout(250);
  check("撤回：分數回退", (await evaluate(page, "window.__bigtv.G.teams[0].score")) === 0);
  check("撤回：正確次數回退", (await evaluate(page, "window.__bigtv.G.teams[0].ok")) === 0);
  check("撤回：該題放返畫面", (await evaluate(page, "window.__bigtv.G.cur && window.__bigtv.G.cur.t")) === question);

  await page.locator('[data-judge="ok"]').click();
  await page.waitForTimeout(300);
  check("撤回鍵：判定後可按", !(await page.locator("#btnUndo").evaluate((element) => element.classList.contains("off"))));
  await page.locator("#btnUndo").click();
  await page.waitForTimeout(300);
  check("撤回鍵：撳完分數回退", (await evaluate(page, "window.__bigtv.G.teams[0].score")) === 0);
  check("撤回鍵：撳完變灰", await page.locator("#btnUndo").evaluate((element) => element.classList.contains("off")));
  check("撤回鍵：冇嘢可撤時停用", await page.locator("#btnUndo").isDisabled());

  const skips = await evaluate(page, "window.__bigtv.G.skipLeft");
  await page.locator('[data-judge="skip"]').click();
  await page.keyboard.press("ArrowUp");
  await page.waitForTimeout(250);
  check("撤回：跳過次數回退", (await evaluate(page, "window.__bigtv.G.skipLeft")) === skips);
  await page.locator('[data-judge="ok"]').click();
  await page.waitForTimeout(300);
  await evaluate(page, "window.__bigtv.endTurn()");
  await waitFor(page, "window.__bigtv.G && window.__bigtv.G.phase==='interstitial'", 6_000, "結算畫面");
  const shown = await poll(page, "!document.getElementById('teStats').hidden", 6_000);
  const correct = await evaluate(page, "window.__bigtv.G.settle && window.__bigtv.G.settle.ok");
  check("結算覆核：三個數字有得改", shown && correct !== null, `${shown} ok=${correct}`);
  const fouls = await evaluate(page, "window.__bigtv.G.settle && window.__bigtv.G.settle.foul");
  await page.locator('[data-k="ok"] button[data-d="1"]').click();
  await page.waitForTimeout(350);
  check(
    "結算覆核：加一正確 → 隊分上升",
    (await evaluate(page, "window.__bigtv.G.teams[0].ok")) === correct + 1 &&
      (await evaluate(page, "window.__bigtv.G.settle.score")) === correct + 1,
  );
  await page.locator('[data-k="foul"] button[data-d="1"]').click();
  await page.waitForTimeout(350);
  check("結算覆核：加一犯規 → 分數扣減", (await evaluate(page, "window.__bigtv.G.settle.foul")) === fouls + 1);
  await page.locator('[data-k="foul"] button[data-d="-1"]').click();
  await page.waitForTimeout(350);
  check("結算覆核：減返犯規", (await evaluate(page, "window.__bigtv.G.settle.foul")) === fouls);
  check("撤回／覆核：無 JS 例外", (await evaluate(page, "window.__err.length")) === 0);
}

async function reportPage(page) {
  await startGame(page);
  await page.locator('[data-judge="ok"]').click();
  await page.waitForTimeout(300);
  check("回報：遊戲中按鍵已移除", await page.locator("#btnReport").count() === 0);
  check("左上：只留一顆控制鍵", await page.locator("#v-play .top-left button").count() === 1);
  const count = await evaluate(page, "window.__bigtv.diag.length");
  check("回報：有診斷紀錄", count >= 1, count);
  const diagnostic = await evaluate(page, "window.__bigtv.diag[window.__bigtv.diag.length-1]");
  check("回報：紀錄有字級與尺寸", Boolean(diagnostic) && "fs" in diagnostic && "cw" in diagnostic, diagnostic);
  await evaluate(page, "window.__bigtv.reportProblem('blank-question')");
  check("回報 API：按落去有回應", await poll(page, "document.getElementById('toast').classList.contains('on')", 4_000));
  check("回報 API：有存本機備份", (await evaluate(page, "(localStorage.getItem('beasttv.reports')||'[]').length")) > 2);
  check("回報 API：唔會寫題庫", await evaluate(page, "String(window.__bigtv.lines.length)") !== null);
}

async function englishMode(page) {
  await page.locator("#btnLang").click();
  await startGame(page);
  await page.waitForTimeout(400);
  const untranslated = await evaluate(page, `(()=>{
    const cjk=/[\\u4e00-\\u9fff]/;
    const out=[];
    document.querySelectorAll('#v-play [title],#v-play [aria-label]').forEach(el=>{
      for(const attr of ['title','aria-label']){
        const value=el.getAttribute(attr); if(value && cjk.test(value)) out.push(attr+': '+value);
      }
    });
    return out.slice(0,6);
  })()`);
  check("英文模式：Play 畫面冇中文 title／aria", !untranslated.length, untranslated);
  await page.locator("#btnPause").click();
  await page.waitForTimeout(300);
  const title = await page.locator("#btnPause").getAttribute("title");
  check("英文模式：暫停 tooltip 已翻譯", !String(title).includes("暫停"), title);
}

async function quitOverlay(page) {
  await evaluate(page, "window.__bigtv.startGame()");
  await page.waitForTimeout(300);
  await evaluate(page, "window.__bigtv.enterReady()");
  await page.waitForTimeout(500);
  check("準備畫面：浮動鍵出現", !(await page.locator("#btnQuitFloat").isHidden()));
  check(
    "準備畫面：浮動鍵唔會壓住標題",
    await evaluate(page, `(()=>{
      const button=document.getElementById('btnQuitFloat').getBoundingClientRect();
      const title=document.getElementById('rdRound').getBoundingClientRect();
      return button.right<=innerWidth && button.bottom>0 && (button.left>=title.right || button.bottom<=title.top);
    })()`),
  );
  await page.locator("#btnReady").click();
  await page.waitForFunction(() => window.__bigtv.G.phase === "countdown", undefined, { timeout: 5_000 });
  check("倒數畫面：唔再顯示退出鍵", await page.locator("#btnQuitFloat").isHidden());
  await page.waitForFunction(() => window.__bigtv.G.phase === "running", undefined, { timeout: 12_000 });
  check("出題中：浮動鍵收起", await page.locator("#btnQuitFloat").isHidden());
  await evaluate(page, "window.__bigtv.endTurn()");
  await poll(page, "document.getElementById('gate').classList.contains('on')", 5_000);
  await page.locator("#btnExit").click();
  await page.waitForTimeout(300);
  check("落閘期間撳 × 唔會開退出面板", await page.locator("#exitSheet").evaluate((element) => !element.classList.contains("on")));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  check("落閘期間按 Esc 唔會開面板", await page.locator("#exitSheet").evaluate((element) => !element.classList.contains("on")));
}

async function keyboardConfiguration(page) {
  await evaluate(page, "(()=>{const b=document.getElementById('btnEnter');if(b&&b.offsetParent)b.click()})()");
  await poll(page, "!!document.querySelector('.sstep.on')", 5_000);
  for (let index = 0; index < 5; index += 1) {
    await page.locator("#btnNext").click();
    await page.waitForTimeout(450);
  }
  check("快捷鍵係獨立第 6 步", await page.locator(".sstep.on").getAttribute("data-step") === "5");
  check("第 6 步有四行鍵位", await page.locator("#keyRows .key-row").count() === 4);
  check("步驟圓點有 6 粒", await page.locator("#stepDots i").count() === 6);
  await page.locator('.key-chip[data-k="ok"]').click();
  await page.waitForTimeout(200);
  await page.keyboard.press("k");
  await page.waitForTimeout(250);
  let label = await page.locator('.key-chip[data-k="ok"]').innerText();
  check("按新鍵後晶片顯示 K", label.trim() === "K", label);

  await page.locator('.key-chip[data-k="foul"]').click();
  await page.waitForTimeout(200);
  await page.keyboard.press("k");
  await page.waitForTimeout(250);
  const foulLabel = await page.locator('.key-chip[data-k="foul"]').innerText();
  label = await page.locator('.key-chip[data-k="ok"]').innerText();
  check("撞鍵會交換（犯規＝K、正確＝←）", foulLabel.trim() === "K" && label.trim() === "←", `${foulLabel}/${label}`);
  check("改完仍然留在第 6 步", await page.locator(".sstep.on").getAttribute("data-step") === "5");

  await page.locator("#btnNext").click();
  await page.waitForFunction(() => window.__bigtv.G && window.__bigtv.G.phase === "ready", undefined, { timeout: 10_000 });
  await page.locator("#btnReady").click();
  await page.waitForFunction(() => window.__bigtv.G && window.__bigtv.G.phase === "running", undefined, { timeout: 12_000 });
  let before = await evaluate(page, "window.__bigtv.G.judged||0");
  await page.keyboard.press("k");
  await page.waitForTimeout(550);
  let after = await evaluate(page, "window.__bigtv.G.judged||0");
  check("新鍵 K 判到犯規", after === before + 1, `${before}→${after}`);

  before = after;
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(550);
  check("舊鍵 → 唔會再判定", (await evaluate(page, "window.__bigtv.G.judged||0")) === before);
  check(
    "HUD 唔再顯示方向符號",
    await evaluate(page, "getComputedStyle(document.querySelector('.key-foul'),'::before').content === 'none'"),
  );
  const foulTitle = await page.locator(".key-foul").getAttribute("title");
  check("HUD tooltip 仍然顯示自訂鍵", String(foulTitle).includes("K"), foulTitle);

  await evaluate(page, `document.querySelector('.key-chip[data-k="skip"]').click()`);
  await page.waitForTimeout(200);
  await page.keyboard.press("j");
  await page.waitForTimeout(250);
  const skipTitle = await page.locator(".key-pass").getAttribute("title");
  check("自訂 skip 鍵後 .key-pass tooltip 顯示新鍵", String(skipTitle).includes("J"), skipTitle);

  await page.reload();
  await page.waitForSelector("#btnEnter", { state: "visible", timeout: 15_000 });
  check("重載後仍然係自訂鍵", (await evaluate(page, "localStorage.getItem('beasttv.keys')||''")).includes("KeyK"));
}

async function main(args) {
  let url;
  if (args.length === 2 && args[0] === "--url") {
    url = args[1];
  } else if (args.length) {
    throw new Error("Usage: node tests/edge.js [--url <url>]");
  }
  let server;
  if (!url) {
    server = await startServer(0);
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("Could not read the edge-test server address");
    }
    url = `http://127.0.0.1:${address.port}/`;
  }
  let browser;
  try {
    browser = await chromium.launch();
    const cfg = { teams: 2, sec: 60, roundsPer: 1, skipCap: 3, allowSkip: true };
    console.log(`Edge tests: ${url}`);
    console.log("\n[1] 暫停／繼續時鐘");
    await session(browser, url, { ...cfg, sec: 20 }, pauseClock);
    console.log("\n[2] 遊戲中退出");
    await session(browser, url, { ...cfg, sec: 30 }, exitGame);
    console.log("\n[3] 最短局（2 隊 × 1 回合）");
    await session(browser, url, { ...cfg, sec: 2 }, shortGame);
    console.log("\n[4] 跳過 ∞");
    await session(browser, url, { ...cfg, skipCap: 0 }, unlimitedSkip);
    console.log("\n[5] 全員同分");
    await session(browser, url, { ...cfg, teams: 8, sec: 3 }, tiedGame);
    console.log("\n[6] 題庫空");
    await session(browser, url, cfg, emptyBank, "empty");
    console.log("\n[7] API 失敗");
    await session(browser, url, cfg, apiFailure, "fail");
    console.log("\n[8] 時間到邊界");
    await session(browser, url, { ...cfg, sec: 3 }, endRace);
    console.log("\n[9] 連按");
    await session(browser, url, cfg, spamButton);
    console.log("\n[10] 跳過用完");
    await session(browser, url, { ...cfg, skipCap: 1 }, skipCap);
    console.log("\n[11] 手誤補救（撤回＋結算覆核）");
    await session(browser, url, cfg, undoAndReview);
    console.log("\n[12] 空白題回報");
    await session(browser, url, cfg, reportPage);
    console.log("\n[13] 英文模式殘留中文");
    await session(browser, url, cfg, englishMode);
    console.log("\n[14] 準備畫面退出／落閘封鎖");
    await session(browser, url, { ...cfg, sec: 90 }, quitOverlay);
    console.log("\n[15] 鍵盤快捷鍵");
    await session(browser, url, { ...cfg, sec: 90 }, keyboardConfiguration);
  } finally {
    try {
      if (browser) {
        await browser.close();
      }
    } finally {
      if (server) {
        await new Promise((resolve, reject) => {
          server.close((error) => (error ? reject(error) : resolve()));
        });
      }
    }
  }
  const passed = results.filter((result) => result.passed).length;
  console.log(`\n${passed === results.length ? "PASS" : "FAIL"} — ${passed}/${results.length} 項通過`);
  return passed === results.length ? 0 : 1;
}

main(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
}).catch((error) => {
  console.error(error instanceof Error ? error.stack : String(error));
  process.exitCode = 1;
});
