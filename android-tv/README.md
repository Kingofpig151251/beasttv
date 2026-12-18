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
        └── res/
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
