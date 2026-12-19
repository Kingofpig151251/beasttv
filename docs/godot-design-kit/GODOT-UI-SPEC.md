# 《百獸台》Godot 4 統一視覺與 UI/UX 開發規格書（GODOT-UI-SPEC）

> **適用範圍**：全平台統一 Godot 4 建置（Android TV / TV Box 為主操作基準，向下相容鍵盤與手掣方向鍵）。
> **美術定調**：方向 A — 任天堂級寶藍立體綜藝錄影棚（Royal Cobalt 3D TV Game-Show Studio）。
> **操作基準**：標準電視盒 6 鍵遙控器（`↑` `↓` `←` `→` `確定` `返回`），全圖符優先、零冗餘按鍵位置提示、零分類／零難度（全部規則與題庫由自訂後端管理）。

---

## 1. 視口、縮放與 10-Foot 電視安全區

| 參數 | Godot 4 Project Settings 鎖定值 | 說明 |
| :--- | :--- | :--- |
| 基準解析度 | `1920 × 1080`（16:9） | 所有座標、字級、9-Slice 邊距皆以此為準 |
| Stretch Mode | `canvas_items` | 確保 4K 電視與 720p 盒子文字與邊框銳利 |
| Stretch Aspect | `expand` | 背景自動延伸無黑邊，前景受安全區約束 |
| TV Overscan 安全區 | 左右各 `96px`（5%）、上下各 `54px`（5%） | 所有可互動按鈕、文字、QR 碼、計時環必須置於最外層 `MarginContainer` 內 |
| 主舞台安全工作區 | `1728 × 972` | 避免舊款電視邊緣裁切 |
| 10-Foot 最低字級 | 內文 `≥ 24px`、按鈕 `≥ 32px`、題目卡 `112–144px` | 確保 3 米客廳距離清晰易讀 |

---

## 2. 色彩 Token 與字體規範（Global `Theme`）

### 2.1 核心色票

| Token | Hex | 用途 |
| :--- | :--- | :--- |
| `cobalt_deep` | `#0C1A42` | 彈窗／微章深寶藍底色 |
| `cobalt_mid` | `#162E6A` | 磨砂玻璃面板底層 |
| `gold_focus` | `#FFE876` | 焦點外環 `4px` 主色（配 `#FFD440` 外光暈） |
| `gold_cta_top` / `bot` | `#FFD648` / `#DE8A0C` | 主按鈕漸層（開始遊戲／再玩一局／繼續遊戲） |
| `emerald_top` / `bot` | `#38DA72` / `#108A3E` | 主舞台「正確 ✓」主鍵 |
| `crimson_top` / `bot` | `#F24A4A` / `#B0161C` | 主舞台「犯規 ✕」鍵 |
| `amber_top` / `bot` | `#FFC234` / `#DA7A0C` | 主舞台「跳過 ⏭」鍵 |
| `card_cream` | `#FFFDF4` | 題目卡乳白亮面底色 |
| `ink_navy` | `#0F244D` | 題目卡大字深藍黑文字（高對比） |
| `ink_chick` | `#3A1F00` | **強制規則**：小雞隊黃色卡片文字專用深褐墨色（禁止白字） |

### 2.2 字體與 `LabelSettings`

- **字型**：`Noto Sans CJK HK` / `Noto Sans TC`（Heavy / Bold 為主，Regular 僅用於副標）。
- **題目卡大字**：`132px` Bold，顏色 `#0F244D`，無描邊，微弱底部投影 `(0, 4)` `rgba(15,36,77,0.18)`；字數 `≥ 5` 字時自動等比縮放至最小 `84px`（不可換行超過 2 行）。
- **金／綠／紅／黃按鈕文字**：`38–44px` Bold，白字 `#FFFFFF`（黃底配 `#3A1F00`），`outline_size = 4` 深色描邊＋投影 `(0, 3)`。

---

## 3. 素材清單與 Godot 4 9-Slice（`StyleBoxTexture`）規格

### 3.1 角色精靈圖（鎖定沿用，零重畫）

- 路徑：`res://assets/art/team/<animal><state>.webp`（直接沿用原專案 `public/art/team/` 的 **40 張透明去背 WebP**）。
- 8 隻角色：`frog`、`fox`、`penguin`、`octopus`、`chick`、`bunny`、`dolphin`、`bear`。
- 5 種狀態：`""`（頭像 portrait）、`-idle`（待機）、`-correct`（答對歡呼）、`-skip`（跳過）、`-foul`（犯規驚慌）。
- **熱替換合約**：未來若推出 v2 明星禮服版，只需依同檔名與 `512×512` 透明畫布覆蓋即可，零改程式碼。

### 3.2 本交付包隨附之全新 UI 組件（`assets/art/ui/`）

| 檔案名稱 | 尺寸 (px) | Godot 節點 / 資源 | 9-Slice Margin (`L / R / T / B`) | 用途 |
| :--- | :--- | :--- | :--- | :--- |
| `studio-bg-royal.jpg` | `1344×756` (16:9) | `TextureRect` (Expand Keep Aspect Covered) | N/A | 全場景共用寶藍錄影棚底圖（彈窗場景加高斯模糊 Shader） |
| `logo-beasttv-marquee.png` | `1344×756` 透明 | `TextureRect` (Keep Aspect Centered) | N/A | 首頁主標誌／設定與暫停頂部縮放徽章 |
| `btn-gold.png` | `400×120` | `StyleBoxTexture` | `44 / 44 / 28 / 32` | 開始遊戲、再玩一局、繼續遊戲 |
| `btn-green.png` | `400×128` | `StyleBoxTexture` | `36 / 36 / 28 / 32` | 主舞台中央「正確 ✓」主鍵 |
| `btn-red.png` | `340×116` | `StyleBoxTexture` | `32 / 32 / 26 / 30` | 主舞台左鍵「犯規 ✕」 |
| `btn-amber.png` | `340×116` | `StyleBoxTexture` | `32 / 32 / 26 / 30` | 主舞台右鍵「跳過 ⏭」 |
| `btn-royal-blue.png` | `400×112` | `StyleBoxTexture` | `42 / 42 / 26 / 30` | 重新開始、重新同步題庫 |
| `btn-navy-glass.png` | `400×112` | `StyleBoxTexture` | `42 / 42 / 26 / 30` | 返回主頁 |
| `btn-focus-ring.png` | `420×140` | `StyleBoxTexture` (`focus` 覆蓋層) | `52 / 52 / 36 / 36` | 全域 4px 金色焦點外框＋柔光暈 |
| `btn-orb-glass.png` | `120×120` | `TextureButton` / `PanelContainer` | N/A（等比圓形） | 主舞台左上撤銷 `↺`、設定頁右上齒輪 `⚙️` |
| `panel-word-card.png` | `520×300` | `StyleBoxTexture` | `36 / 36 / 36 / 36` | 主舞台中央乳白題目卡（無分類／難度標籤） |
| `panel-modal-glass.png` | `520×340` | `StyleBoxTexture` | `36 / 36 / 36 / 36` | `05 後端與音效`、`06 暫停` 彈窗底框 |
| `panel-qr-card.png` | `260×320` | `StyleBoxTexture` | `28 / 28 / 28 / 28` | 首頁右下角可聚焦 QR 卡片 |
| `panel-pill-glass.png` | `280×68` | `StyleBoxTexture` | `30 / 30 / 20 / 20` | 隊伍回合徽章、隊數微調器、底部唯讀規則微章 |
| `badge-skip-count.png` | `112×54` | `StyleBoxTexture` | `24 / 24 / 16 / 16` | 跳過按鈕右上角 `×3` / `×10` / `∞` 角標 |
| `card-team-green/orange/cyan/yellow.png` | `280×360` | `StyleBoxTexture` | `30 / 30 / 30 / 30` | `02 隊伍設定` 4 色隊伍卡片底框 |
| `toggle-on.png` / `toggle-off.png` | `156×62` | `TextureButton` | N/A | `05 後端與音效` BGM / SFX 開關 |
| `icon-check/cross/skip/undo/gear/phone/music/sfx.png` | `128×128` 透明 | `TextureRect` | N/A | 全圖符立體按鈕圖示 |

> **沿用原專案 UI 素材**：`podium-1st/2nd/3rd.webp`、`trophy.webp`、`timer-ring-bezel.webp` 及 `public/sfx/*.mp3`（12 首音效）直接移入 Godot `res://assets/` 沿用。

---

## 4. TV Box 遙控器操作與焦點系統（D-Pad Navigation）

### 4.1 嚴格輸入約束

1. **僅限 6 鍵**：`ui_up` (`↑`)、`ui_down` (`↓`)、`ui_left` (`←`)、`ui_right` (`→`)、`ui_accept` (`確定` / `KEY_ENTER` / `DPAD_CENTER`)、`ui_cancel` (`返回` / `KEY_BACK` / `KEY_ESCAPE`)。
2. **禁止任何手掣字母與冗餘鍵位圖例**：畫面中不得出現 `LB`/`RB`/`Y`/`B`、`OK` 字樣、底部按鍵說明列或虛擬「返回／×」按鈕。
3. **統一焦點回饋**：任一可聚焦控制項取得焦點時，顯示 `btn-focus-ring.png`（4px 金框＋光暈），同時以 `Tween` 執行 `scale: Vector2(1.05, 1.05)`（`0.12s`, `TRANS_BACK`, `EASE_OUT`），並播放輕脆焦點音效。

### 4.2 各頁 `focus_neighbor_*` 導航表

| 頁面 | 預設焦點（進場 `grab_focus()`） | 導航與按鍵邏輯 |
| :--- | :--- | :--- |
| `01-home` | `BtnStart`（開始遊戲） | `→` 移至右下 `BtnQrCard`（按 `確定` 展開 `05 後端與音效` 大 QR 與音效）；`←` 回到 `BtnStart`；`返回` 退出 App |
| `02-setup` | `BtnStartGame`（開始遊戲） | 3 層垂直流：`BtnStartGame` ↔ `↑` 4 張隊伍卡（`←`/`→` 切換，`確定` 編輯隊名／頭像） ↔ `↑` 右上隊數微調器（單焦點 `←`/`→` 直接調 2–8 隊）與齒輪 `BtnSettings`；底部 4 枚規則微章設為 `focus_mode = FOCUS_NONE`（純唯讀預覽）；`返回` 回首頁 |
| `03-play` | `BtnCorrect`（中央 `✓`） | **直接盲按映射（不需先移焦點再按兩次）**：`←` 立即觸發犯規 `✕`、`確定` 立即觸發正確 `✓`、`→` 立即觸發跳過 `⏭`、`↑` 立即觸發左上撤銷 `↺`、`返回` 開啟 `06 暫停`。每次觸發播放對應按鈕按壓回彈（`scale 0.92 → 1.0`） |
| `04-result` | `BtnPlayAgain`（再玩一局） | `←`/`→` 在 `BtnPlayAgain` 與 `BtnHome` 間切換；頒獎 5 幕動畫期間按任意 `確定` 直接快進至最終結算 |
| `05-settings-backend` | `BtnResync`（重新同步題庫） | 單欄垂直流：`ToggleBGM` ↔ `ToggleSFX` ↔ `BtnResync`（左側 QR 區不佔焦點）；變更即時生效，`返回` 關閉彈窗 |
| `06-pause` | `BtnResume`（繼續遊戲） | 垂直三鍵：`BtnResume` ↔ `BtnRestart` ↔ `BtnBackHome`；`返回` 立即恢復遊戲 |

---

## 5. 六頁 Scene Tree 與版面規範

### `01_Home.tscn`（參考藍圖：`01-home-blueprint.jpg`）
```text
Control (Full Rect)
├─ TextureRect (BgStudio: studio-bg-royal.jpg)
├─ MarginContainer (96 / 54 / 96 / 54 TV Safe Area)
│  ├─ TextureRect (LogoMarquee: logo-beasttv-marquee.png, Top-Center)
│  ├─ HBoxContainer (MascotLineup: frog/fox/penguin/octopus idle sprites behind desk)
│  ├─ Button (BtnStart: btn-gold.png, "開始遊戲", Bottom-Center)
│  └─ Button (BtnQrCard: panel-qr-card.png, Bottom-Right)
│     └─ VBoxContainer
│        ├─ TextureRect (QrCodeDynamic: 160×160 白底黑碼，runtime 生成)
│        └─ HBoxContainer (icon-phone.png + icon-gear.png, 28×28)
```

### `02_Setup.tscn`（參考藍圖：`02-setup-blueprint.jpg`）
```text
Control (Full Rect)
├─ TextureRect (BgStudio)
└─ MarginContainer (TV Safe Area)
   └─ VBoxContainer
      ├─ HBoxContainer (TopBar: 小版百獸台標誌 | "隊伍設定" | Stepper "< 4 隊 >" | BtnSettings 齒輪)
      ├─ HBoxContainer (TeamCardsRow: 2–8 隊動態排列，預設 4 張 card-team-*.png + portrait.webp)
      ├─ HBoxContainer (RulePreviewRow: focus_mode=NONE，4 枚 panel-pill-glass 顯示後端規則：90s / 2回合/隊 / ×3 / −1)
      └─ Button (BtnStartGame: btn-gold.png, "開始遊戲")
```

### `03_Play.tscn`（參考藍圖：`03-play-blueprint.jpg`）
```text
Control (Full Rect)
├─ TextureRect (BgStudio)
└─ MarginContainer (TV Safe Area)
   ├─ HBoxContainer (TopHud)
   │  ├─ PanelContainer (TeamRoundPill: portrait 縮圖 + "青蛙隊 · 第 1/2 回合")
   │  ├─ TextureButton (BtnUndo: btn-orb-glass.png + icon-undo.png)
   │  ├─ Control (Spacer)
   │  ├─ TextureRect (MiniLogo: 百獸台)
   │  ├─ Control (Spacer)
   │  └─ Control (TimerRing: timer-ring-bezel.webp + TextureProgressBar + Label "78")
   ├─ HBoxContainer (CenterStage: 左側角色動畫節點 35% | 右側 panel-word-card.png 65%，僅顯示題目大字，無分類/難度、無即時分數)
   └─ HBoxContainer (BottomActionDock, Center-Aligned, gap=36px)
      ├─ Button (BtnFoul: btn-red.png + icon-cross.png, 300×104)
      ├─ Button (BtnCorrect: btn-green.png + icon-check.png + btn-focus-ring.png, 360×120 主視覺最高最寬)
      └─ Control (SkipWrap, 300×104)
         ├─ Button (BtnSkip: btn-amber.png + icon-skip.png)
         └─ PanelContainer (SkipBadge: badge-skip-count.png，錨定右上角 (-12, -16)，顯示 "×3" / "×10" / "∞"；歸零時變 "×0" 並將 BtnSkip 設灰階 disabled)
```

### `04_Result.tscn`（參考藍圖：`04-result-blueprint.jpg`）
- 頂部 `本場冠軍` 燈泡橫幅；中央三級頒獎台（1st 金中、2nd 銀左、3rd 銅右，使用 `-correct.webp` 慶祝精靈圖＋`trophy.webp`）；底部居中並列 `再玩一局`（金鍵預設焦點）與 `返回主頁`（深藍鍵）。

### `05_SettingsBackend.tscn`（參考藍圖：`05-settings-backend-blueprint.jpg`）
- 背景加模糊暗罩；中央 `panel-modal-glass.png` 採雙欄佈局：左欄大尺寸動態 QR 碼（`280×280`）＋「手機掃碼進入後端」＋區網 URL＋連線同步綠燈膠囊；右欄 `背景音樂`（`toggle-on/off`）、`遊戲音效`（`toggle-on/off`）、`重新同步題庫`（`btn-royal-blue.png` 預設焦點）；底欄極簡文字 `規則與題庫由後端管理 · 按「返回」關閉`。

### `06_Pause.tscn`（參考藍圖：`06-pause-blueprint.jpg`）
- 居中精簡彈窗，垂直排列 `繼續遊戲`（預設金框焦點）、`重新開始`、`返回主頁`，底部極簡提示 `按「返回」繼續`。

---

## 6. 自訂後端同步合約（無分類／無難度）

Godot 啟動時與點擊「重新同步題庫」時向本地／自訂後端拉取單一設定檔（例如 `GET /api/config`）：

```json
{
  "backend_url": "http://192.168.1.88:8080",
  "rules": {
    "round_seconds": 90,
    "rounds_per_team": 2,
    "max_skips": 3,
    "foul_penalty": -1
  },
  "teams_override": [],
  "words": ["茶餐廳", "打邊爐", "叮叮車", "菠蘿油", "維多利亞港"]
}
```

- `max_skips = -1` 時，`03_Play` 右上角角標顯示 `∞` 且不限次；`max_skips = 0` 時隱藏或鎖定跳過鍵。
- `foul_penalty = 0` 時，犯規僅切題並播放犯規音效，不彈 `-1` 扣分飄字。
- **零即時分數原則**：回合進行中嚴禁顯示目前得分與連擊數，僅於回合結束或 `04_Result` 揭曉總分。

---

## 7. 動畫節奏與 5 幕頒獎時間軸

- **主舞台按鍵回饋**：
  - `✓ 正確`：按鈕彈跳 + 角色切換 `-correct.webp` 0.6s + 題卡向左快速飛出新題滑入（`0.18s`, `EASE_OUT`）。
  - `✕ 犯規`：按鈕震動 + 角色切換 `-foul.webp` 0.6s + 若 `foul_penalty < 0`，在犯規鍵上方飄出紅色 `-1` 浮動字（`0.7s` 上浮淡出）。
  - `⏭ 跳過`：右上角 `×N` 數字彈跳縮放（`1.3x → 1.0x`）+ 角色切換 `-skip.webp` 0.5s + 換題。
- **倒數最後 10 秒**：右上金色計時環外圈轉紅脈衝（`1.0Hz`）＋心跳提示音。
- **結算 5 幕揭曉**（任意按 `確定` 立即跳至第 5 幕）：`0.0s` 舞台暗場聚光 → `0.6s` 第 3 名升台 → `1.4s` 第 2 名升台 → `2.3s` 鼓聲揭曉冠軍與金盃撒花 → `3.2s` 顯示底部按鈕並自動聚焦 `再玩一局`。

---

## 8. 視覺 QA 驗收清單（防走樣守門）

每次 Build 必須在 `1920×1080` 截圖核對以下 8 項：
1. 所有互動按鈕、QR 碼、計時環均在 `96px / 54px` 安全區內，無貼邊。
2. 全程不出現任何 `OK`、`LB`/`RB`/`Y`/`B`、底部遙控鍵說明列或虛擬返回鍵。
3. 小雞隊黃色卡片文字必為 `#3A1F00`，對比度達標。
4. 主舞台題目卡絕無分類標籤、難度星級或即時分數。
5. 主舞台三鍵固定左 `✕`、中 `✓`（最大＋金框焦點）、右 `⏭`＋右上角 `×N` 角標。
6. `max_skips` 設為 `10` 或 `-1`（`∞`）時，`×10` / `∞` 角標無爆框或遮擋圖符。
7. 8 隻角色 100% 讀取 `team/*.webp`，無拉伸變形（`Keep Aspect Centered`）。
8. 純用 6 鍵遙控器可無死路走完「首頁 → 隊伍設定 → 遊戲 → 暫停 → 結算 → 再玩一局」全流程。

---

## 附錄 A：節目世界觀與 8 位明星店主設定表（供過場字幕／商店介紹統一用）

**節目定位**：《百獸台》是百獸城最紅的黃金檔電視綜藝擂台——邀請全城 8 間人氣爆棚、排晒長龍的名店老闆上電視比手畫腳，爭奪「本場冠軍」金盃與電視台免費黃金時段廣告位！每位老闆都特登著住招牌圍裙、拎住自家鎮店美食上鏡「順便落廣告」，把街坊美食魂帶上最華麗的錄影廠大舞台。

| 精靈檔名 | 預設隊名 | 人氣名店設定 | 角色性格關鍵字 | 勝利／過場短句參考 |
| :--- | :--- | :--- | :--- | :--- |
| `frog` | 青蛙隊 | 宇治抹茶雪糕專門店老闆 | 元氣滿滿、動作最誇張 | 「抹茶雪糕配金盃，正！」 |
| `fox` | 狐狸隊 | 深夜排隊濃湯拉麵店長 | 機靈搶答、勝負欲極強 | 「呢碗冠軍拉麵我拎硬！」 |
| `penguin` | 企鵝隊 | 彩虹手工雪條冰室老闆 | 呆萌冷面笑匠、節奏最穩 | 「冷靜啲，呢題一定中！」 |
| `octopus` | 章魚隊 | 夜市爆汁章魚燒達人 | 手腳最快、八爪齊飛演戲 | 「八隻手一齊做動作點會輸！」 |
| `chick` | 小雞隊 | 元氣玉子燒早午餐主理人 | 熱血新人、容易激動跳腳 | 「俾啲時間，我演到㗎！」 |
| `bunny` | 小兔隊 | 人氣打卡法式甜品店主 | 精靈甜美、擅長神還原表情 | 「呢個動作夠晒優雅啦掛！」 |
| `dolphin` | 海豚隊 | 海鮮燒烤吧人氣店長 | 氣氛擔當、全場最識搞氣氛 | 「全場跟我一齊拍手！」 |
| `bear` | 小熊隊 | 炭燒漢堡扒專門店大廚 | 沉穩大力士、反差萌演繹 | 「放心交俾我慢慢演！」 |
