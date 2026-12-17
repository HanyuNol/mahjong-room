/* 大众麻将 Service Worker：只缓存应用壳与静态资源，支持本地单机离线打开。 */
const CACHE_VERSION = 'mahjong-shell-v1';
const TILE_SUITS = ['m', 'p', 's'];
const STATIC_PRECACHE = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  ...TILE_SUITS.flatMap((suit) =>
    Array.from({ length: 9 }, (_, index) => `/tiles/${index + 1}${suit}.png`),
  ),
  ...Array.from({ length: 7 }, (_, index) => `/tiles/z${index + 1}.png`),
  ...Array.from({ length: 8 }, (_, index) => `/tiles/f${index + 1}.png`),
];
// 构建时由 vite.config.ts 注入带 hash 的主包/样式/Worker 文件名。
const PRECACHE_BUILD_ASSETS = [];
const PRECACHE_URLS = [...new Set([...STATIC_PRECACHE, ...PRECACHE_BUILD_ASSETS])];
const BYPASS_PREFIXES = ['/matchmake', '/health', '/api'];

function shouldBypass(url) {
  return BYPASS_PREFIXES.some(
    (prefix) => url.pathname === prefix || url.pathname.startsWith(`${prefix}/`),
  );
}

async function networkFirstNavigation(request) {
  try {
    const response = await fetch(request);
    if (response && response.ok && response.type === 'basic') {
      const cache = await caches.open(CACHE_VERSION);
      await cache.put('/index.html', response.clone());
    }
    return response;
  } catch {
    const cache = await caches.open(CACHE_VERSION);
    // 静态资源响应可能带 Vary: Accept-Encoding，离线匹配时忽略 Vary 才能命中预缓存。
    const cached =
      (await cache.match('/index.html', { ignoreVary: true })) ||
      (await cache.match('/', { ignoreVary: true }));
    return cached || Response.error();
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE_VERSION);
  const cached = await cache.match(request, { ignoreVary: true });
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response && response.ok && response.type === 'basic') {
      await cache.put(request, response.clone());
    }
    return response;
  } catch (error) {
    const fallback = await cache.match(request, { ignoreSearch: true, ignoreVary: true });
    if (fallback) return fallback;
    throw error;
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_VERSION);
      await cache.addAll(PRECACHE_URLS);
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith('mahjong-shell-') && key !== CACHE_VERSION)
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (shouldBypass(url)) return;
  if (
    request.headers &&
    typeof request.headers.has === 'function' &&
    request.headers.has('authorization')
  ) {
    return;
  }
  if (request.mode === 'navigate') {
    event.respondWith(networkFirstNavigation(request));
    return;
  }
  event.respondWith(cacheFirst(request));
});
