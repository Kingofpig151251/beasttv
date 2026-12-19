/**
 * beasttv 正式 Vite 建置設定
 *
 * 目的：建置 app.ts（ES module，import src/）及既有 PWA 靜態檔。
 *
 * 三個關鍵設計（缺一上線就壞）
 * ────────────────────────────
 * 1. publicDir：PWA 靜態檔（sw.js / manifest.json / icons / art / sfx）
 *    必須原封不動複製到 dist 根目錄，不能進 Vite 的 asset pipeline。
 *    否則檔名被 hash、HTML 內 /manifest.json 被改寫成 /assets/...，
 *    連 vercel.json 針對 /manifest.json 的 header 規則都會失效。
 *
 * 2. app.ts 是 module entry：index.html 的 <script src="/app.ts"> 沒有
 *    type="module" 時，Vite 會「build 成功但不打包 app.js」（最危險的假成功）。
 *    本設定把 app.ts 列為 rollup input，並在 closeBundle 把三個 HTML 的
 *    script src 改寫成實際 hash 檔名。
 *
 * 3. sw.js SHELL 改寫：SHELL 寫死 /app.ts、/styles.css 與 9 個 CSS 分片（含 tokens.css）。
 *    打包後這些都變成 /assets/app-<hash>.js、/assets/styles-<hash>.css，
 *    且 9 個 @import 分片會被 Vite 合併進同一份 CSS（不再有 9 個實體檔）。
 *    closeBundle 會掃 dist/assets 拿真實檔名，重寫 dist/sw.js 的 SHELL。
 *    cache-first 下若漏了這步，首次離線載入樣式／JS 會全部失效。
 *
 * 本設定只在 rewrite/modular 分支使用，尚未改 vercel.json、未上線。
 */
import { defineConfig } from "vite";
import {
  cpSync, existsSync, mkdirSync, readFileSync, writeFileSync,
  readdirSync, rmSync,
} from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));

/** 必須保持原路徑的 PWA 靜態檔 */
const PWA_FILES = [
  "sw.js",
  "manifest.json",
  "favicon.ico",
  "apple-touch-icon.png",
  "icon-192.png",
  "icon-512.png",
  "icon-maskable-512.png",
];
/** 必須保持原路徑的目錄 */
const PWA_DIRS = ["art", "sfx"];

/** 建置期暫存的 public 目錄（gitignore，不入 repo） */
const PUBLIC_DIR = resolve(root, ".vite-public");

/** 指定 root 下的暫存 public 目錄路徑（讓測試可指向暫存目錄） */
function publicDirOf(base) {
  return resolve(base, ".vite-public");
}

function preparePublicDir(base = root) {
  const publicDir = publicDirOf(base);
  rmSync(publicDir, { recursive: true, force: true });
  mkdirSync(publicDir, { recursive: true });
  for (const f of PWA_FILES) {
    const src = resolve(base, f);
    if (existsSync(src)) cpSync(src, resolve(publicDir, f));
  }
  for (const d of PWA_DIRS) {
    const src = resolve(base, d);
    if (existsSync(src)) cpSync(src, resolve(publicDir, d), { recursive: true });
  }
}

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
  if (app) sw = sw.replaceAll('"/app.ts"', `"/assets/${app}"`);
  if (css) {
    // tokens.css 與 01~08 分片都會被 Vite 合併進 styles-<hash>.css，SHELL 內不可留下原路徑
    const cssShard = /"\/css\/(?:tokens|\d\d-[a-z]+)\.css",?\s*/g;
    sw = sw.replace(cssShard, "");
    sw = sw.replaceAll('"/styles.css"', `"/assets/${css}"`);
  }
  if (main && app) {
    sw = sw.replace(`"/assets/${app}",`, `"/assets/${main}", "/assets/${app}",`);
  }
  if (tv.js) sw = sw.replaceAll('"/tv/tv-app.ts"', `"/assets/${tv.js}"`);
  if (tv.css) sw = sw.replaceAll('"/tv/tv.css"', `"/assets/${tv.css}"`);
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
    // 線性字面替換：HTML 內的 entry 只會以 src="/app.ts" 出現，避免無界正則回溯
    const out = src.replaceAll('src="/app.ts"', `src="/assets/${app}"`);
    if (out !== src) {
      writeFileSync(p, out, "utf8");
      console.log(`[beasttv] ${name} script src → /assets/${app}`);
    }
  }
}

function beastBuildPlugin(base = root) {
  let outDir = resolve(base, "dist");
  const publicDir = publicDirOf(base);

  return {
    name: "beasttv-build",
    apply: "build",

    config() {
      preparePublicDir(base);
    },

    configResolved(config) {
      outDir = resolve(base, config.build.outDir);
    },

    closeBundle() {
      const { app, main, css, tvJs, tvCss } = findAssets(outDir);
      rewriteServiceWorker(outDir, app, main, css, { js: tvJs, css: tvCss });
      rewriteHtmlEntries(outDir, app);

      // ── 3. 清走暫存 public 目錄 ──────────────────────────────
      rmSync(publicDir, { recursive: true, force: true });
    },
  };
}

export { findAssets, rewriteServiceWorker, rewriteHtmlEntries, preparePublicDir, beastBuildPlugin };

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
        app: resolve(root, "app.ts"),
        styles: resolve(root, "styles.css"),
      },
      output: {
        entryFileNames: "assets/[name]-[hash].js",
        chunkFileNames: "assets/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
      },
    },
  },
});
