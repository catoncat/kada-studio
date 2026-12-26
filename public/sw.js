const CACHE_PREFIX = "studio-pwa-";
const STATIC_CACHE = `${CACHE_PREFIX}static-v1`;
const MEDIA_CACHE = `${CACHE_PREFIX}media-v1`;
const ACTIVE_CACHES = new Set([STATIC_CACHE, MEDIA_CACHE]);
const MAX_MEDIA_ENTRIES = 160;

const OFFLINE_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>网络已断开</title>
  <style>
    html, body { height: 100%; margin: 0; background: #131315; color: #E4E4E8; font: 14px/1.6 -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif; }
    main { height: 100%; display: grid; place-items: center; padding: 24px; box-sizing: border-box; }
    section { width: 100%; max-width: 360px; padding: 24px; border-radius: 8px; border: 1px solid #2A2A30; background: #1B1B1D; text-align: center; }
    h1 { margin: 0 0 8px; font-size: 16px; color: #F4F4F7; }
    p { margin: 0 0 18px; color: #9E9EA8; font-size: 13px; }
    button { height: 34px; padding: 0 18px; border: 0; border-radius: 5px; background: #C89352; color: #131315; font-weight: 600; cursor: pointer; }
  </style>
</head>
<body>
  <main>
    <section>
      <h1>当前无法连接服务器</h1>
      <p>请检查网络连接后重试，已保存的本地制作进度不会丢失。</p>
      <button type="button" onclick="location.reload()">重新连接</button>
    </section>
  </main>
</body>
</html>`;

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && !ACTIVE_CACHES.has(key))
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

function isStaticAsset(pathname) {
  return (
    pathname.startsWith("/_next/static/") ||
    pathname.startsWith("/shiguang/fonts/") ||
    pathname.startsWith("/shiguang/icons/") ||
    pathname.startsWith("/icons/") ||
    pathname === "/icon.svg"
  );
}

function isStudioMedia(pathname) {
  return (
    pathname.startsWith("/shiguang/samples-thumb/") ||
    pathname.startsWith("/shiguang/walls-thumb/") ||
    pathname.startsWith("/shiguang/walls/") ||
    pathname.startsWith("/shiguang/samples/") ||
    pathname.startsWith("/shiguang/copies/") ||
    pathname.startsWith("/preset-assets/")
  );
}

async function trimCache(cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  const excess = keys.length - maxEntries;
  if (excess <= 0) return;
  await Promise.all(keys.slice(0, excess).map((key) => cache.delete(key)));
}

async function cacheFirst(request, cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response && response.status === 200 && response.type === "basic") {
    cache.put(request, response.clone()).then(() => {
      if (maxEntries) return trimCache(cacheName, maxEntries);
    }).catch(() => {});
  }
  return response;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  const { pathname } = url;
  if (
    pathname.startsWith("/api/") ||
    pathname === "/sw.js" ||
    pathname === "/manifest.webmanifest" ||
    pathname === "/manifest.json"
  ) {
    return;
  }

  if (request.mode === "navigate") {
    if (pathname.startsWith("/login") || pathname.startsWith("/admin")) {
      return;
    }
    event.respondWith(
      fetch(request).catch(
        () =>
          new Response(OFFLINE_HTML, {
            status: 503,
            headers: { "Content-Type": "text/html; charset=utf-8" },
          }),
      ),
    );
    return;
  }

  if (isStaticAsset(pathname)) {
    event.respondWith(cacheFirst(request, STATIC_CACHE, 0));
    return;
  }

  if (isStudioMedia(pathname)) {
    event.respondWith(cacheFirst(request, MEDIA_CACHE, MAX_MEDIA_ENTRIES));
  }
});
