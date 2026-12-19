# Beast TV — Android TV WebView 外殼

極簡的 Android TV 專案：以全螢幕 `WebView` 載入 Beast TV 網頁版，支援遙控器操作、電視橫向全螢幕、保持螢幕常亮，並把遙控器 Back 鍵轉成網頁的 `Escape` 鍵事件。只使用 Android framework（`Activity` + `WebView`），沒有 AndroidX 或其他第三方依賴，也不改動 `src/`、`css/`、`app.ts`、`tests/` 等前端檔案。

## 專案結構

```
android-tv/
├── settings.gradle.kts
├── build.gradle.kts
├── gradle.properties
├── gradlew / gradlew.bat / gradle/wrapper/
├── README.md
└── app/
    ├── build.gradle.kts
    ├── proguard-rules.pro
    └── src/main/
        ├── AndroidManifest.xml
        ├── java/com/beasttv/tv/MainActivity.kt
        ├── java/com/beasttv/tv/LocalControlServer.kt   # 區網設定 HTTP 伺服器 + JS Bridge
        └── res/
            ├── raw/control_page.html        # 手機設定頁（單一 HTML，內嵌 CSS/JS）
            ├── drawable/tv_banner.png              # 320x180 TV banner
            ├── mipmap-mdpi/ic_launcher.png         # 48x48
            ├── mipmap-hdpi/ic_launcher.png         # 72x72
            ├── mipmap-xhdpi/ic_launcher.png        # 96x96
            ├── mipmap-xxhdpi/ic_launcher.png       # 144x144
            ├── mipmap-xxxhdpi/ic_launcher.png      # 192x192
            ├── values/strings.xml
            └── values/styles.xml
```

`tv_banner.png` 與各尺寸 `ic_launcher.png` 均由專案根目錄的 `icon-512.png` 產生（banner 為 320×180，左側圓角圖示加上「Beast TV」字樣）。

## 行為設定

- **橫向與全螢幕**：Activity 固定 `landscape`，進入沉浸式全螢幕（隱藏狀態列／導覽列），失去焦點後自動重新隱藏。
- **保持螢幕常亮**：`FLAG_KEEP_SCREEN_ON`。
- **WebView**：啟用 JavaScript、DOM Storage、`useWideViewPort = true`、`loadWithOverviewMode = true`、`mediaPlaybackRequiresUserGesture = false`（允許自動播放音效）；`AndroidManifest.xml` 明確啟用硬體加速（`android:hardwareAccelerated="true"`）。導覽規則：只有與 `BEASTTV_URL` 相同 host 的 http/https 留在 WebView；其餘外部 http/https 連結以系統瀏覽器（`Intent.ACTION_VIEW`）開啟；其他 scheme（`intent:`、`file:` 等）一律阻擋；iframe 等子框架載入照常交由 WebView 處理。
- **啟動網址**：直接載入 `BuildConfig.BEASTTV_URL`（預設 `https://beasttv.vercel.app/tv`，不再附加 `?tv=1`）。
- **遙控器 Back 鍵**：在 `dispatchKeyEvent` 攔截 `KEYCODE_BACK`，以 `evaluateJavascript` 派送 `KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true })`。事件在 `document` 上派送並冒泡到 `window`，因此 `app.ts` 的 `document` 監聽器與 `window` 監聽器都能收到。
  - 網頁有處理（呼叫 `preventDefault()`，例如遊戲中關閉面板或返回上一步）→ 留在 App。
  - 網頁沒有處理（首頁等沒有可返回的畫面）→ `finish()` 退出 App。
- **AndroidManifest**：`android:allowBackup="false"`（避免 WebView 的 localStorage 等資料被備份帶走）；`android:hardwareAccelerated="true"`；`INTERNET` 權限；`android.software.leanback` 與 `android.hardware.touchscreen` 皆 `required="false"`；同時宣告 `LEANBACK_LAUNCHER` 與一般 `LAUNCHER` 入口；`android:banner="@drawable/tv_banner"`、`android:icon="@mipmap/ic_launcher"`。
- **區網設定伺服器**：`LocalControlServer` 於 `onStart`／`onResume` 啟動（可重複呼叫）、`onDestroy` 關閉監聽 socket 與所有連線並立即釋放埠口；只使用標準 `java.net.ServerSocket`，零額外依賴。埠口被佔用時只記錄警告並停用，不影響 App。讀取區網 IPv4 使用 `NetworkInterface`，不需要額外權限（`INTERNET` 已足夠）。遊戲進行中的遙控器操作仍完全由 WebView 內的電視版頁面處理。

## 區網手機設定（Local Control Server）

App 啟動後在區網監聽 `0.0.0.0:8787`，與電視同一個 Wi-Fi 的手機可開啟 `http://<電視區網 IP>:8787/control` 調整設定；免雲端、免帳號、不連外網。

| 路由 | 說明 |
| --- | --- |
| `GET /control` | 繁體中文響應式手機設定頁（單一 HTML，內嵌 CSS/JS，無 CDN）。開啟時 `fetch('/api/config')`，按「儲存設定」`POST /api/config` 並顯示結果。 |
| `GET /api/config` | 回傳目前儲存在 `SharedPreferences`（`beasttv_local_config`／`config_json`）的設定 JSON；尚未儲存時回傳預設值。 |
| `POST /api/config` | 驗證 JSON 後保存（body 上限 64 KB），回傳 `200 { "ok": true, "config": { ... } }`；無效設定回 `400 { "ok": false, "error": "..." }`。成功後在主執行緒透過 `webView.evaluateJavascript` 呼叫 `window.__onBeastTvConfigUpdate && window.__onBeastTvConfigUpdate(<config json>)`。 |
| 其他 | 未知路徑 `404`；非 `GET`／`POST` 方法 `405`；所有回應皆帶 `Cache-Control: no-store`。 |

設定欄位（未提供的欄位沿用目前設定，第一次儲存則用預設值）：

| 欄位 | 型別／範圍 | 預設 | 說明 |
| --- | --- | --- | --- |
| `soundOn` | boolean | `true` | 遊戲音效 |
| `bankId` | string（≤ 64 字元） | `"hk-tw-food"` | 題庫 ID；空字串代表保留電視端預設 |
| `difficulty` | `"all"`／`"easy"`／`"medium"`／`"hard"` | `"all"` | 難度 |
| `turnSeconds` | `30`／`60`／`90`／`120` | `90` | 每回合秒數 |
| `rounds` | 整數 1–5 | `2` | 回合數 |
| `skipLimit` | 整數 -1–10（0 為無限制；-1 為 API 別名，TV 端會視為 0） | `3` | 每回合跳過上限（與 TV 端 `0＝不限` 對齊，手機頁以 0 表示無限制） |
| `foulPenalty` | boolean（亦接受 TV 端 0–5 數字，正規化為 boolean） | `true` | 犯規扣 1 分 |
| `teamCount` | 整數 2–4 | `2` | 隊伍數 |
| `teamNames` | 字串陣列，最多 4 個、每個非空且 ≤ 12 字元 | `["兔兔隊","棕熊隊"]` | 隊名（可選） |

> 與 TV 端 `tv-app.ts` 介面重點：TV 端的 `foulPenalty` 以 0–5 數字儲存（boolean 會轉成 1／0），因此 `saveConfigJson` 送來的數字 `foulPenalty` 會被伺服器接受並正規化為 boolean（0 → `false`，1–5 → `true`）；隊名上限 12 字亦與 TV 端正規化一致。TV 端目前最多支援 3 隊（`MAX_TV_TEAMS = 3`）：若手機選 4 隊，TV 端會 clamp 為 3 隊，下一次由 TV 儲存時會回寫 3 隊。

WebView JavaScript Bridge 掛載為 `window.BeastTvLocal`（僅注入給 WebView 載入的頁面）：

| 方法 | 回傳 | 說明 |
| --- | --- | --- |
| `getControlUrl()` | `string` | `http://<LAN-IP>:8787/control`；伺服器未啟動或找不到區網 IPv4 時回傳空字串。 |
| `getConfigJson()` | `string` | 目前設定 JSON 字串（尚未儲存時為預設值 JSON）。 |
| `saveConfigJson(json)` | `boolean` | 驗證並儲存設定 JSON；成功回傳 `true` 並通知 WebView 套用（`__onBeastTvConfigUpdate`），無效或過大回傳 `false`。 |

設定驗證在伺服器端完成（型別、整數、列舉值、長度上限），未知欄位會被忽略；`POST /api/config` 未提供 `Content-Type` 時仍以 JSON body 解析，方便以 `curl` 測試。更新設定不會中斷遊戲：`__onBeastTvConfigUpdate` 由前端決定何時套用。

## 設定部署網址

預設網址定義在 `gradle.properties` 的 `beasttvUrl`：

```properties
beasttvUrl=https://beasttv.vercel.app/tv
```

有兩種修改方式：

1. 直接修改 `android-tv/gradle.properties` 的 `beasttvUrl=...`。
2. 編譯時以 Gradle property 覆蓋（適合臨時切換或 CI）：

```bash
./gradlew assembleDebug -PbeasttvUrl=https://your-deployment.example.com
```

Windows PowerShell：

```powershell
.\gradlew.bat assembleDebug -PbeasttvUrl=https://your-deployment.example.com
```

`beasttvUrl` 會被寫入 `BuildConfig.BEASTTV_URL`，App 會原樣載入這個網址（不會再附加或改寫查詢參數）。

> 注意：`targetSdk 35` 預設禁止明文 HTTP，部署網址請使用 **HTTPS**。若要在區網用 `http://` 除錯，需自行在 `AndroidManifest.xml` 的 `<application>` 加上 `android:usesCleartextTraffic="true"`。

## 建置需求

- JDK 17（`JAVA_HOME` 指向 JDK 17）
- Android SDK Platform 35（`compileSdk = 35`）
- Android SDK Build-Tools 35.0.0（AGP 8.7.3 預設版本）
- 透過 `ANDROID_HOME` / `ANDROID_SDK_ROOT` 指定 Android SDK，或建立 `android-tv/local.properties`：

```properties
sdk.dir=C\:\\Users\\<user>\\AppData\\Local\\Android\\Sdk
```

（Unix 環境可寫 `sdk.dir=/opt/android-sdk`；`local.properties` 已列於 `.gitignore`。）

工具鏈版本：Gradle Wrapper 8.9、Android Gradle Plugin 8.7.3、Kotlin 2.0.21，`minSdk = 23`、`targetSdk = 35`、`applicationId = "com.beasttv.tv"`。

## 編譯

在 `android-tv/` 目錄執行：

```bash
# macOS / Linux（第一次可能需要 chmod +x gradlew）
chmod +x gradlew
./gradlew assembleDebug
```

```powershell
# Windows
.\gradlew.bat assembleDebug
```

第一次執行 Gradle Wrapper 會下載 Gradle 8.9 與 Android 建置所需依賴。完成後 APK 位於：

```
app/build/outputs/apk/debug/app-debug.apk
```

若要改用本機已安裝的 Gradle（version 8.9+），也可以直接 `gradle assembleDebug`。

## 安裝 / 側載到 Android TV

1. 在電視盒的「開發者選項」開啟 **USB 偵錯 / ADB 偵錯**（部分機型需在「關於」連按版本號開啟開發者模式）。
2. 同一區網可先用 ADB 連線（若機型支援網路 ADB）：

   ```bash
   adb connect <TV-IP>:5555
   adb devices
   ```

   或直接用 USB 線連接電視盒。
3. 安裝 APK：

   ```bash
   adb install -r app/build/outputs/apk/debug/app-debug.apk
   ```

   若出現 `INSTALL_FAILED_UPDATE_INCOMPATIBLE`，因 debug keystore 不同，先 `adb uninstall com.beasttv.tv` 再安裝。
4. 在 Android TV 首頁的應用程式列可見 **Beast TV**（LEANBACK_LAUNCHER），點選即可全螢幕開啟；也可以用指令直接啟動：

   ```bash
   adb shell am start -n com.beasttv.tv/.MainActivity
   ```

## 遙控器操作

- 方向鍵、OK、選單等按鍵直接交給 WebView / 網頁處理。
- Back 鍵：見上方「行為設定」，正常在遊戲或設定流程中會對應網頁的 `Escape`（關閉面板／返回上一步），在首頁按 Back 則沒有可返回的畫面，App 會退出。
- 需要返回桌面時，可按遙控器 Home 鍵，或先在首頁按 Back 退出。

## 備註

- Release 建置目前關閉 minify（`isMinifyEnabled = false`）且未設定 signingConfig，僅供 debug 側載；正式上架需自行產生 keystore 並設定 `signingConfigs`。
- Debug 建置會開啟 `WebView.setWebContentsDebuggingEnabled(true)`，可用 Chrome `chrome://inspect` 除錯。
- 本專案不會更動前端原始碼；TV 版網址由 `BEASTTV_URL` 設定，預設直接載入 `/tv`（Vercel `cleanUrls: true` 的 clean URL，避免多一次 308 重導向）。
