/* 旧域名 zy.yanhuoyiyou.cn 专用「自毁」Service Worker
 * 目的：把滞留在旧域名缓存壳里的浏览器迁移到新域名。
 * 部署位置：/www/wwwroot/starflame-workboard-legacy/sw.js
 * 由 extension/zy.yanhuoyiyou.cn/redirect.conf 的 location = /sw.js 提供，
 * 不参与 rsync --delete，不会被前端构建覆盖。 */
const NEW_ORIGIN = 'https://zy.starflameleap.com'

self.addEventListener('install', (event) => {
  self.skipWaiting()
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k)))).catch(() => {})
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const keys = await caches.keys()
        await Promise.all(keys.map((k) => caches.delete(k)))
      } catch {}
      try {
        await self.clients.claim()
        const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
        for (const client of clients) {
          let target = NEW_ORIGIN
          try {
            const u = new URL(client.url)
            if (u.origin !== NEW_ORIGIN) target = NEW_ORIGIN + u.pathname + u.search + u.hash
          } catch {}
          client.navigate(target).catch(() => {})
        }
      } catch {}
      try {
        await self.registration.unregister()
      } catch {}
    })()
  )
})

// 不拦截任何请求；只要它活着就只是等浏览器更新/或者立即结束
self.addEventListener('fetch', () => {})
