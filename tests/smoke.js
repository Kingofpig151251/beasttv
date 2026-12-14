#!/usr/bin/env node
import { chromium } from "playwright";
import { startServer } from "./ci/serve.js";

const results = [];

function check(name, condition, detail = "") {
  results.push({ name, passed: Boolean(condition), detail });
  console.log(`  ${condition ? "✓" : "✗"} ${name}${!condition && detail ? `   [${detail}]` : ""}`);
}

async function main(args) {
  let url;
  let headed = false;
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === "--url") {
      url = args[index + 1];
      index += 1;
    } else if (args[index] === "--headed") {
      headed = true;
    } else {
      throw new Error("Usage: node tests/smoke.js [--url <url>] [--headed]");
    }
  }

  let server;
  if (!url) {
    server = await startServer(0);
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("Could not read the smoke server address");
    }
    url = `http://127.0.0.1:${address.port}/`;
  }

  let browser;
  try {
    browser = await chromium.launch({ headless: !headed });
    const context = await browser.newContext({
      viewport: { width: 834, height: 1194 },
      reducedMotion: "reduce",
    });
    await context.addInitScript(() => {
      localStorage.setItem("beaststage.cfg.v3", JSON.stringify({
        teams: 8,
        sec: 3,
        allowSkip: true,
        skipPenalty: true,
        foulPenalty: true,
        roundsPer: 1,
        skipCap: 2,
      }));
      window.fetch = async (input) => {
        if (String(input).startsWith("/api/text")) {
          return {
            ok: true,
            json: async () => ({ text: "甲\n乙\n丙\n丁", title: "", subtitle: "" }),
          };
        }
        return { ok: true, json: async () => ({}) };
      };
      window.__err = [];
      addEventListener("error", (event) => window.__err.push(String(event.message)));
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    await page.goto(url, { waitUntil: "load" });
    await page.waitForSelector("#btnEnter", { state: "visible", timeout: 15_000 });

    console.log("\n[1] 首頁");
    check("8 隻動物有渲染", await page.locator(".beast").count() === 8);
    await page.waitForFunction(
      () => [...document.querySelectorAll(".beast img")].every((image) => image.complete && image.naturalWidth > 0),
      undefined,
      { timeout: 12_000 },
    );
    check("動物圖全部載入", true);
    check("標題非空", Boolean((await page.locator(".landing-title").innerText()).trim()));

    console.log("\n[2] 設定六步");
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await page.locator("#btnEnter").click();
      if (await page.locator(".sstep.on").count()) {
        break;
      }
    }
    const stepCount = await page.locator(".sstep").count() || 6;
    for (let index = 0; index < stepCount; index += 1) {
      await page.locator("#btnNext").click();
      await page.waitForTimeout(450);
    }
    check("到達第 6 步後開始遊戲", await page.waitForFunction(
      () => window.__bigtv.G && window.__bigtv.G.phase === "ready",
      undefined,
      { timeout: 15_000 },
    ).then(() => true));

    console.log("\n[3] 準備畫面");
    check("準備畫面 8 張分數卡", await page.locator("#rdScores .score-tile").count() === 8);
    check("「準備好」在畫面內", await page.locator("#btnReady").evaluate((button) => {
      const rect = button.getBoundingClientRect();
      return rect.bottom <= innerHeight + 1 && rect.top >= 0;
    }));
    await page.locator("#btnReady").click();
    await page.waitForFunction(
      () => window.__bigtv.G && window.__bigtv.G.phase === "running",
      undefined,
      { timeout: 12_000 },
    );

    console.log("\n[4] 一回合判定與計分");
    for (const action of ["ok", "ok", "ok", "skip", "foul"]) {
      await page.locator(`[data-judge="${action}"]`).click();
      await page.waitForTimeout(300);
    }
    const score = await page.evaluate(() => {
      const game = window.__bigtv.G;
      const team = game.teams[game.order[game.turn]];
      return { correct: team.ok, skip: team.skip, foul: team.foul, score: team.score };
    });
    check("答中 3 次扣回跳過＋犯規 = 1 分", score.correct === 3 && score.score === 1, JSON.stringify(score));
    check("跳過／犯規有計數", score.skip === 1 && score.foul === 1, JSON.stringify(score));
    check("大字有題目", Boolean((await page.locator("#stage").innerText()).trim()));
    check(
      "大字唔超出卡片",
      await page.evaluate(() => {
        const element = document.getElementById("pText");
        const card = element.parentElement;
        const style = getComputedStyle(card);
        const paddingWidth = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
        const paddingHeight = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
        return element.scrollWidth <= card.clientWidth - paddingWidth - 2 &&
          element.scrollHeight <= card.clientHeight - paddingHeight - 20;
      }),
    );

    console.log("\n[5] 打完全部隊伍 → 結果頁");
    const rounds = await page.evaluate(() => window.__bigtv.G.rounds);
    for (let attempt = 0; attempt < rounds * 3 + 1; attempt += 1) {
      const phase = await page.evaluate(() => window.__bigtv.G?.phase || "none");
      if (phase === "done") {
        break;
      }
      if (phase === "ready") {
        await page.locator("#btnReady").click();
        await page.waitForFunction(
          () => window.__bigtv.G?.phase === "running" || window.__bigtv.G?.phase === "done",
          undefined,
          { timeout: 12_000 },
        );
      } else if (phase === "countdown") {
        await page.waitForFunction(
          () => window.__bigtv.G?.phase === "running" || window.__bigtv.G?.phase === "done",
          undefined,
          { timeout: 12_000 },
        );
      } else if (phase === "running") {
        await page.evaluate(() => window.__bigtv.endTurn());
        await page.waitForFunction(
          () => window.__bigtv.G?.phase === "interstitial" || window.__bigtv.G?.phase === "done",
          undefined,
          { timeout: 8_000 },
        );
      } else if (phase === "interstitial") {
        const next = page.locator("#teNext");
        await next.waitFor({ state: "visible", timeout: 8_000 });
        await next.click();
        await page.waitForFunction(
          () => window.__bigtv.G?.phase === "ready" || window.__bigtv.G?.phase === "done",
          undefined,
          { timeout: 8_000 },
        );
      } else {
        throw new Error(`Unexpected game phase: ${phase}`);
      }
    }
    await page.waitForFunction(
      () => window.__bigtv.G && window.__bigtv.G.phase === "done",
      undefined,
      { timeout: 60_000 },
    );
    check("結果頁有排名", await page.locator("#rankList .rk").count() >= 4);
    check("有冠軍卡", await page.locator("#rankList .rk.is-champ").count() >= 1);
    check("結果頁無 JS 例外", (await page.evaluate(() => window.__err.length)) === 0);
    await page.locator("#btnBackHome").click();
    await page.waitForFunction(() => document.body.dataset.view === "home", undefined, { timeout: 8_000 });
    check("返回主頁有效", (await page.evaluate(() => document.body.dataset.view)) === "home");
    check("返回主頁已清空舊局", (await page.evaluate(() => window.__bigtv.G === null)) === true);
    check("返回主頁無 JS 例外", (await page.evaluate(() => window.__err.length)) === 0);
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
