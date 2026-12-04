import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const worker = readFileSync(new URL('../apps/uniai-pwa/sw.js', import.meta.url), 'utf8')

function fixture(scope = 'https://office.example/app/') {
  const events = new Map()
  const stores = new Map()
  const requests = []
  let online = true
  const url = (key) => new URL(typeof key === 'string' ? key : key.url, scope).href
  const caches = {
    keys: async () => [...stores.keys()],
    match: async (key) =>
      [...stores.values()]
        .find((entries) => entries.has(url(key)))
        ?.get(url(key))
        .clone(),
    delete: async (name) => stores.delete(name),
    open: async (name) => {
      if (!stores.has(name)) stores.set(name, new Map())
      const entries = stores.get(name)
      return {
        addAll: async (keys) => {
          for (const key of keys) entries.set(url(key), await fetch(new Request(url(key))))
        },
        match: async (key) => entries.get(url(key))?.clone(),
        put: async (key, response) => entries.set(url(key), response.clone()),
      }
    },
  }
  let responseHeaders = { 'Cache-Control': 'public, max-age=0' }
  let content = 'initial public shell'
  const fetch = async (req) => {
    requests.push(req)
    if (!online) throw new TypeError('offline')
    return new Response(content, { headers: responseHeaders })
  }
  runInNewContext(worker, {
    self: {
      location: new URL('sw.js', scope),
      registration: { scope },
      addEventListener: (name, fn) => events.set(name, fn),
      skipWaiting: async () => {},
      clients: { claim: async () => {} },
    },
    caches,
    fetch,
    URL,
    Request,
    Response,
  })
  const lifecycle = async (name) => {
    let waited
    events.get(name)({
      waitUntil: (promise) => {
        waited = promise
      },
    })
    assert.ok(waited)
    await waited
  }
  const request = async (path, init = {}) => {
    let result
    const pending = []
    events.get('fetch')({
      request: new Request(url(path), init),
      respondWith: (promise) => {
        result = promise
      },
      waitUntil: (p) => pending.push(p),
    })
    const response = await result
    await Promise.all(pending)
    return response
  }
  return {
    caches,
    stores,
    requests,
    lifecycle,
    request,
    setOnline(v) {
      online = v
    },
    serve(value, headers) {
      content = value
      responseHeaders = headers
    },
  }
}

test('the shell precaches its own public files and keeps neighboring caches through upgrades', async () => {
  const f = fixture()
  await Promise.all(
    [
      'calendar-v1',
      'uniai-shell-v16',
      'uniai-shell:%2Fapp%2F:v16',
      'uniai-shell:%2Fpreview%2F:v17',
    ].map((k) => f.caches.open(k)),
  )
  await f.lifecycle('install')
  await f.lifecycle('activate')
  assert.ok(f.stores.has('calendar-v1'))
  assert.ok(!f.stores.has('uniai-shell:%2Fapp%2F:v16'))
  assert.ok(f.requests.some((r) => r.url.endsWith('/app/index.html')))
  assert.ok(f.requests.some((r) => r.url.endsWith('/app/icons/icon-512.svg')))
  assert.ok(
    f.requests.every(
      (r) => r.credentials === 'omit' && new URL(r.url).pathname.startsWith('/app/'),
    ),
  )
  assert.ok(f.stores.has('uniai-shell:%2Fpreview%2F:v17'))
  assert.ok(!f.stores.has('uniai-shell-v16'))
  f.setOnline(false)
  assert.equal(await (await f.request('styles.css')).text(), 'initial public shell')
  assert.equal(
    await (await f.request('fonts/inter-latin-400.woff2')).text(),
    'initial public shell',
  )
})

test('only the registered static URLs participate; account and data requests follow the network', async () => {
  const f = fixture()
  await f.lifecycle('install')
  const before = f.requests.length
  for (const path of [
    'api/projects',
    '../account/',
    '../other/styles.css',
    'fonts/other.woff2',
    'styles.css?private=1',
    'https://cdn.example/styles.css',
  ])
    assert.equal(await f.request(path), undefined)
  for (const init of [
    { method: 'POST' },
    { headers: { Authorization: 'fixture' } },
    { cache: 'no-store' },
    { headers: { 'Cache-Control': 'no-store' } },
    { headers: { Range: 'bytes=0-10' } },
  ])
    assert.equal(await f.request('styles.css', init), undefined)
  assert.equal(f.requests.length, before)
  f.serve('fresh style', { 'Cache-Control': 'public, max-age=60' })
  assert.equal(await (await f.request('styles.css')).text(), 'fresh style')
  f.serve('online only', { 'Cache-Control': 'private, no-store' })
  assert.equal(await (await f.request('styles.css')).text(), 'online only')
  f.setOnline(false)
  assert.equal(await (await f.request('styles.css')).text(), 'fresh style')
})

test('private shell responses at installation are not used as offline content', async () => {
  const f = fixture()
  f.serve('online only', { 'Cache-Control': 'no-store' })
  await f.lifecycle('install')
  f.setOnline(false)
  assert.equal((await f.request('index.html')).type, 'error')
})

test('network content remains available when the cache is inaccessible', async () => {
  const f = fixture()
  await f.lifecycle('install')
  f.caches.open = async () => {
    throw new Error('Storage unavailable')
  }
  f.serve('delivered online', {})
  for (const path of ['styles.css', 'icons/icon-192.svg'])
    assert.equal(await (await f.request(path)).text(), 'delivered online')
  f.setOnline(false)
  assert.equal((await f.request('index.html')).type, 'error')
})

test('install in a preview scope does not retire the production versioned shell', async () => {
  const f = fixture('https://office.example/preview/')
  await f.caches.open('uniai-shell-v16')
  await f.caches.open('uniai-shell:%2Fapp%2F:v15')
  await f.lifecycle('install')
  await f.lifecycle('activate')
  assert.ok(f.stores.has('uniai-shell:%2Fapp%2F:v15'))
  assert.ok(f.stores.has('uniai-shell-v16'))
  f.setOnline(false)
  assert.equal(await (await f.request('index')).text(), 'initial public shell')
})
