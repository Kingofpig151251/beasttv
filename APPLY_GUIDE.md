# BeastTV 方案 B 視覺資產套用指南

本壓縮檔已依 `beasttv` 倉庫目錄結構打包完成，解壓縮覆蓋到專案根目錄即可。

## 1. 包含的資產檔案
- `art/team/frog.webp`（`#34C759` 青蛙隊）
- `art/team/fox.webp`（`#FF6200` 狐狸隊）
- `art/team/penguin.webp`（`#2563EB` 企鵝隊）
- `art/team/octopus.webp`（`#9333EA` 章魚隊）
- `art/team/chick.webp`（`#F5C400` 小雞隊）
- `art/team/bunny.webp`（`#FF2D55` 兔兔隊）
- `art/team/dolphin.webp`（`#14B8A6` 海豚隊）
- `art/team/bear.webp`（`#8B5E3C` 棕熊隊）
- `icon-192.png`、`icon-512.png`、`icon-maskable-512.png`、`apple-touch-icon.png`、`favicon.ico`

## 2. 移除舊動物圖檔
```bash
git rm art/team/turtle.webp art/team/whale.webp art/team/bee.webp art/team/flamingo.webp
```

## 3. 同步更新程式碼中的隊伍定義與快取清單

### `app.ts`
```ts
const TEAM_IDS = ["frog","fox","penguin","octopus","chick","bunny","dolphin","bear"];

const ANIMALS: Animal[] = [
  { id:"frog",    name:"青蛙隊", color:"#34C759" },
  { id:"fox",     name:"狐狸隊", color:"#FF6200" },
  { id:"penguin", name:"企鵝隊", color:"#2563EB" },
  { id:"octopus", name:"章魚隊", color:"#9333EA" },
  { id:"chick",   name:"小雞隊", color:"#F5C400" },
  { id:"bunny",   name:"兔兔隊", color:"#FF2D55" },
  { id:"dolphin", name:"海豚隊", color:"#14B8A6" },
  { id:"bear",    name:"棕熊隊", color:"#8B5E3C" }
];
```

### `src/i18n.ts`
將原本 4 個舊隊名翻譯替換為：
```ts
  "青蛙隊": "Frog",
  "狐狸隊": "Fox",
  "企鵝隊": "Penguin",
  "章魚隊": "Octopus",
  "小雞隊": "Chick",
  "兔兔隊": "Bunny",
  "海豚隊": "Dolphin",
  "棕熊隊": "Bear",
```

### `index.html`（`landing-beasts` 浮動插畫）
將圖片路徑中的舊檔名替換：
- `/art/team/turtle.webp` → `/art/team/frog.webp`
- `/art/team/whale.webp` → `/art/team/penguin.webp`
- `/art/team/bee.webp` → `/art/team/chick.webp`
- `/art/team/flamingo.webp` → `/art/team/bunny.webp`

### `sw.js`（預快取清單＋記得遞增快取版本號）
- 同上替換 4 個 `/art/team/*.webp` 路徑，並把 Service Worker cache name 版本號 +1，確保舊裝置更新新圖與新 PWA Icon。

### `tests/`
- 更新 `tests/preview_result.js`、`tests/i18n.test.js`、`tests/turn.test.js`、`tests/real-app.test.js`、`tests/endgame.test.js` 中硬編碼的 `"turtle"` 等舊隊伍 ID 與測試色碼，並跑一次本地測試與 lint。
