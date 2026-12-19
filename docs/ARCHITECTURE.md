# 百獸台（Beast TV）專案目錄規範

本專案採用 **Vite 官方多頁應用結構**（`public/` + `src/`）結合 **Feature-Based 分層**，同時遵循 Vercel Serverless Function 的根目錄部署約束。

## 目錄總覽

```text
beasttv/
├── index.html                  # 主遊戲 PWA 入口
├── tv.html                     # Android TV / 客廳大屏入口
├── edit.html                   # 題庫與品牌快速設定頁
├── credits.html                # 致謝與素材來源頁
├── public/                     # Vite 靜態資源（原封不動輸出至 dist/ 根目錄）
│   ├── art/                    # 視覺素材（ui/ 與 team/）
│   ├── sfx/                    # 音效與背景音樂
│   ├── sw.js                   # Service Worker（建置時由 vite.config.js 改寫 SHELL）
│   ├── manifest.json           # PWA Manifest
│   └── favicon.ico / icon-*.png / apple-touch-icon.png
├── src/                        # 所有前端 TypeScript 與 CSS 原始碼
│   ├── main.ts                 # 主遊戲入口與流程協調
│   ├── styles/                 # 全站共用樣式
│   │   ├── index.css           # 樣式聚合入口（依序 @import 9 個分片）
│   │   ├── tokens.css          # 唯一設計 Token 來源（顏色、圓角、字體、動態）
│   │   ├── base.css            # Reset、基礎佈局與通用元件
│   │   ├── buttons.css         # 3D 膠囊按鈕與透明玻璃鍵
│   │   └── responsive.css      # 窄屏、矮屏與橫向 RWD 覆寫
│   ├── features/               # 按畫面／業務功能切分
│   │   ├── home/               # 主頁（home.css）
│   │   ├── setup/              # 開局設定與隊伍陣容（setup.css）
│   │   ├── play/               # 主持與計時畫面（play.css、screens.css）
│   │   └── result/             # 五幕結算頒獎台（result.css、reveal.ts）
│   ├── shared/                 # 跨畫面共用純邏輯、API 與基礎 UI
│   │   ├── ui/ring.ts          # SVG 倒數計時環元件
│   │   └── api.ts / audio-ui.ts / confetti.ts / diag.ts / dom.ts /
│   │       format.ts / game.ts / i18n.ts / icons.ts / keys.ts /
│   │       sfx.ts / state.ts / storage.ts
│   └── tv/                     # 客廳 TV 版專屬程式與樣式（tv-app.ts、tv.css）
├── api/                        # Vercel Serverless API（必須位於根目錄）
├── samples/                    # 預設題庫範本（由 vercel.json includeFiles 打包）
├── android-tv/                 # Android TV WebView 原生外殼專案
├── docs/                       # 集中式文件中心
│   ├── ARCHITECTURE.md         # 本檔案
│   ├── REWRITE-PROGRESS.md     # 模組化重構進度紀錄
│   ├── specs/                  # 設計規範（DESIGN-SPEC.md）與行為規範（BEHAVIOR-SPEC.md）
│   └── design/                 # 1:1 視覺藍圖（01–07）與說明
├── scripts/                    # 本機維護與題庫匯入工具腳本
└── tests/                      # 單元測試、整合測試與 CI 靜態檢查
```

## 檔案擺放原則

1. **公開靜態檔一律放 `public/`**：瀏覽器以 `/art/...`、`/sfx/...`、`/manifest.json`、`/sw.js` 存取，不經 Vite hash 改名，確保 PWA 與 `vercel.json` header 規則穩定運作。
2. **頁面專屬程式／樣式放 `src/features/<feature>/`**：例如開局畫面進 `src/features/setup/`、結算儀式進 `src/features/result/`。
3. **跨畫面共用模組放 `src/shared/`**：純函式、狀態機、API 客戶端、音效與通用 UI 元件集中在此，不反向依賴任何 `features/`。
4. **設計與規格文件一律放 `docs/`**：根目錄僅保留 `README.md` 與 `LICENSE`，避免根目錄膨脹。
5. **Vercel 約束目錄維持根目錄**：`api/` 與 `samples/` 受 `vercel.json` 路由與 `includeFiles` 約束，不可搬進 `src/`。
