# 百獸台 BeastTV

香港派對「你做我估」電視遊戲節目應用，採用統一 **Godot 4.8** 專案（支援 Android TV 6 鍵遙控、Web、iPad 與手機觸控），並搭配 Vercel Serverless API 提供題庫與規則同步。

線上遊玩：[https://beasttv.vercel.app](https://beasttv.vercel.app)

## 專案架構

- `godot/` — Godot 4.8 主專案（`1920×1080` 皇家鈷藍 3D 電視錄影廠美術、`5%` TV Overscan 安全區、8 隊專屬色卡與 40 張動物 WebP 角色圖、內建 318 詞離線香港題庫）
- `api/` — Vercel Serverless API（TypeScript + PostgreSQL），支援遠端規則與題庫同步，無資料庫時自動回退至 `godot/assets/data/seed.txt`
- `scripts/ci-build-godot.sh` — GitHub Actions 建置腳本（自動快取 Godot 4.8、下載 `jf open 粉圓 2.1` 字型、對 `NotoSansHK-Bold.ttf` 進行 Web 子集瘦身、執行自動化測試、匯出 Web 版本並強制推送至獨立無歷史的 `deploy` 分支）
- `docs/` — 系統架構（`ARCHITECTURE.md`）、行為與視覺規格（`specs/`、`godot-design-kit/`）
- `tests/` — Vercel API 自動化測試（`api-handler.test.js`、`api-handlers.test.js`、`api.integration.test.js`）

## 操作標準

- **TV 盒 6 鍵遙控**：`↑` `↓` `←` `→` `確定` `返回` 完整導航，單一金色 Focus Ring（`FocusFX.gd`），無虛擬「返回／關閉」文字按鈕。
- **Web / iPad / 手機觸控**：自動顯示玻璃圓球圖示按鈕（返回 `←`、暫停 `⏸`、關閉 `✕`）、支援點擊空白處關閉彈窗、PWA 全螢幕顯示與直屏轉橫向提示。

## 本機測試

```bash
# Godot 無頭單元、場景焦點與視覺規格測試
godot --headless --path godot --script res://tests/run_tests.gd

# Vercel API 型別檢查與測試
npm run typecheck
npm test
```

## 部署流程（GitHub Actions → `deploy` 分支 → Vercel）

1. 任何推送至 `main` 且涉及 `godot/**` 或 `scripts/ci-build-godot.sh` 的變更，會自動觸發 `.github/workflows/godot-build.yml`。
2. CI 通過所有 `run_tests.gd` 測試並匯出瘦身版 Web 建置後，會將 `public/godot/` 與 `api/` 強制推送成單一 commit 到 `deploy` 分支，保持 `main` 歷史輕量。
3. Vercel 專案將 **Production Branch** 設為 `deploy` 即可自動發佈至線上。
