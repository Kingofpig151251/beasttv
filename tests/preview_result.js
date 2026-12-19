#!/usr/bin/env node
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TEAM_IDS = ["frog", "fox", "penguin", "octopus", "chick", "bunny", "dolphin", "bear"];
const ICONS = Object.fromEntries(
  TEAM_IDS.map((id) => [id, `<img class="mark-img" src="/art/team/${id}.webp" alt="" decoding="async">`]),
);
const SIZES = [
  [320, 568],
  [360, 640],
  [390, 844],
  [412, 915],
  [430, 932],
  [740, 360],
  [844, 390],
  [768, 1024],
];

function buildPage(style) {
  const teams = [
    ["frog", "青蛙隊", "#34C759", 8, 0, 16],
    ["fox", "狐狸隊", "#FF6200", 7, 1, 13],
    ["penguin", "企鵝隊", "#2563EB", 6, 2, 10],
    ["octopus", "章魚隊", "#EF4444", 5, 3, 7],
    ["chick", "小雞隊", "#F5C400", 4, 4, 4],
  ];
  const rows = teams.map(([id, name, color, correct, skips, score], index) => {
    const champion = index === 0;
    return `
      <div class="rk in ${champion ? "is-champ flipped" : ""}" data-champ="${champion ? 1 : 0}" style="--tc:${color}">
        <div class="flip">
          <div class="face front"><div class="front-card"></div></div>
          <div class="face back">
            <div class="no">${index + 1}</div>
            <div class="rk-tile"><span class="rk-mark">${ICONS[id] || ""}</span></div>
            <div class="nm">${name}<div class="st">對 ${correct} · 跳過 ${skips} · 犯規 0</div></div>
            <div class="pt" data-score="${score}">${score}</div>
          </div>
        </div>
      </div>`;
  }).join("");
  return `<!doctype html>
    <html class="js"><head><meta charset="utf-8">
      <meta name="viewport" content="width=device-width,initial-scale=1">
      <style>${style}</style>
    </head><body data-view="result"><div class="wrap">
      <section class="view active" id="v-result">
        <div class="res-head"><img class="res-crown" src="/art/ui/trophy-crown.webp" alt="冠軍誕生" width="1024" height="585"><h1>最終排名</h1>
          <p class="kv" id="rSub" style="margin:8px 0 0">全場答對 30 題 · 總分 50</p>
        </div>
        <div class="rank" id="rankList">${rows}</div>
        <div class="result-actions on"><button class="btn-big btn-glass" id="btnBackHome" aria-label="返回主頁" title="返回主頁"><svg class="icon icon-home" viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 11.5 12 4l8.5 7.5"/><path d="M5.8 10.2V20h12.4v-9.8"/><path d="M9.8 20v-5.2h4.4V20"/></svg></button></div>
      </section>
    </div><pre id="m" style="display:none"></pre>
    <script>
      window.addEventListener("load", () => {
        const rect = (element) => {
          const box = element.getBoundingClientRect();
          return [Math.round(box.left), Math.round(box.top), Math.round(box.width), Math.round(box.height)];
        };
        const card = document.querySelector(".rk.is-champ");
        const back = card.querySelector(".face.back");
        const row2 = document.querySelectorAll(".rk")[1];
        const result = {
          card: rect(card), back: rect(back), tile: rect(card.querySelector(".rk-tile")),
          nm: rect(card.querySelector(".nm")), pt: rect(card.querySelector(".pt")),
          row2: rect(row2), row2pt: rect(row2.querySelector(".pt")),
          display: getComputedStyle(back).display, justify: getComputedStyle(back).justifyContent,
          docH: document.documentElement.scrollHeight, docW: document.documentElement.clientWidth,
          winH: window.innerHeight, winW: window.innerWidth
        };
        document.title = JSON.stringify(result);
        document.getElementById("m").textContent = JSON.stringify(result);
      });
    </script></body></html>`;
}

    function loadStyle() {
      const stylesheet = readFileSync(path.join(ROOT, "styles.css"), "utf8");
      const imports = [...stylesheet.matchAll(/@import url\("(\/css\/[^"]+)"\);/g)];
      if (!imports.length) {
        throw new Error("styles.css does not contain any CSS shard imports");
      }
      return imports
        .map(([, url]) => readFileSync(path.join(ROOT, url.slice(1)), "utf8"))
        .join("\n");
    }

async function measure(page, html, width, height) {
  await page.setViewportSize({ width, height });
  await page.setContent(html, { waitUntil: "load" });
  await page.waitForTimeout(1200);
  return page.evaluate(() => JSON.parse(document.getElementById("m").textContent || "null"));
}

function reportSize(width, height, result) {
  if (!result) {
    console.log(`  ✗ ${width}×${height}: 取不到量測值`);
    return false;
  }
  const noVerticalScroll = result.docH === result.winH;
  const noHorizontalScroll = result.docW === result.winW;
  const passed = noVerticalScroll && noHorizontalScroll;
  console.log(
    `  ${passed ? "✓" : "✗"} ${width}×${height}: ` +
    `docH=${result.docH} winH=${result.winH} (vscroll=${!noVerticalScroll}); ` +
    `docW=${result.docW} winW=${result.winW} (hscroll=${!noHorizontalScroll})`,
  );
  return passed;
}

async function main(args) {
  const style = loadStyle();
  const html = buildPage(style);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    if (args.length === 3) {
      const [width, height] = args.slice(0, 2).map((value) => Number.parseInt(value, 10));
      if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
        throw new Error("Width and height must be positive integers");
      }
      const result = await measure(page, html, width, height);
      if (result) {
        console.log(JSON.stringify(result));
      }
      await page.screenshot({ path: args[2] });
      console.log(`${args[2]} ${result ? "measured" : "FAIL"}`);
      return result ? 0 : 1;
    }
    if (args.length) {
      throw new Error("Usage: node tests/preview_result.js [<width> <height> <output.png>]");
    }
    console.log("=== 8 尺寸 scrollHeight/clientWidth 斷言 ===");
    let allPassed = true;
    for (const [width, height] of SIZES) {
      const result = await measure(page, html, width, height);
      allPassed = reportSize(width, height, result) && allPassed;
    }
    console.log(`\n${allPassed ? "PASS — 8 尺寸零捲動" : "FAIL — 有尺寸溢出"}`);
    return allPassed ? 0 : 1;
  } finally {
    await browser.close();
  }
}

main(process.argv.slice(2)).catch((error) => {
  console.error(error instanceof Error ? error.stack : String(error));
  process.exitCode = 1;
});
