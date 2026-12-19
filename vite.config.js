/**
 * beasttv 正式 Vite 建置設定
 *
 * 目的：建置 src/main.ts（ES module，import src/shared/* 與 src/features/*）及 public/ 內的 PWA 靜態檔。
 *
 * 三個關鍵設計（缺一上線就壞）
 * ────────────────────────────
 * 1. publicDir：PWA 靜態檔（sw.js / manifest.json / icons / art / sfx）統一放在 public/，
 *    由 Vite 原封不動複製到 dist 根目錄，不進 asset pipeline。
 *    否則檔名被 hash、HTML 內 /manifest.json 被改寫成 /assets/...，
 *    連 vercel.json 針對 /manifest.json 的 header 規則都會失效。
 *
 * 2. src/main.ts 是 module entry：把 src/main.ts 與 src/styles/index.css 列為
 *    rollup input（維持 app / styles chunk 名稱），並在 closeBundle 把三個 HTML 的
 *    script src 改寫成實際 hash 檔名。
 *
 * 3. sw.js SHELL 改寫：public/sw.js 的 SHELL 寫死 /src/main.ts、/src/styles/index.css
 *    與 9 個 CSS 分片。打包後這些會變成 /assets/app-<hash>.js、/assets/styles-<hash>.css，
 *    且 9 個 @import 分片會被 Vite 合併進同一份 CSS。
 *    closeBundle 會掃 dist/assets 拿真實檔名，重寫 dist/sw.js 的 SHELL。
 */
import { defineConfig } from "vite";
import {
  existsSync, readFileSync, writeFileSync, readdirSync,
} from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = resolve(root, "public");

/** 從 dist/assets 找出實際 hash 檔名 */
function findAssets(outDir) {
  const assetsDir = resolve(outDir, "assets");
  const files = existsSync(assetsDir) ? readdirSync(assetsDir) : [];
  return {
    app: files.find((n) => /^app-.*\.js$/.test(n)),
    // HTML entry 的 thin wrapper（或 Vite 6+ 的 modulepreload polyfill 共用 chunk）
    main: files.find((n) => /^main-.*\.js$/.test(n))
      ?? files.find((n) => /^modulepreload-polyfill-.*\.js$/.test(n)),
    css: files.find((n) => /^styles-.*\.css$/.test(n)),
    // 獨立 Android TV 客廳版（tv.html）的 entry chunk 與樣式
    tvJs: files.find((n) => /^tv-.*\.js$/.test(n)),
    tvCss: files.find((n) => /^tv-.*\.css$/.test(n)),
    files,
  };
}

function rewriteServiceWorker(outDir, app, main, css, tv = {}) {
  const swPath = resolve(outDir, "sw.js");
  if (!existsSync(swPath)) {
    return;
  }

  let sw = readFileSync(swPath, "utf8");
  const before = sw;
  if (app) sw = sw.replaceAll('"/src/main.ts"', `"/assets/${app}"`);
  if (css) {
    // src/styles/*（index.css 除外）與 src/features/*/*.css 會被 Vite 合併進 styles-<hash>.css
    const cssShard = /"\/src\/(?:styles\/(?!index\.css)[a-z-]+|features\/[a-z]+\/[a-z-]+)\.css",?\s*/g;
    sw = sw.replace(cssShard, "");
    sw = sw.replaceAll('"/src/styles/index.css"', `"/assets/${css}"`);
  }
  if (main && app) {
    sw = sw.replace(`"/assets/${app}",`, `"/assets/${main}", "/assets/${app}",`);
  }
  if (tv.js) sw = sw.replaceAll('"/src/tv/tv-app.ts"', `"/assets/${tv.js}"`);
  if (tv.css) sw = sw.replaceAll('"/src/tv/tv.css"', `"/assets/${tv.css}"`);
  if (sw !== before) {
    writeFileSync(swPath, sw, "utf8");
    console.log(
      `[beasttv] sw.js SHELL 已改寫 → main=/assets/${main}, app=/assets/${app}, css=/assets/${css}, tvJs=/assets/${tv.js}, tvCss=/assets/${tv.css}`,
    );
  } else {
    console.warn("[beasttv] WARNING: sw.js SHELL 沒有任何改動，請檢查檔名規則");
  }
  if (!app || !css || !main || !tv.js || !tv.css) {
    console.warn(`[beasttv] WARNING: 搵唔到 hash 檔名 (main=${main}, app=${app}, css=${css}, tvJs=${tv.js}, tvCss=${tv.css})`);
  }
}

function rewriteHtmlEntries(outDir, app) {
  if (!app) {
    return;
  }
  for (const name of ["index.html", "edit.html", "credits.html"]) {
    const p = resolve(outDir, name);
    if (!existsSync(p)) continue;
    const src = readFileSync(p, "utf8");
    // 線性字面替換：HTML 內的 entry 只會以 src="/src/main.ts" 出現，避免無界正則回溯
    const out = src.replaceAll('src="/src/main.ts"', `src="/assets/${app}"`);
    if (out !== src) {
      writeFileSync(p, out, "utf8");
      console.log(`[beasttv] ${name} script src → /assets/${app}`);
    }
  }
}

function beastBuildPlugin(base = root) {
  let outDir = resolve(base, "dist");

  return {
    name: "beasttv-build",
    apply: "build",

    configResolved(config) {
      outDir = resolve(base, config.build.outDir);
    },

    closeBundle() {
      const { app, main, css, tvJs, tvCss } = findAssets(outDir);
      rewriteServiceWorker(outDir, app, main, css, { js: tvJs, css: tvCss });
      rewriteHtmlEntries(outDir, app);
    },
  };
}

export { findAssets, rewriteServiceWorker, rewriteHtmlEntries, beastBuildPlugin };

export default defineConfig({
  root,
  base: "/",
  publicDir: PUBLIC_DIR,
  plugins: [beastBuildPlugin()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    minify: false,
    target: "es2020",
    rollupOptions: {
      input: {
        main: resolve(root, "index.html"),
        edit: resolve(root, "edit.html"),
        credits: resolve(root, "credits.html"),
        tv: resolve(root, "tv.html"),
        app: resolve(root, "src/main.ts"),
        styles: resolve(root, "src/styles/index.css"),
      },
      output: {
        entryFileNames: "assets/[name]-[hash].js",
        chunkFileNames: "assets/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
      },
    },
  },
});
