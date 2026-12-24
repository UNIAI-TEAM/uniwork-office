/* UniAI PWA: only the public UI shell is available offline. */
const scope = self.registration.scope
const namespace = 'uniai-shell:' + encodeURIComponent(new URL(scope).pathname) + ':v'
const version = 17
const cacheName = namespace + version
const ASSETS = [
  './',
  './index.html',
  './fonts.css',
  './styles.css',
  './plans.js',
  './office-hub.js',
  './app.js',
  './manifest.webmanifest',
  './icons/icon-192.svg',
  './icons/icon-512.svg',
  './fonts/inter-latin-400.woff2',
  './fonts/inter-latin-500.woff2',
  './fonts/inter-latin-600.woff2',
  './fonts/inter-latin-700.woff2',
  './fonts/inter-latin-ext-400.woff2',
  './fonts/inter-latin-ext-500.woff2',
  './fonts/inter-latin-ext-600.woff2',
  './fonts/inter-latin-ext-700.woff2',
  './fonts/be-vietnam-pro-vietnamese-400.woff2',
  './fonts/be-vietnam-pro-vietnamese-500.woff2',
  './fonts/be-vietnam-pro-vietnamese-600.woff2',
  './fonts/be-vietnam-pro-vietnamese-700.woff2',
]
const assets = new Set(ASSETS.map((path) => new URL(path, scope).href))
const indexAlias = new URL('index', scope).href
const indexHtml = new URL('index.html', scope).href

function mayStore(response) {
  return (
    response.status === 200 &&
    !response.redirected &&
    !/(?:^|,)\s*(?:private|no-store|no-cache)\s*(?:=|,|$)/i.test(
      response.headers.get('Cache-Control') || '',
    ) &&
    !/(?:^|,)\s*(?:cookie|authorization|\*)\s*(?:,|$)/i.test(response.headers.get('Vary') || '')
  )
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(cacheName)
      await Promise.all(
        [...assets].map(async (url) => {
          const request = new Request(url, { credentials: 'omit', cache: 'reload' })
          const response = await fetch(request)
          if (!response.ok) throw new Error('Shell asset unavailable: ' + url)
          if (mayStore(response)) await cache.put(request, response)
        }),
      )
      await self.skipWaiting()
    })(),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        // Versions 1 through 16 predate registration-scoped names.
        const oldVersion = key.startsWith(namespace) ? key.slice(namespace.length) : ''
        if (
          (/^\d+$/.test(oldVersion) && Number(oldVersion) < version) ||
          (new URL(scope).pathname === '/app/' && /^uniai-shell-v(?:[1-9]|1[0-6])$/.test(key))
        )
          await caches.delete(key)
      }
      await self.clients.claim()
    })(),
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  const alias = request.url === indexAlias
  if (
    (!assets.has(request.url) && !alias) ||
    request.method !== 'GET' ||
    request.cache === 'no-store' ||
    /(?:^|,)\s*no-store\s*(?:,|$)/i.test(request.headers.get('Cache-Control') || '') ||
    request.headers.has('Authorization') ||
    request.headers.has('Range')
  )
    return

  const key = alias ? indexHtml : request
  const cached = () =>
    caches
      .open(cacheName)
      .then((cache) => cache.match(key))
      .catch(() => undefined)
  event.respondWith(
    (async () => {
      const cacheFirst = /\/(?:fonts|icons)\/[^/]+$/.test(request.url)
      if (cacheFirst && request.cache !== 'reload') {
        const hit = await cached()
        if (hit) return hit
      }
      try {
        const response = await fetch(new Request(request, { credentials: 'omit' }))
        if (!alias && mayStore(response)) {
          const copy = response.clone()
          event.waitUntil(
            caches
              .open(cacheName)
              .then((cache) => cache.put(request, copy))
              .catch(() => {}),
          )
        }
        return response
      } catch {
        return (await cached()) || Response.error()
      }
    })(),
  )
})
