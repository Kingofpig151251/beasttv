#!/usr/bin/env node
import { chromium } from "playwright";
import { startServer } from "./serve.js";

const results = [];

function check(name, condition, detail = "") {
  results.push({ name, passed: Boolean(condition), detail });
  console.log(`  ${condition ? "OK  " : "FAIL"} ${name}${!condition && detail ? `   [${detail}]` : ""}`);
}

async function waitStep(page, index) {
  await page.waitForFunction((step) => {
    const active = document.querySelector(".sstep.on");
    return Boolean(active) && Number(active.dataset.step) === step;
  }, index);
}

async function tap(page, selector) {
  await page.locator(selector).click();
  await page.waitForTimeout(350);
}

function parseArgs(args) {
  let headed = false;
  let slowMo = 0;
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === "--headed") {
      headed = true;
    } else if (args[index] === "--slow-mo") {
      slowMo = Number.parseInt(args[index + 1] || "0", 10);
      index += 1;
    } else {
      throw new Error(`Unknown argument: ${args[index]}`);
    }
  }
  if (!Number.isFinite(slowMo) || slowMo < 0) {
    throw new Error("--slow-mo must be a non-negative number");
  }
  return { headed, slowMo };
}

async function main() {
  const { headed, slowMo } = parseArgs(process.argv.slice(2));
  const server = await startServer(0);
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Could not read the smoke server address");
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const consoleErrors = [];
  const pageErrors = [];
  const requestFailures = [];
  const badResponses = [];
  let browser;
  let page;
  console.log(`伺服器：${baseUrl}`);

  try {
    browser = await chromium.launch({ headless: !headed, slowMo });
    const context = await browser.newContext({
      viewport: { width: 1024, height: 768 },
      locale: "zh-HK",
      reducedMotion: "reduce",
    });
    page = await context.newPage();
    page.setDefaultTimeout(12_000);
    page.on("console", (message) => {
      if (message.type() === "error") {
        consoleErrors.push(message.text());
      }
    });
    page.on("pageerror", (error) => pageErrors.push(String(error)));
    page.on("requestfailed", (request) => {
      requestFailures.push(`${request.method()} ${request.url()} · ${request.failure()?.errorText || ""}`);
    });
    page.on("response", (response) => {
      if (response.status() >= 400) {
        badResponses.push(`${response.status()} ${response.url()}`);
      }
    });

    console.log("\n[1/3] 首頁");
    await page.goto(`${baseUrl}/`, { waitUntil: "load" });
    await page.waitForSelector("#btnEnter", { state: "visible" });
    const title = await page.title();
    check("document.title 有「百獸台」", title.includes("百獸台"), title);
    const heading = await page.locator("h1.landing-title").innerText();
    check("主標題是「百獸台」", heading.trim() === "百獸台", heading);
    check("「開始」按鈕存在且可見", await page.locator("#btnEnter").isVisible());
    const enterText = await page.locator("#btnEnter").innerText();
    check("「開始」按鈕文字是「開始」", enterText.trim() === "開始", enterText);
    await page.waitForTimeout(300);
    await page.waitForFunction(
      () => document.getElementById("btnNext")?.textContent.trim() === "繼續",
      undefined,
      { timeout: 10_000 },
    );
    const firstLabel = (await page.locator("#btnNext").innerText()).trim();
    check("題庫已載入（#btnNext 顯示「繼續」）", firstLabel === "繼續", firstLabel);

    console.log("\n[2/3] 六步設定");
    await page.locator("#btnEnter").click();
    await waitStep(page, 0);
    const titles = [];
    for (let index = 0; index < 6; index += 1) {
      await waitStep(page, index);
      titles.push((await page.locator(".sstep.on .sstep-title").innerText()).trim());
      const label = (await page.locator("#btnNext").innerText()).trim();
      const expected = index < 5 ? "繼續" : "開始遊戲";
      check(`第 ${index + 1} 步（${titles.at(-1)}）按鈕是「${expected}」`, label === expected, label);
      await tap(page, "#btnNext");
      if (index < 5) {
        await waitStep(page, index + 1);
      }
    }

    console.log("\n[3/3] 開始遊戲 → 準備好 → 出題");
    await page.waitForSelector("#readyOverlay", { state: "visible", timeout: 15_000 });
    check("準備畫面出現", await page.locator("#readyOverlay").isVisible());
    const roundLabel = await page.locator("#rdRound").innerText();
    check("準備畫面顯示第 1 回合", roundLabel.includes("第 1 回合"), roundLabel);
    check("「準備好」按鈕可見", await page.locator("#btnReady").isVisible());
    await page.locator("#btnReady").click();
    await page.waitForFunction(
      () => document.body.dataset.view === "play" &&
        (document.getElementById("pText")?.textContent || "").trim().length > 0,
      undefined,
      { timeout: 15_000 },
    );
    check("已進入遊戲畫面", await page.evaluate(() => document.body.dataset.view === "play"));
    check("出題畫面有題目（#pText 非空）", Boolean((await page.locator("#pText").innerText()).trim()));
    check(
      "判定鍵（犯規／跳過／正確）可見",
      (await page.locator("[data-judge]").count()) === 3 && await page.locator("#hud").isVisible(),
    );
  } finally {
    try {
      if (browser) {
        await browser.close();
      }
    } finally {
      await new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
  }

  console.log("\n請求與錯誤");
  check("無 console error", consoleErrors.length === 0, consoleErrors.slice(0, 5).join(" | "));
  check("無 page error（未捕捉例外）", pageErrors.length === 0, pageErrors.slice(0, 5).join(" | "));
  check("無失敗請求", requestFailures.length === 0, requestFailures.slice(0, 5).join(" | "));
  check("無 4xx／5xx 回應", badResponses.length === 0, badResponses.slice(0, 5).join(" | "));
  const failed = results.filter((result) => !result.passed);
  if (failed.length) {
    console.log(`\nSMOKE: FAIL（${results.length - failed.length}/${results.length} 通過）`);
    return 1;
  }
  console.log(`\nSMOKE: PASS（${results.length}/${results.length} 通過）`);
  return 0;
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(error instanceof Error ? error.stack : String(error));
  process.exitCode = 1;
}
