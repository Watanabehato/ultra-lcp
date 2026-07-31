/* ============================================================
   UltraLCP Service Worker
   缓存策略：
    - 导航请求（HTML）     → stale-while-revalidate：回访优先从缓存绘制首屏，
                             后台联网刷新缓存（配合服务器 304 协商，刷新很便宜）
    - /assets/ 带哈希产物  → cache-first（immutable，永不回源）
    - /img/ 图片          → stale-while-revalidate
    - /vendor/ 第三方 SDK  → stale-while-revalidate

   构建期由 vite 插件注入：
    - BUILD_ID   ：每次构建变化，触发新 SW 安装并清理旧版本缓存
    - PRECACHE   ：本次构建的首屏关键资产清单（入口 JS / react-vendor / CSS / hero 图）
   ============================================================ */

const BUILD_ID = '__ULTRA_LCP_BUILD__'
const CACHE_PREFIX = 'ultra-lcp-' + BUILD_ID
const ASSET_CACHE = CACHE_PREFIX + '-assets'
const RUNTIME_CACHE = CACHE_PREFIX + '-runtime'

// 构建期由 vite 插件把下面 const 右侧的占位符替换为本构建的首屏关键资产清单。
// 用相对 URL（./…）：GitHub Pages 子路径 /ultra-lcp/ 与本地 root 都能正确解析。
const PRECACHE = __ULTRA_LCP_PRECACHE__

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(ASSET_CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      // 跳过等待：让新版本立即接管
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      // 只保留当前 BUILD_ID 的两个缓存，其余全部删除（避免旧哈希资产无界累积）
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== ASSET_CACHE && k !== RUNTIME_CACHE).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  )
})

async function cacheFirst(req) {
  const cached = await caches.match(req)
  if (cached) return cached
  const res = await fetch(req)
  if (res.ok && res.type === 'basic') {
    const copy = res.clone()
    const cache = await caches.open(ASSET_CACHE)
    cache.put(req, copy)
  }
  return res
}

async function staleWhileRevalidate(req) {
  const cache = await caches.open(RUNTIME_CACHE)
  const cached = await cache.match(req)
  // 缓存优先返回；同时后台联网刷新缓存（失败则静默）
  const network = fetch(req)
    .then(async (res) => {
      if (res.ok && res.type === 'basic') {
        const copy = res.clone()
        await cache.put(req, copy)
      }
      return res
    })
    .catch(() => cached)
  return cached || network
}

async function staleWhileRevalidateNav(req) {
  const cache = await caches.open(ASSET_CACHE)
  const cached = await cache.match(req)
  const network = fetch(req)
    .then(async (res) => {
      if (res.ok && res.type === 'basic') {
        const copy = res.clone()
        await cache.put(req, copy)
      }
      return res
    })
    .catch(() => cached)
  return cached || network
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return // 跨域交给浏览器默认（第三方 SDK 演示用）

  if (request.mode === 'navigate') {
    event.respondWith(staleWhileRevalidateNav(request))
  } else if (url.pathname.startsWith('/assets/')) {
    event.respondWith(cacheFirst(request))
  } else if (url.pathname.startsWith('/img/')) {
    event.respondWith(staleWhileRevalidate(request))
  } else if (url.pathname.startsWith('/vendor/')) {
    event.respondWith(staleWhileRevalidate(request))
  }
})
