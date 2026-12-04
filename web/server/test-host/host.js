// Usage: /test-host/?open=<docx url>[&frame=/office-frame/docs/<v>/index.html][&lang=en][&theme=dark]
//        /test-host/?module=<pdf|markdown|html|slides|sheets>[&open=<url>][&version=<v>][&readonly=1] (GO-B4/B5/B6)
//        e.g. ?module=pdf&open=/fixtures/sample.pdf (web/fixtures: sample.pdf, sample.md, sample.html)
//        &recovery=1: draft recovery on (CONTRACT C18 / C18a): `init.recovery` carries a non-extractable
//        AES-GCM key and the scope "test-user:<documentId>". Like the real host, the key is persisted
//        (structured clone, never exported) in IndexedDB "uniwork-office-frame-drafts", store "keys",
//        key "test-user": a frame reload, a host page reload and a second tab all get the same key
//        &uniwork=1 grants UniWork AI (`uniworkAi`), its cloud tools (webSearch/imageSearch/imageGeneration)
//        and `aiStart` (fake AI routes, web/server/fake-ai.mjs): the spec hands the panel a job with
//        __host.request('ai.start', {handoffId, text, displayText?}) (UNI-2264); &ai=1 is an alias
//        &images=1 grants `images`: api.images.upload keeps the bytes (__host.uploads()) and answers
//        {imageId, url: /e2e-assets/<name>}; the spec serves that URL with page.route (UNI-1232 A1)
//        &assets=<json> puts {path as written: same-origin URL} into api.open's OpenPayload.assets
//        &resolve=1 offers api.assets.resolve: every path answers /e2e-assets/<last segment>?r=<call number>, a
//        name starting with "gone" is left out; the requests are kept (__host.resolves()) (UNI-1232 A1b)
//        &desktopopen=1 (or &desktopOpen=1) grants `desktopOpen` (A7): the frame's "Open in app" sends `app.open`,
//        kept in __host.appOpens() and answered &appOpen=<launched|installer|unavailable> (default launched)
//        &saveCopy=1 grants `saveCopy` and answers api.saveCopy (the calls are in
//        __host.saveCopies() as {name, bytes} — the byte count) with a new document id;
//        readonly=1&saveCopy=1 models a locked-out editor (save withheld, saveCopy granted,
//        no profile): File > Save as a copy… (UNI-1920, RFSH-5)
//        &comments=1 grants `comments` (commentsLevel edit, a signed-in user) over an in-memory comment list
//        (&posts=<n> seeds n discussion posts); &chrome=discussion,save,pages sends init.chrome for the
//        parts the frame offered in ready.hostChrome (UNI-2918; pages as 'only', UNI-2923); __host.discussion(open) sends discussion.set and
//        the frame's discussion.state events land in __host.events
//        &profile=readOnly sends init.profile: 'readOnly' (a readOnly-profile viewer never gets
//        saveCopy, even granted); &noprint=1 withholds the `print` grant (Ctrl/Cmd+P keeps the
//        browser default)
//
// module (default docs): the frame defaults to /office-frame/<module>/<version|latest>/index.html (docs keeps
// the site root, as before), `init.module` names the module, and the host refuses a frame whose
// `ready.module` (absent = docs) differs, like createDocsFrameHost({ module }) (status "module mismatch").
// Module runs also send `init.user` ({displayName: 'Test User'}); readonly=1 withholds the `save` grant
// (view-only, protocol README "Read-only documents"). No autosave is ever requested (CONTRACT C10).
//
// Test host for the Docs frame (GO-B3 e2e): a minimal, dependency-free
// implementation of the host side of the W2 protocol (web/docs/protocol/types.ts)
// over an in-memory file store. Not the UniWork host (that is W5, packages/views/office).
//
// window.__host (driven by web/e2e):
//   lastSaved()      -> {fileId, name, versionId, bytes: number[]} | null
//   events           -> frame events received ({type, payload})
//   files()          -> [{fileId, name, versionId, size}]
//   request(type, p) -> send a host->frame request (open/save/saveAs/print), resolves with the response
//   send(type, p)    -> send a host->frame event (theme / language / ...)
//   bumpRemote(id)   -> simulate a concurrent server-side save (next frame save conflicts)
//   saveCalls()      -> how many api.save requests arrived (the refused ones too)
//   failNextSave()   -> the next api.save answers a 500 (the save-failure state of the host header)
//   delayNextSave(ms) -> the next api.save is held for ms before it answers, so a test can press Save again
//                       while the first one is still writing (UNI-1984)
//   holdNextReload(ms) -> the next window.pdfApi.readFileChunk in the frame (the renderer's reload after a save
//                       reads the working copy through it, no host request) answers only after ms, so a test
//                       can press Save again inside the post-save reload window (UNI-1984)
//   reloadHold()     -> 'none' | 'armed' | 'held' | 'released': where that hold is
//   cancelNextSave() -> the next api.save is declined {code:'cancelled'} (the host runs its own
//                       name dialog; UNI-1909 S01-V2)
//   rename(id, name)  -> rename in the store and emit file.renamed (UNI-1909 S01B-V1)
//   lastExport()     -> {fileId, name, dataBytes: number[] | null} of the last api.export | null
//   uploads()        -> the api.images.upload requests so far ({fileId, name, mimeType, bytes: number[]})
//   resolves()       -> the api.assets.resolve requests so far ({fileId, paths})
//   addFile(url)     -> fetch a fixture into the store, resolves with its meta (GO-B4)
//   queuePick(id)    -> the next file.pick answers this file (nothing queued = the user cancelled);
//                       file.pick is granted with ?pick=1
//   saveCopies()     -> the api.saveCopy requests so far ({name, bytes: byteLength}), granted
//                       with ?saveCopy=1 (UNI-1920, RFSH-5)
//   newSessionKey()  -> replace the persisted recovery key by a new one (the old drafts stay but cannot be
//                       read any more); the next init carries it
//   signOut()        -> delete the whole frame-drafts database (what the real host does on sign-out)
//   appOpens()       -> the `app.open` payloads received ({feature?}), in order (granted with ?desktopopen=1)
//   documentId       -> the init document's file id

const NS = 'uniwork.office.docs'
const V = 1
const ORIGIN = location.origin
const frame = document.getElementById('frame')
const statusEl = document.getElementById('status')

const files = new Map() // fileId -> {meta, bytes: Uint8Array}
let seq = 0
let lastSaved = null
let lastExport = null
let cancelSaves = 0 // api.save calls still to answer "cancelled" (__host.cancelNextSave)
let saveCalls = 0 // api.save requests received, failed ones included
let failSaves = 0 // api.save calls still to refuse with a 500 (__host.failNextSave)
let saveDelayMs = 0 // hold the next api.save answer this long (__host.delayNextSave)
let reloadHold = 'none' // __host.holdNextReload: none -> armed -> held -> released
const events = []
const uploads = [] // api.images.upload requests: {fileId, name, mimeType, bytes}
const downloads = [] // api.download requests: {bytes}
const appOpens = [] // app.open requests: {feature}
const saveCopies = [] // api.saveCopy requests: {name, bytes: byteLength}
const resolves = [] // api.assets.resolve requests: {fileId, paths}
const picks = [] // fileIds the next file.pick requests answer, in order
const pending = new Map() // id -> {resolve, reject}
let reqSeq = 0

function put(name, bytes, fileId = `f${++seq}`) {
  const prev = files.get(fileId)
  const n = prev ? Number(prev.meta.versionId.slice(1)) + 1 : 1
  const meta = {
    fileId,
    name,
    versionId: `v${n}`,
    etag: `"${fileId}-v${n}"`,
    sizeBytes: bytes.byteLength,
  }
  files.set(fileId, { meta, bytes: bytes.slice() })
  return meta
}

function post(msg) {
  frame.contentWindow.postMessage({ ns: NS, v: V, ...msg }, ORIGIN)
}

function request(type, payload) {
  const id = `h${++reqSeq}`
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    post({ id, kind: 'request', type, payload })
  })
}

const apiError = (code, message, status) => ({ code, message, ...(status ? { status } : {}) })

const handlers = {
  'token.refresh': () => ({ token: `t-${Date.now()}`, tokenExpiresAt: Date.now() + 3_600_000 }),
  'api.open': ({ fileId }) => {
    const f = files.get(fileId)
    if (!f) throw apiError('not_found', `no file ${fileId}`, 404)
    return {
      file: { ...f.meta },
      source: { kind: 'bytes', data: f.bytes.slice().buffer },
      ...(ASSETS ? { assets: ASSETS } : {}),
      ...(LIMITS ? { limits: LIMITS } : {}),
    }
  },
  'api.save': async ({ fileId, data, etag }) => {
    saveCalls += 1
    if (saveDelayMs > 0) {
      const ms = saveDelayMs
      saveDelayMs = 0
      await new Promise((r) => setTimeout(r, ms))
    }
    if (failSaves > 0) {
      failSaves -= 1
      return { ok: false, error: apiError('internal', 'Internal Server Error', 500) }
    }
    if (cancelSaves > 0) {
      cancelSaves -= 1
      // a declined save: the host opens its own name dialog instead (UNI-1909 S01-V2)
      return { ok: false, error: apiError('cancelled', 'cancelled') }
    }
    const f = files.get(fileId)
    if (!f) throw apiError('not_found', `no file ${fileId}`, 404)
    if (etag !== undefined && etag !== f.meta.etag) {
      return { ok: false, error: apiError('conflict', 'document changed on the server', 412) }
    }
    const meta = put(f.meta.name, new Uint8Array(data), fileId)
    lastSaved = { ...meta, bytes: new Uint8Array(data) }
    return { ok: true, file: meta, versionId: meta.versionId }
  },
  'api.saveAs': ({ name, data }) => {
    const meta = put(name, new Uint8Array(data))
    lastSaved = { ...meta, bytes: new Uint8Array(data) }
    return { ok: true, file: meta, versionId: meta.versionId }
  },
  // locked-out editor ("Save as a copy…", UNI-1920): a new document, no re-point of the open one
  'api.saveCopy': ({ name, data }) => {
    saveCopies.push({ name, bytes: new Uint8Array(data).byteLength })
    const meta = put(name, new Uint8Array(data))
    return { documentId: meta.fileId, title: name }
  },
  'api.recents': ({ limit }) => ({
    files: [...files.values()]
      .map((f) => f.meta)
      .reverse()
      .slice(0, limit ?? 20),
  }),
  'file.pick': () => {
    const f = files.get(picks.shift())
    return {
      file: f
        ? { file: { ...f.meta }, source: { kind: 'bytes', data: f.bytes.slice().buffer } }
        : null,
    }
  },
  'api.images.upload': ({ fileId, name, mimeType, data }) => {
    uploads.push({ fileId, name, mimeType, bytes: Array.from(new Uint8Array(data)) })
    return { imageId: `img-${uploads.length}`, url: `/e2e-assets/${name}` }
  },
  'api.download': ({ data }) => {
    downloads.push({ bytes: Array.from(new Uint8Array(data)) })
    return { delivered: true }
  },
  'app.open': (payload) => {
    appOpens.push({ feature: payload?.feature })
    return { outcome: params.get('appOpen') || 'launched' }
  },
  'api.assets.resolve': ({ fileId, paths }) => {
    if (params.get('resolve') !== '1') throw apiError('unsupported', 'api.assets.resolve')
    resolves.push({ fileId, paths: [...paths] })
    const assets = {}
    for (const path of paths) {
      const name = path.split(/[?#]/)[0].split('/').pop()
      if (name && !name.startsWith('gone'))
        assets[path] = `/e2e-assets/${name}?r=${resolves.length}`
    }
    return { assets }
  },
  // &comments=1 (UNI-2918 visual check): an in-memory comment list, kind as stored
  'comments.list': ({ kind }) => ({
    comments: comments.filter((c) => !kind || c.kind === kind),
    mentions: [],
    list_token: `lt${comments.length}`,
    unchanged: false,
  }),
  'comments.create': ({ kind, body, parent_id, anchor }) => {
    const at = new Date().toISOString()
    const comment = {
      id: `c${comments.length + 1}`,
      document_id: initPayload.documentId,
      author_id: 'test-user',
      parent_id: parent_id ?? null,
      body,
      kind: kind ?? 'comment',
      revision: 1,
      anchor: anchor ?? null,
      created_at: at,
      updated_at: at,
      display_name: 'Test User',
    }
    comments.push(comment)
    return { comment }
  },
  'mentions.search': () => ({ candidates: [] }),
  // no server render in the harness: record what the frame sent, answer a stub PDF
  'api.export': ({ fileId, name, data }) => {
    lastExport = {
      fileId: fileId ?? null,
      name,
      dataBytes: data ? Array.from(new Uint8Array(data)) : null,
    }
    return {
      data: new TextEncoder().encode('%PDF-1.4 test-host stub').buffer,
      mimeType: 'application/pdf',
      name,
    }
  },
}

window.addEventListener('message', async (e) => {
  if (e.origin !== ORIGIN || e.source !== frame.contentWindow) return
  const m = e.data
  if (!m || m.ns !== NS || m.v !== V) return
  if (m.kind === 'event') {
    events.push({ type: m.type, payload: m.payload })
    if (m.type === 'ready') {
      const frameModule = m.payload?.module ?? 'docs'
      if (frameModule !== MODULE) {
        statusEl.textContent = `module mismatch: frame ${frameModule}, document ${MODULE}`
        return
      }
      const offered = m.payload?.hostChrome ?? []
      const chrome = {}
      for (const part of CHROME) {
        if (offered.includes(part)) chrome[part] = part === 'pages' ? 'only' : 'host'
      }
      if (Object.keys(chrome).length > 0) initPayload.chrome = chrome
      statusEl.textContent = 'frame ready, sending init'
      try {
        await request('init', initPayload)
        statusEl.textContent = `initialised (${initPayload.documentId})`
      } catch (err) {
        statusEl.textContent = `init failed: ${err.message}`
      }
    }
    return
  }
  if (m.kind === 'response') {
    const p = pending.get(m.id)
    if (!p) return
    pending.delete(m.id)
    if (m.error) p.reject(Object.assign(new Error(m.error.message), m.error))
    else p.resolve(m.payload)
    return
  }
  if (m.kind === 'request') {
    const handler = handlers[m.type]
    try {
      if (!handler) throw apiError('unknown_type', `no handler for ${m.type}`)
      post({ id: m.id, kind: 'response', type: m.type, payload: await handler(m.payload) })
    } catch (err) {
      const error = err && err.code ? err : apiError('internal', String(err?.message ?? err))
      post({ id: m.id, kind: 'response', type: m.type, error })
    }
  }
})

const params = new URLSearchParams(location.search)
const MODULE = params.get('module') || 'docs'
const DEFAULT_NAME = {
  docs: 'Untitled.docx',
  pdf: 'Untitled.pdf',
  markdown: 'Untitled.md',
  html: 'Untitled.html',
  slides: 'Untitled.pptx',
  sheets: 'Untitled.xlsx',
}
const initPayload = {
  protocolVersion: V,
  token: 'test-token',
  tokenExpiresAt: Date.now() + 3_600_000,
  documentId: '',
  workspaceId: 'ws-test',
  apiBase: `${ORIGIN}/api`,
  apiMode: 'host-proxy',
  locale: params.get('lang') || 'zh',
  theme: params.get('theme') === 'dark' ? 'dark' : 'light',
  capabilities: {
    save: true,
    saveAs: true,
    recents: true,
    print: true,
    exportPdf: true,
    exportHtml: true,
  },
  // absent = docs: a docs run sends exactly the pre-module init
  ...(MODULE !== 'docs' ? { module: MODULE, user: { displayName: 'Test User' } } : {}),
}
if (params.get('readonly') === '1') delete initPayload.capabilities.save
if (params.get('saveCopy') === '1') initPayload.capabilities.saveCopy = true
if (params.get('noprint') === '1') delete initPayload.capabilities.print
if (params.get('profile') === 'readOnly') initPayload.profile = 'readOnly'
// uniwork=1 (or its alias ai=1): UniWork AI, the frame's only AI (CONTRACT C16, UNI-2289), with its
// cloud tools and the host's `ai.start`; the frame then calls the fake frame-token AI routes of
// web/server/fake-ai.mjs. Absent = no AI grant (AI hidden).
if (params.get('uniwork') === '1' || params.get('ai') === '1') {
  Object.assign(initPayload.capabilities, {
    uniworkAi: true,
    aiStart: true,
    webSearch: true,
    imageSearch: true,
    imageGeneration: true,
  })
}
if (params.get('pick') === '1') initPayload.capabilities.filePick = true
if (params.get('images') === '1') initPayload.capabilities.images = true
if (params.get('download') === '1') initPayload.capabilities.download = true
if (params.get('sizeUi') === '1') initPayload.capabilities.sizeUi = true
// both spellings: ?desktopopen=1 (the Docs/PDF specs) and ?desktopOpen=1 (the Markdown/HTML specs)
if (params.get('desktopopen') === '1' || params.get('desktopOpen') === '1')
  initPayload.capabilities.desktopOpen = true
const CHROME = (params.get('chrome') || '').split(',').filter(Boolean)
const comments = []
if (params.get('comments') === '1') {
  Object.assign(initPayload.capabilities, { comments: true })
  initPayload.commentsLevel = 'edit'
  initPayload.user = { displayName: 'Test User', id: 'test-user' }
  for (let i = 1; i <= Number(params.get('posts') || 0); i++) {
    const at = new Date(Date.now() - i * 60_000).toISOString()
    comments.push({
      id: `d${i}`,
      document_id: '',
      author_id: 'test-user',
      parent_id: null,
      body: `Discussion post ${i}`,
      kind: 'discussion',
      revision: 1,
      anchor: null,
      created_at: at,
      updated_at: at,
      display_name: 'Test User',
    })
  }
}
const ASSETS = params.get('assets') ? JSON.parse(params.get('assets')) : null
const MAX_BYTES =
  Number(params.get('maxBytes')) > 0 ? Math.floor(Number(params.get('maxBytes'))) : null
const WARN_RATIO =
  Number(params.get('warnRatio')) > 0 && Number(params.get('warnRatio')) < 1
    ? Number(params.get('warnRatio'))
    : 0.9
const LIMITS = MAX_BYTES !== null ? { max_bytes: MAX_BYTES, warn_ratio: WARN_RATIO } : null
if (LIMITS) initPayload.limits = LIMITS

const KEY_DB = 'uniwork-office-frame-drafts'
const KEY_USER = 'test-user'

/** the shared frame database, as the real host opens it: version 1, both stores created if absent */
function openKeyDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(KEY_DB, 1)
    req.onupgradeneeded = () => {
      for (const name of ['drafts', 'keys']) {
        if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name)
      }
    }
    req.onsuccess = () => {
      const db = req.result
      db.onversionchange = () => db.close()
      resolve(db)
    }
    req.onerror = () => reject(req.error)
  })
}

async function keyStore(mode, run) {
  const db = await openKeyDb()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('keys', mode)
      const result = run(tx.objectStore('keys'))
      tx.oncomplete = () => resolve(result.result)
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

function newKey() {
  return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

/** the persisted per-user key, created on first need (what the real host does) */
async function persistedKey(replace) {
  const existing = replace ? undefined : await keyStore('readonly', (s) => s.get(KEY_USER))
  if (existing) return existing
  const key = await newKey()
  await keyStore('readwrite', (s) => s.put(key, KEY_USER))
  return key
}

async function useKey(replace) {
  const key = await persistedKey(replace)
  initPayload.recovery = { key, scope: `${KEY_USER}:${initPayload.documentId}` }
}

const newSessionKey = () => useKey(true)

function signOut() {
  return new Promise((resolve) => {
    const req = indexedDB.deleteDatabase(KEY_DB)
    req.onsuccess = req.onerror = req.onblocked = () => resolve()
  })
}

async function boot() {
  const url = params.get('open')
  if (url) {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`GET ${url} -> ${res.status}`)
    const name = decodeURIComponent(
      new URL(url, location.href).pathname.split('/').pop() || 'document.docx',
    )
    initPayload.documentId = put(name, new Uint8Array(await res.arrayBuffer())).fileId
  } else {
    initPayload.documentId = put(DEFAULT_NAME[MODULE] ?? 'Untitled', new Uint8Array()).fileId
  }
  for (const c of comments) c.document_id = initPayload.documentId
  if (params.get('recovery') === '1') await useKey(false)
  window.__host = {
    module: MODULE,
    documentId: initPayload.documentId,
    newSessionKey,
    signOut,
    lastSaved: () => (lastSaved ? { ...lastSaved, bytes: Array.from(lastSaved.bytes) } : null),
    lastExport: () => lastExport,
    uploads: () => uploads.map((u) => ({ ...u })),
    downloads: () => downloads.map((d) => ({ ...d })),
    appOpens: () => appOpens.map((a) => ({ ...a })),
    saveCopies: () => saveCopies.map((c) => ({ ...c })),
    resolves: () => resolves.map((r) => ({ ...r })),
    events,
    files: () => [...files.values()].map((f) => ({ ...f.meta, size: f.bytes.byteLength })),
    request,
    // host -> frame event, e.g. send('theme', {theme: 'dark'}), send('language', {locale: 'vi'})
    send: (type, payload) => post({ id: `h${++reqSeq}`, kind: 'event', type, payload }),
    addFile: async (url) => {
      const res = await fetch(url)
      if (!res.ok) throw new Error(`GET ${url} -> ${res.status}`)
      const name = decodeURIComponent(new URL(url, location.href).pathname.split('/').pop())
      return put(name, new Uint8Array(await res.arrayBuffer()))
    },
    queuePick: (fileId) => picks.push(fileId),
    discussion: (open) => request('discussion.set', { open }),
    saveCalls: () => saveCalls,
    bumpRemote: (fileId) => {
      const f = files.get(fileId)
      return f ? put(f.meta.name, f.bytes, fileId) : null
    },
    failNextSave: () => {
      failSaves += 1
    },
    /** the next api.save answers only after ms, so the frame's Save stays in flight meanwhile */
    delayNextSave: (ms) => {
      saveDelayMs = ms
    },
    /**
     * the frame's next window.pdfApi.readFileChunk answers only after ms. The frame is same-origin, so the
     * wrapper is installed on its own pdfApi; it restores itself on the first call (one-shot).
     */
    holdNextReload: (ms) => {
      const api = frame.contentWindow.pdfApi
      const read = api.readFileChunk
      reloadHold = 'armed'
      api.readFileChunk = async (...args) => {
        api.readFileChunk = read
        reloadHold = 'held'
        await new Promise((r) => setTimeout(r, ms))
        reloadHold = 'released'
        return read.apply(api, args)
      }
    },
    reloadHold: () => reloadHold,
    /** the next api.save is declined with code "cancelled" (host opens its own dialog) */
    cancelNextSave: () => {
      cancelSaves += 1
    },
    /** rename the file in the store and emit file.renamed, like the host's own rename UI */
    rename: (fileId, name) => {
      const f = files.get(fileId)
      if (!f) return null
      f.meta = { ...f.meta, name }
      post({
        id: `h${++reqSeq}`,
        kind: 'event',
        type: 'file.renamed',
        payload: { file: { ...f.meta } },
      })
      return f.meta
    },
  }
  // docs: the web/docs build at the site root by default; other modules: their /office-frame/ path.
  // ?frame=<path> overrides (MOUNT prefix, a pinned version dir)
  const defaultFrame =
    MODULE === 'docs'
      ? '/index.html'
      : `/office-frame/${MODULE}/${params.get('version') || 'latest'}/index.html`
  frame.src = new URL(params.get('frame') || defaultFrame, location.origin).pathname
}

boot().catch((err) => {
  statusEl.textContent = `boot failed: ${err.message}`
})
