/* 百獸台 service worker
   策略：
   - 導航（HTML）／頁面：network-first → 有網一定攞最新版，離線先用快取
   - 圖片、音效：cache-first（檔名不變、內容少變）
   - /api/*：唔攔，永遠直上網絡（題庫唯一真相源在雲端）
*/
const CACHE = "beast-v39";
const SHELL = [
  "/", "/edit", "/credits",
  "/src/styles/index.css", "/src/main.ts",
  /* index.css 只是 9 條 @import 的聚合器；拆檔後 9 個分片要一併預快取，
     否則 cache-first 下首次離線載入會 miss 掉分片、整個樣式失效。 */
  "/src/styles/tokens.css", "/src/styles/base.css", "/src/features/home/home.css", "/src/features/setup/setup.css",
  "/src/styles/buttons.css", "/src/features/play/play.css", "/src/features/play/screens.css",
  "/src/features/result/result.css", "/src/styles/responsive.css",
  "/manifest.json",
  "/icon-192.png", "/icon-512.png", "/apple-touch-icon.png", "/favicon.ico",
  "/art/ui/studio-bg.webp", "/art/ui/logo-beasttv.webp", "/art/ui/trophy-crown.webp",
  "/art/ui/btn-orb-glass.webp", "/art/ui/logo-marquee.webp", "/art/ui/trophy.webp",
  "/art/ui/podium-1st.webp", "/art/ui/podium-2nd.webp", "/art/ui/podium-3rd.webp",
  "/art/ui/btn-gold.webp", "/art/ui/btn-red.webp", "/art/ui/btn-amber.webp",
  "/art/ui/btn-green.webp", "/art/ui/btn-glass.webp", "/art/ui/btn-blue-orb.webp",
  "/art/ui/timer-ring-bezel.webp", "/art/ui/console-frame.webp",
  "/art/team/frog.webp", "/art/team/fox.webp", "/art/team/penguin.webp", "/art/team/octopus.webp",
  "/art/team/chick.webp", "/art/team/bunny.webp", "/art/team/dolphin.webp", "/art/team/bear.webp",
  /* 只預快取「核心四聲」(SFX_CORE)：tap/ding/whoosh/tick ≈ 29KB。
     其餘音效由 cacheFirst 首次使用時自動入快取——原本一次過預載 337KB，白等 307KB。 */
  "/sfx/dingdong.mp3", "/sfx/whoosh.mp3", "/sfx/tick.mp3", "/sfx/tap.mp3"
];

self.addEventListener("install", e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await Promise.all(SHELL.map(u => c.add(u).catch(() => {})));
    self.skipWaiting();
  })());
});

self.addEventListener("activate", e => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)));
    self.clients.claim();
  })());
});

async function networkFirst(req, timeout = 2500) {
  const c = await caches.open(CACHE);
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeout);
    let res;
    try {
      res = await fetch(req, { signal: ctrl.signal });
    } finally {
      clearTimeout(t);
    }
    if (res?.ok) {
      c.put(req, res.clone()).catch(error => {
        console.error("Failed to cache network response:", error);
      });
    }
    return res;
  } catch {
    // 網絡失敗：改為讀快取，冇快取就回錯誤回應
    const hit = await c.match(req, { ignoreSearch: true });
    return hit || Response.error();
  }
}

async function cacheFirst(req) {
  const c = await caches.open(CACHE);
  const hit = await c.match(req, { ignoreSearch: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (res?.ok) {
    c.put(req, res.clone()).catch(error => {
      console.error("Failed to cache network response:", error);
    });
  }
  return res;
}

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (url.pathname.startsWith("/api/")) return;          // 題庫／API 一律走網絡
  if (req.mode === "navigate") { e.respondWith(networkFirst(req)); return; }
  e.respondWith(cacheFirst(req));
});
