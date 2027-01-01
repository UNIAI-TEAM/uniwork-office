import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDocsFrameClient, type DocsFrameClient, type DocsFrameClientOptions } from '../client'
import { createDocsFrameHost, type DocsFrameHost, type DocsFrameHostOptions } from '../host'
import { Endpoint, validateOrigins, type RejectInfo } from '../endpoint'
import {
  CAPABILITY_KEYS,
  DocsProtocolError,
  FRAME_EVENT_TYPES,
  FRAME_REQUEST_TYPES,
  HOST_EVENT_TYPES,
  PROTOCOL_NS,
  PROTOCOL_VERSION,
  errorFromHttpStatus,
  isDecimalRevision,
  isFileMeta,
  isOpenRefusedPayload,
  openReplyRevision,
  parseEnvelope,
  type InitPayload,
} from '../types'
import { FakeWindow, ORIGIN, flush, wirePair } from './fake-windows'

const NOW = 1_000_000

function baseInit(over: Partial<InitPayload> = {}): Omit<InitPayload, 'protocolVersion'> {
  return {
    token: 'tok-1',
    tokenExpiresAt: NOW + 10 * 60_000,
    documentId: 'doc-1',
    workspaceId: 'ws-1',
    apiBase: `${ORIGIN}/api`,
    apiMode: 'host-proxy',
    locale: 'vi',
    theme: 'light',
    capabilities: { save: true, saveAs: true, print: true },
    ...over,
  }
}

interface Setup {
  host: DocsFrameHost
  client: DocsFrameClient
  hostWin: FakeWindow
  frameWin: FakeWindow
  hostRejects: RejectInfo[]
  frameRejects: RejectInfo[]
  hostOpts: DocsFrameHostOptions
}

const live: Array<{ dispose(): void }> = []

function setup(
  hostOver: Partial<DocsFrameHostOptions> = {},
  clientOver: Partial<DocsFrameClientOptions> = {},
): Setup {
  const { host: hostWin, frame: frameWin } = wirePair()
  const hostRejects: RejectInfo[] = []
  const frameRejects: RejectInfo[] = []
  const hostOpts: DocsFrameHostOptions = {
    self: hostWin,
    frame: () => frameWin,
    allowedOrigins: [ORIGIN],
    getInit: vi.fn(async () => baseInit()),
    refreshToken: vi.fn(async () => ({ token: 'tok-2', tokenExpiresAt: NOW + 20 * 60_000 })),
    onReject: (r) => hostRejects.push(r),
    timeoutMs: 1_000,
    ...hostOver,
  }
  const host = createDocsFrameHost(hostOpts)
  const client = createDocsFrameClient({
    self: frameWin,
    parent: hostWin,
    allowedOrigins: [ORIGIN],
    capabilities: { save: true, saveAs: true, print: false, exportPdf: true },
    frameVersion: 'test-build',
    now: () => NOW,
    timeoutMs: 1_000,
    onReject: (r) => frameRejects.push(r),
    ...clientOver,
  })
  live.push(host, client)
  return { host, client, hostWin, frameWin, hostRejects, frameRejects, hostOpts }
}

afterEach(() => {
  for (const x of live.splice(0)) x.dispose()
  vi.useRealTimers()
})

describe('handshake', () => {
  it('ready -> init -> ack; token stays private; capabilities are intersected', async () => {
    const { host, client, hostOpts } = setup()
    const ack = await host.whenReady()
    const session = await client.whenInitialized()

    expect(ack).toEqual({
      protocolVersion: PROTOCOL_VERSION,
      frameVersion: 'test-build',
      capabilities: {
        save: true,
        saveAs: true,
        saveCopy: false,
        recents: false,
        filePick: false,
        print: false, // granted by host, not supported by frame
        exportPdf: false, // supported by frame, not granted by host
        exportHtml: false,
        attachments: false,
        images: false,
        webSearch: false,
        imageSearch: false,
        imageGeneration: false,
        desktopOpen: false,
        download: false,
        uniworkAi: false,
        comments: false,
        commentsShareView: false,
        commentsViewVersion: false,
        sizeUi: false,
        aiStart: false,
        mindDocument: false,
      },
    })
    expect(session).toMatchObject({
      documentId: 'doc-1',
      workspaceId: 'ws-1',
      apiMode: 'host-proxy',
    })
    expect(JSON.stringify(session)).not.toContain('tok-1')
    expect(JSON.stringify(client.session)).not.toContain('tok-1')
    expect(await client.getToken()).toBe('tok-1')
    expect(hostOpts.getInit).toHaveBeenCalledWith({
      protocolVersion: PROTOCOL_VERSION,
      frameVersion: 'test-build',
      capabilities: { save: true, saveAs: true, print: false, exportPdf: true },
      instanceId: expect.stringMatching(/^[0-9a-z]+$/),
    })
    expect(host.isReady).toBe(true)
  })

  it('every message on the wire carries ns + v', async () => {
    const { host, client, hostWin, frameWin } = setup()
    await host.whenReady()
    client.setDirty(true)
    await flush()
    const all = [...hostWin.sent, ...frameWin.sent] as Array<{ ns: string; v: number }>
    expect(all.length).toBeGreaterThanOrEqual(3)
    for (const m of all) expect(m).toMatchObject({ ns: PROTOCOL_NS, v: PROTOCOL_VERSION })
  })

  it('re-handshakes with a fresh init when the frame reloads', async () => {
    const { host, hostOpts, hostWin, frameWin } = setup()
    await host.whenReady()
    // a reloaded frame = a new client on the same window
    createDocsFrameClient({
      self: frameWin,
      parent: hostWin,
      allowedOrigins: [ORIGIN],
      capabilities: { save: true },
    }).whenInitialized()
    await flush(60)
    expect(hostOpts.getInit).toHaveBeenCalledTimes(2)
  })

  it('a frame reload in the middle of a handshake restarts it for the new frame', async () => {
    let releaseFirst!: () => void
    let calls = 0
    const getInit = vi.fn(async () => {
      calls += 1
      // the first getInit is slow; the frame reloads meanwhile
      if (calls === 1) await new Promise<void>((r) => (releaseFirst = r))
      return baseInit({ documentId: `doc-${calls}` })
    })
    const onHandshakeError = vi.fn()
    const { host, client, hostWin, frameWin } = setup(
      { getInit, onHandshakeError },
      { readyRetryMs: 10_000 },
    )
    await flush()
    expect(getInit).toHaveBeenCalledTimes(1)
    // the reloaded frame: a new client (new instanceId) on the same window
    client.dispose()
    const reloaded = createDocsFrameClient({
      self: frameWin,
      parent: hostWin,
      allowedOrigins: [ORIGIN],
      capabilities: { save: true },
      readyRetryMs: 10_000,
    })
    live.push(reloaded)
    await expect(reloaded.whenInitialized()).resolves.toMatchObject({ documentId: 'doc-2' })
    expect(getInit).toHaveBeenCalledTimes(2)
    // the stale handshake finishing late changes nothing
    releaseFirst()
    await flush(60)
    expect(host.isReady).toBe(true)
    expect(onHandshakeError).not.toHaveBeenCalled()
    expect(getInit).toHaveBeenCalledTimes(2)
  })

  it('ready retries of the same frame do not restart a handshake in flight', async () => {
    vi.useFakeTimers()
    let release!: () => void
    const getInit = vi.fn(async () => {
      await new Promise<void>((r) => (release = r))
      return baseInit()
    })
    const { host } = setup({ getInit }, { readyRetryMs: 100 })
    await vi.advanceTimersByTimeAsync(1_000) // ~10 ready retries while getInit waits
    expect(getInit).toHaveBeenCalledTimes(1)
    release()
    await vi.advanceTimersByTimeAsync(0)
    await expect(host.whenReady()).resolves.toMatchObject({ protocolVersion: PROTOCOL_VERSION })
    expect(getInit).toHaveBeenCalledTimes(1)
  })

  it('whenInitialized rejects with timeout when no host ever answers ready', async () => {
    vi.useFakeTimers()
    const { host: hostWin, frame: frameWin } = wirePair()
    const client = createDocsFrameClient({
      self: frameWin,
      parent: hostWin,
      allowedOrigins: [ORIGIN],
      capabilities: {},
      readyRetryMs: 100,
      readyMaxAttempts: 5,
    })
    live.push(client)
    let outcome = 'pending'
    void client.whenInitialized().then(
      () => (outcome = 'ok'),
      (e: DocsProtocolError) => (outcome = e.code),
    )
    await vi.advanceTimersByTimeAsync(400)
    expect(outcome).toBe('pending')
    await vi.advanceTimersByTimeAsync(100)
    expect(outcome).toBe('timeout')
    const readies = frameWin.sent.filter((m) => (m as { type: string }).type === 'ready').length
    expect(readies).toBe(5)
  })

  it('whenInitialized rejects at once when the frame is not embedded (parent is itself)', async () => {
    const win = new FakeWindow(ORIGIN)
    win.peer = win
    const client = createDocsFrameClient({
      self: win,
      parent: win,
      allowedOrigins: [ORIGIN],
      capabilities: {},
    })
    live.push(client)
    await expect(client.whenInitialized()).rejects.toMatchObject({ code: 'not_ready' })
    expect(win.sent).toHaveLength(0)
  })

  it('getInit failure surfaces as a handshake error', async () => {
    const onHandshakeError = vi.fn()
    const { host } = setup({
      getInit: async () => Promise.reject(errorFromHttpStatus(403)),
      onHandshakeError,
    })
    await expect(host.whenReady({ timeoutMs: 200 })).rejects.toMatchObject({ code: 'forbidden' })
    expect(onHandshakeError).toHaveBeenCalledWith(expect.objectContaining({ code: 'forbidden' }))
  })

  it('the frame keeps re-sending ready until a late host listens', async () => {
    vi.useFakeTimers()
    const { host: hostWin, frame: frameWin } = wirePair()
    const client = createDocsFrameClient({
      self: frameWin,
      parent: hostWin,
      allowedOrigins: [ORIGIN],
      capabilities: {},
      readyRetryMs: 100,
    })
    live.push(client)
    await vi.advanceTimersByTimeAsync(250) // ready x3 into the void
    const host = createDocsFrameHost({
      self: hostWin,
      frame: () => frameWin,
      allowedOrigins: [ORIGIN],
      getInit: async () => baseInit(),
      refreshToken: async () => ({ token: 'x', tokenExpiresAt: 0 }),
    })
    live.push(host)
    await vi.advanceTimersByTimeAsync(100)
    await expect(client.whenInitialized()).resolves.toMatchObject({ documentId: 'doc-1' })
    const readies = frameWin.sent.filter((m) => (m as { type: string }).type === 'ready').length
    await vi.advanceTimersByTimeAsync(1_000)
    expect(frameWin.sent.filter((m) => (m as { type: string }).type === 'ready').length).toBe(
      readies,
    )
  })
})

describe('origin and source checks', () => {
  it('rejects wildcard / malformed allowed origins at construction', () => {
    const { host: hostWin, frame: frameWin } = wirePair()
    const mk = (allowedOrigins: string[]) => () =>
      createDocsFrameHost({
        self: hostWin,
        frame: () => frameWin,
        allowedOrigins,
        getInit: async () => baseInit(),
        refreshToken: async () => ({ token: 'x', tokenExpiresAt: 0 }),
      })
    expect(mk(['*'])).toThrow(/invalid allowed origin/)
    expect(mk(['null'])).toThrow(/invalid allowed origin/)
    expect(mk([`${ORIGIN}/path`])).toThrow(/invalid allowed origin/)
    expect(mk([])).toThrow(/must not be empty/)
  })

  it('validateOrigins returns the first origin, the postMessage targetOrigin', () => {
    expect(validateOrigins([ORIGIN, 'https://other.test'])).toBe(ORIGIN)
  })

  it('targets the first allowed origin captured at construction', () => {
    const { host: hostWin } = wirePair()
    const origins = [ORIGIN]
    const posted: string[] = []
    const ep = new Endpoint({
      self: hostWin,
      peer: () => ({ postMessage: (_m, targetOrigin) => posted.push(targetOrigin) }),
      allowedOrigins: origins,
      idPrefix: 'h',
    })
    origins.length = 0 // a later edit to the caller's array must not change the target
    ep.emit('dirty', { dirty: true })
    expect(posted).toEqual([ORIGIN])
    ep.dispose()
  })

  it('drops messages from another origin even when the source is the peer', async () => {
    const { host, hostWin, frameWin, hostRejects } = setup()
    await host.whenReady()
    const onDirty = vi.fn()
    host.on('dirty', onDirty)
    const msg = {
      ns: PROTOCOL_NS,
      v: PROTOCOL_VERSION,
      id: 'x1',
      kind: 'event',
      type: 'dirty',
      payload: { dirty: true },
    }
    hostWin.deliver(msg, 'https://evil.test', frameWin)
    hostWin.deliver(msg, 'https://app.uniwork.test:8443', frameWin) // port differs = other origin
    await flush()
    expect(onDirty).not.toHaveBeenCalled()
    expect(hostRejects.map((r) => [r.reason, r.origin])).toEqual([
      ['origin', 'https://evil.test'],
      ['origin', 'https://app.uniwork.test:8443'],
    ])
  })

  it('drops messages from another window of the allowed origin', async () => {
    const { host, hostWin, hostRejects } = setup()
    await host.whenReady()
    const onTitle = vi.fn()
    host.on('title', onTitle)
    const sibling = new FakeWindow(ORIGIN)
    const msg = {
      ns: PROTOCOL_NS,
      v: PROTOCOL_VERSION,
      id: 'x1',
      kind: 'event',
      type: 'title',
      payload: { title: 'pwn' },
    }
    hostWin.deliver(msg, ORIGIN, sibling)
    hostWin.deliver(msg, ORIGIN, hostWin) // the page posting to itself
    await flush()
    expect(onTitle).not.toHaveBeenCalled()
    expect(hostRejects.map((r) => r.reason)).toEqual(['source', 'source'])
  })

  it('the frame ignores an init from a foreign origin (token never accepted)', async () => {
    const { frame: frameWin, host: hostWin } = wirePair()
    const rejects: RejectInfo[] = []
    const client = createDocsFrameClient({
      self: frameWin,
      parent: hostWin,
      allowedOrigins: [ORIGIN],
      capabilities: {},
      onReject: (r) => rejects.push(r),
    })
    live.push(client)
    frameWin.deliver(
      {
        ns: PROTOCOL_NS,
        v: PROTOCOL_VERSION,
        id: 'e1',
        kind: 'request',
        type: 'init',
        payload: { ...baseInit({ token: 'stolen' }), protocolVersion: PROTOCOL_VERSION },
      },
      'https://evil.test',
      hostWin,
    )
    await flush()
    expect(client.session).toBeNull()
    expect(rejects).toEqual([expect.objectContaining({ reason: 'origin' })])
  })

  it('silently ignores untagged foreign traffic', async () => {
    const { host, hostWin, frameWin, hostRejects } = setup()
    await host.whenReady()
    hostWin.deliver({ type: 'webpackHotUpdate' }, 'https://ext.test', {})
    hostWin.deliver('hello', ORIGIN, frameWin)
    await flush()
    expect(hostRejects).toEqual([])
  })
})

describe('version mismatch', () => {
  it('host reports a typed error when the frame speaks another version', async () => {
    const onHandshakeError = vi.fn()
    const { host: hostWin, frame: frameWin } = wirePair()
    const host = createDocsFrameHost({
      self: hostWin,
      frame: () => frameWin,
      allowedOrigins: [ORIGIN],
      getInit: vi.fn(async () => baseInit()),
      refreshToken: async () => ({ token: 'x', tokenExpiresAt: 0 }),
      onHandshakeError,
    })
    live.push(host)
    const waiting = host.whenReady({ timeoutMs: 500 })
    hostWin.deliver(
      {
        ns: PROTOCOL_NS,
        v: 2,
        id: 'f1',
        kind: 'event',
        type: 'ready',
        payload: { protocolVersion: 2, capabilities: {} },
      },
      ORIGIN,
      frameWin,
    )
    await expect(waiting).rejects.toBeInstanceOf(DocsProtocolError)
    await expect(waiting).rejects.toMatchObject({
      code: 'version_mismatch',
      details: { remoteVersion: 2, localVersion: PROTOCOL_VERSION },
    })
    expect(onHandshakeError).toHaveBeenCalledTimes(1)
  })

  it('answers a request from another version with a version_mismatch error', async () => {
    const { host, hostWin, frameWin } = setup()
    await host.whenReady()
    frameWin.sent.length = 0
    hostWin.deliver(
      { ns: PROTOCOL_NS, v: 99, id: 'f9', kind: 'request', type: 'api.recents', payload: {} },
      ORIGIN,
      frameWin,
    )
    await flush()
    expect(hostWin.sent.at(-1)).toMatchObject({
      v: PROTOCOL_VERSION,
      id: 'f9',
      kind: 'response',
      type: 'api.recents',
      error: { code: 'version_mismatch' },
    })
  })

  it('frame rejects an init whose protocolVersion differs', async () => {
    const { frame: frameWin, host: hostWin } = wirePair()
    const client = createDocsFrameClient({
      self: frameWin,
      parent: hostWin,
      allowedOrigins: [ORIGIN],
      capabilities: {},
    })
    live.push(client)
    // a host built against another contract that still frames v1 envelopes
    frameWin.deliver(
      {
        ns: PROTOCOL_NS,
        v: PROTOCOL_VERSION,
        id: 'h1',
        kind: 'request',
        type: 'init',
        payload: { ...baseInit(), protocolVersion: 7 },
      },
      ORIGIN,
      hostWin,
    )
    await expect(client.whenInitialized()).rejects.toMatchObject({ code: 'version_mismatch' })
    await flush()
    expect(client.session).toBeNull()
    expect(frameWin.sent.at(-1)).toMatchObject({
      id: 'h1',
      kind: 'response',
      error: { code: 'version_mismatch' },
    })
  })
})

describe('request/response correlation', () => {
  it('matches out-of-order responses to their callers', async () => {
    let releaseFirst!: () => void
    const { host, client } = setup({
      api: {
        'api.recents': async ({ limit }) => {
          if (limit === 1) await new Promise<void>((r) => (releaseFirst = r))
          return { files: [{ fileId: `f${limit}`, name: `n${limit}.docx` }] }
        },
      },
    })
    await host.whenReady()
    const a = client.request('api.recents', { limit: 1 })
    const b = client.request('api.recents', { limit: 2 })
    await expect(b).resolves.toEqual({ files: [{ fileId: 'f2', name: 'n2.docx' }] })
    releaseFirst()
    await expect(a).resolves.toEqual({ files: [{ fileId: 'f1', name: 'n1.docx' }] })
  })

  it('round-trips host->frame requests and binary payloads', async () => {
    const { host, client } = setup()
    const onOpen = vi.fn(async () => ({ opened: true as const, title: 'Report' }))
    client.handleOpen(onOpen)
    client.handleSave(async () => ({
      ok: true,
      file: { fileId: 'f1', name: 'Report.docx', etag: 'e2' },
      versionId: 'v2',
    }))
    client.handleCloseCheck(() => ({ dirty: true, autoSave: false }))
    const bytes = new Uint8Array([0x50, 0x4b, 3, 4]).buffer
    // calls made before the handshake wait for it
    const opened = host.open({
      file: { fileId: 'f1', name: 'Report.docx' },
      source: { kind: 'bytes', data: bytes },
    })
    await expect(opened).resolves.toEqual({ opened: true, title: 'Report' })
    const got = (onOpen.mock.calls[0] as unknown[])[0] as { source: { data: ArrayBuffer } }
    expect([...new Uint8Array(got.source.data)]).toEqual([0x50, 0x4b, 3, 4])
    await expect(host.save({ reason: 'navigate' })).resolves.toMatchObject({
      ok: true,
      versionId: 'v2',
    })
    await expect(host.closeCheck()).resolves.toEqual({ dirty: true, autoSave: false })
  })

  it('ignores a response nobody is waiting for', async () => {
    const { host, hostWin, frameWin, hostRejects } = setup()
    await host.whenReady()
    hostWin.deliver(
      {
        ns: PROTOCOL_NS,
        v: PROTOCOL_VERSION,
        id: 'h404',
        kind: 'response',
        type: 'open',
        payload: { opened: true },
      },
      ORIGIN,
      frameWin,
    )
    await flush()
    expect(hostRejects).toEqual([expect.objectContaining({ reason: 'unexpected_response' })])
  })

  it('maps handler errors to typed errors (HTTP 412 -> conflict)', async () => {
    const { host, client } = setup({
      api: {
        'api.save': async () => {
          throw errorFromHttpStatus(412, 'etag mismatch')
        },
        'api.export': async () => {
          throw new Error('renderer exploded')
        },
      },
    })
    await host.whenReady()
    const save = client.request('api.save', { fileId: 'f1', data: new ArrayBuffer(1), etag: 'e1' })
    await expect(save).rejects.toBeInstanceOf(DocsProtocolError)
    await expect(save).rejects.toMatchObject({
      code: 'conflict',
      status: 412,
      message: 'etag mismatch',
    })
    await expect(
      client.request('api.export', { format: 'pdf', fileId: 'f1' }),
    ).rejects.toMatchObject({
      code: 'internal',
      message: 'renderer exploded',
    })
  })

  it('answers missing handlers with unsupported / unknown_type', async () => {
    const { host, client, hostWin, frameWin } = setup()
    await host.whenReady()
    await expect(
      client.request('image.fetch', { url: 'https://x.test/a.png' }),
    ).rejects.toMatchObject({
      code: 'unsupported',
    })
    hostWin.deliver(
      {
        ns: PROTOCOL_NS,
        v: PROTOCOL_VERSION,
        id: 'f77',
        kind: 'request',
        type: 'future.call',
        payload: {},
      },
      ORIGIN,
      frameWin,
    )
    await flush()
    expect(hostWin.sent.at(-1)).toMatchObject({ id: 'f77', error: { code: 'unknown_type' } })
  })
})

describe('app.open (A7 contract)', () => {
  it('round-trips through the host api handler; the capability defaults to false', async () => {
    const handler = vi.fn(async () => ({ outcome: 'installer' as const }))
    const { host, client } = setup(
      {
        getInit: vi.fn(async () => baseInit({ capabilities: { save: true, desktopOpen: true } })),
        api: { 'app.open': handler },
      },
      { capabilities: { save: true, desktopOpen: true } },
    )
    await host.whenReady()
    await client.whenInitialized()
    expect(client.session?.capabilities.desktopOpen).toBe(true)
    await expect(client.request('app.open', { feature: 'pdf.ocr' })).resolves.toEqual({
      outcome: 'installer',
    })
    expect(handler).toHaveBeenCalledWith({ feature: 'pdf.ocr' }, expect.anything())
  })

  it('an old host without a handler answers unsupported; no grant means capability false', async () => {
    const { host, client } = setup({}, { capabilities: { save: true, desktopOpen: true } })
    await host.whenReady()
    await client.whenInitialized()
    expect(client.session?.capabilities.desktopOpen).toBe(false)
    await expect(client.request('app.open', {})).rejects.toMatchObject({ code: 'unsupported' })
  })

  it('the host rejects a bad payload before the handler runs', async () => {
    const handler = vi.fn(async () => ({ outcome: 'launched' as const }))
    const { host, client } = setup({ api: { 'app.open': handler } })
    await host.whenReady()
    await expect(
      client.request('app.open', { feature: 3 } as unknown as { feature: string }),
    ).rejects.toMatchObject({ code: 'malformed' })
    expect(handler).not.toHaveBeenCalled()
  })
})

describe('api.assets.resolve (A1b contract)', () => {
  it('round-trips through the host api handler', async () => {
    const handler = vi.fn(async () => ({ assets: { 'assets/a.png': '/f/a.png?sig=2' } }))
    const { host, client } = setup({ api: { 'api.assets.resolve': handler } })
    await host.whenReady()
    await client.whenInitialized()
    await expect(
      client.request('api.assets.resolve', { fileId: 'f1', paths: ['assets/a.png'] }),
    ).resolves.toEqual({ assets: { 'assets/a.png': '/f/a.png?sig=2' } })
    expect(handler).toHaveBeenCalledWith(
      { fileId: 'f1', paths: ['assets/a.png'] },
      expect.anything(),
    )
  })

  it('an old host without a handler answers unsupported', async () => {
    const { host, client } = setup({})
    await host.whenReady()
    await client.whenInitialized()
    await expect(
      client.request('api.assets.resolve', { paths: ['assets/a.png'] }),
    ).rejects.toMatchObject({ code: 'unsupported' })
  })

  it('the host rejects 0 or 51 paths before the handler runs', async () => {
    const handler = vi.fn(async () => ({ assets: {} }))
    const { host, client } = setup({ api: { 'api.assets.resolve': handler } })
    await host.whenReady()
    await expect(client.request('api.assets.resolve', { paths: [] })).rejects.toMatchObject({
      code: 'malformed',
    })
    await expect(
      client.request('api.assets.resolve', {
        paths: Array.from({ length: 51 }, (_, i) => `p${i}.png`),
      }),
    ).rejects.toMatchObject({ code: 'malformed' })
    expect(handler).not.toHaveBeenCalled()
  })
})

describe('timeouts and cancellation', () => {
  it('rejects with timeout and clears the pending entry', async () => {
    vi.useFakeTimers()
    const { host, client } = setup({ api: { 'api.recents': () => new Promise(() => {}) } })
    await vi.advanceTimersByTimeAsync(0)
    await host.whenReady()
    const p = client.request('api.recents', {}, { timeoutMs: 250 })
    const settled = expect(p).rejects.toMatchObject({ code: 'timeout', retryable: true })
    await vi.advanceTimersByTimeAsync(250)
    await settled
  })

  it('timeoutMs 0 means no timeout (a request may wait on a user dialog)', async () => {
    vi.useFakeTimers()
    let answer!: (v: { files: [] }) => void
    const { host, client } = setup({
      api: { 'api.recents': () => new Promise((r) => (answer = r)) },
    })
    await vi.advanceTimersByTimeAsync(0)
    await host.whenReady()
    let outcome = 'pending'
    const p = client.request('api.recents', {}, { timeoutMs: 0 }).then(
      () => (outcome = 'resolved'),
      (e: DocsProtocolError) => (outcome = e.code),
    )
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    expect(outcome).toBe('pending')
    answer({ files: [] })
    await vi.advanceTimersByTimeAsync(0)
    await p
    expect(outcome).toBe('resolved')
  })

  it('host.whenReady with timeoutMs 0 waits for the frame', async () => {
    vi.useFakeTimers()
    const { host } = setup({ getInit: vi.fn(() => new Promise<never>(() => {})) })
    let outcome = 'pending'
    void host.whenReady({ timeoutMs: 0 }).then(
      () => (outcome = 'ready'),
      (e: DocsProtocolError) => (outcome = e.code),
    )
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    expect(outcome).toBe('pending')
  })

  it('a timeout also cancels the peer handler (the host can abort its upload)', async () => {
    vi.useFakeTimers()
    let handlerSignal: AbortSignal | undefined
    const { host, client, frameWin } = setup({
      api: {
        'api.save': (_p, ctx) => {
          handlerSignal = ctx.signal
          return new Promise(() => {})
        },
      },
    })
    await vi.advanceTimersByTimeAsync(0)
    await host.whenReady()
    const p = client.request(
      'api.save',
      { fileId: 'f1', data: new ArrayBuffer(1) },
      { timeoutMs: 250 },
    )
    const settled = expect(p).rejects.toMatchObject({ code: 'timeout' })
    await vi.advanceTimersByTimeAsync(0)
    expect(handlerSignal?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(250)
    await settled
    expect(frameWin.sent.at(-1)).toMatchObject({ kind: 'event', type: 'cancel' })
    await vi.advanceTimersByTimeAsync(0)
    expect(handlerSignal?.aborted).toBe(true)
  })

  it('AbortSignal cancels the request and aborts the peer handler', async () => {
    let handlerSignal: AbortSignal | undefined
    const { host, client } = setup({
      api: {
        'api.export': (_p, ctx) => {
          handlerSignal = ctx.signal
          return new Promise(() => {})
        },
      },
    })
    await host.whenReady()
    const ac = new AbortController()
    const p = client.request('api.export', { format: 'pdf', fileId: 'f1' }, { signal: ac.signal })
    await flush()
    expect(handlerSignal?.aborted).toBe(false)
    ac.abort()
    await expect(p).rejects.toMatchObject({ code: 'cancelled' })
    await flush()
    expect(handlerSignal?.aborted).toBe(true)
  })

  it('an already-aborted signal never sends', async () => {
    const { host, client, frameWin } = setup()
    await host.whenReady()
    const before = frameWin.sent.length
    await expect(
      client.request('api.recents', {}, { signal: AbortSignal.abort() }),
    ).rejects.toMatchObject({ code: 'cancelled' })
    expect(frameWin.sent.length).toBe(before)
  })

  it('dispose rejects in-flight requests and stops listening', async () => {
    const { host, client, hostWin } = setup({ api: { 'api.recents': () => new Promise(() => {}) } })
    await host.whenReady()
    const p = client.request('api.recents', {})
    await flush()
    client.dispose()
    await expect(p).rejects.toMatchObject({ code: 'cancelled' })
    host.dispose()
    expect(hostWin.listenerCount).toBe(0)
  })

  it('host.whenReady times out when no frame shows up', async () => {
    vi.useFakeTimers()
    const { host: hostWin, frame: frameWin } = wirePair()
    const host = createDocsFrameHost({
      self: hostWin,
      frame: () => frameWin,
      allowedOrigins: [ORIGIN],
      getInit: async () => baseInit(),
      refreshToken: async () => ({ token: 'x', tokenExpiresAt: 0 }),
    })
    live.push(host)
    const p = host.save({ reason: 'user' }, { timeoutMs: 300 })
    const settled = expect(p).rejects.toMatchObject({ code: 'timeout' })
    await vi.advanceTimersByTimeAsync(300)
    await settled
  })
})

describe('malformed messages', () => {
  it('answers a malformed request with a malformed error', async () => {
    const { host, hostWin, frameWin, hostRejects } = setup()
    await host.whenReady()
    hostWin.deliver(
      {
        ns: PROTOCOL_NS,
        v: PROTOCOL_VERSION,
        id: 'f5',
        kind: 'request',
        type: 'api.save',
        payload: { fileId: 'f1', data: 'not-bytes' },
      },
      ORIGIN,
      frameWin,
    )
    await flush()
    expect(hostWin.sent.at(-1)).toMatchObject({
      id: 'f5',
      kind: 'response',
      error: { code: 'malformed' },
    })
    expect(hostRejects).toEqual([expect.objectContaining({ reason: 'malformed' })])
  })

  it('rejects the caller when the peer answers with a malformed payload', async () => {
    const { host, client } = setup({
      api: { 'api.recents': async () => ({ files: 'nope' }) as never },
    })
    await host.whenReady()
    await expect(client.request('api.recents', {})).rejects.toMatchObject({ code: 'malformed' })
  })

  it('drops tagged garbage without crashing and keeps working', async () => {
    const { host, client, hostWin, frameWin } = setup()
    await host.whenReady()
    for (const junk of [
      { ns: PROTOCOL_NS },
      { ns: PROTOCOL_NS, v: 'one', id: 1, kind: 'x' },
      {
        ns: PROTOCOL_NS,
        v: PROTOCOL_VERSION,
        id: 'a',
        kind: 'event',
        type: 'resize',
        payload: { height: -5 },
      },
    ]) {
      hostWin.deliver(junk, ORIGIN, frameWin)
    }
    const onTitle = vi.fn()
    host.on('title', onTitle)
    client.setTitle('ok')
    await flush()
    expect(onTitle).toHaveBeenCalledWith({ title: 'ok' })
  })
})

describe('events', () => {
  it('frame -> host: dirty (deduplicated), title, resize, saved, error', async () => {
    const { host, client } = setup()
    await host.whenReady()
    const seen: unknown[] = []
    for (const t of ['dirty', 'title', 'resize', 'saved', 'error'] as const) {
      host.on(t, (p) => seen.push([t, p]))
    }
    client.setDirty(true)
    client.setDirty(true)
    client.setDirty(false)
    client.setTitle('Report')
    client.reportHeight(812.4)
    client.reportSaved({
      file: { fileId: 'f1', name: 'R.docx' },
      versionId: 'v3',
      initiatedByFrame: true,
    })
    client.reportError(errorFromHttpStatus(500), true)
    await flush()
    expect(seen).toEqual([
      ['dirty', { dirty: true }],
      ['dirty', { dirty: false }],
      ['title', { title: 'Report' }],
      ['resize', { height: 813 }],
      [
        'saved',
        { file: { fileId: 'f1', name: 'R.docx' }, versionId: 'v3', initiatedByFrame: true },
      ],
      [
        'error',
        {
          error: { code: 'internal', message: 'HTTP 500', status: 500, retryable: true },
          fatal: true,
        },
      ],
    ])
  })

  it('frame -> host: an unchanged dirty flag is sent again only when forced', async () => {
    const { host, client } = setup()
    await host.whenReady()
    const seen: unknown[] = []
    host.on('dirty', (p) => seen.push(p))
    client.setDirty(true)
    client.setDirty(true)
    client.setDirty(true, { force: true })
    client.setDirty(true)
    await flush()
    expect(seen).toEqual([{ dirty: true }, { dirty: true }])
  })

  it('frame -> host: modal open/close (deduplicated, starts closed)', async () => {
    const { host, client } = setup()
    await host.whenReady()
    const seen: unknown[] = []
    host.on('modal', (p) => seen.push(p))
    client.setModal(false)
    client.setModal(true)
    client.setModal(true)
    client.setModal(false)
    await flush()
    expect(seen).toEqual([{ open: true }, { open: false }])
  })

  it('host -> frame: theme, language, file.renamed', async () => {
    const { host, client } = setup()
    await host.whenReady()
    const onTheme = vi.fn()
    const onLang = vi.fn()
    const onRenamed = vi.fn()
    client.onTheme(onTheme)
    client.onLanguage(onLang)
    client.onFileRenamed(onRenamed)
    host.setTheme('dark')
    host.setLanguage('en')
    host.notifyRenamed({ fileId: 'f1', name: 'New.docx' })
    await flush()
    expect(onTheme).toHaveBeenCalledWith('dark')
    expect(onLang).toHaveBeenCalledWith('en')
    expect(onRenamed).toHaveBeenCalledWith({ fileId: 'f1', name: 'New.docx' })
    expect(client.session).toMatchObject({ theme: 'dark', locale: 'en' })
  })
})

describe('token refresh (cookie-free auth)', () => {
  it('refreshes once for concurrent callers when the token is about to expire', async () => {
    const refreshToken = vi.fn(async () => ({ token: 'tok-2', tokenExpiresAt: NOW + 30 * 60_000 }))
    const { host, client } = setup({
      refreshToken,
      getInit: async () => baseInit({ tokenExpiresAt: NOW + 30_000 }), // inside the 60 s lead
    })
    await host.whenReady()
    const tokens = await Promise.all([client.getToken(), client.getToken(), client.getToken()])
    expect(tokens).toEqual(['tok-2', 'tok-2', 'tok-2'])
    expect(refreshToken).toHaveBeenCalledTimes(1)
    expect(refreshToken).toHaveBeenCalledWith('expiring')
    expect(await client.getToken()).toBe('tok-2') // now fresh: no second refresh
    expect(refreshToken).toHaveBeenCalledTimes(1)
  })

  it('a failed refresh rejects as unauthorized', async () => {
    const { host, client } = setup({
      refreshToken: async () => Promise.reject(new Error('session ended')),
      getInit: async () => baseInit({ tokenExpiresAt: NOW }),
    })
    await host.whenReady()
    await expect(client.getToken()).rejects.toMatchObject({ code: 'unauthorized' })
  })

  it('accepts a proactive token.update from the host, ignores an older one', async () => {
    const { host, client } = setup()
    await host.whenReady()
    host.pushToken({ token: 'tok-pushed', tokenExpiresAt: NOW + 50 * 60_000 })
    await flush()
    expect(await client.getToken()).toBe('tok-pushed')
    host.pushToken({ token: 'tok-old', tokenExpiresAt: NOW + 5 * 60_000 })
    await flush()
    expect(await client.getToken()).toBe('tok-pushed')
  })

  it('fetchApi sends the bearer token without cookies and retries once after 401', async () => {
    const calls: Array<{ url: string; auth: string | null; credentials?: RequestCredentials }> = []
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const auth = new Headers(init?.headers).get('Authorization')
      calls.push({ url: String(url), auth, credentials: init?.credentials })
      return new Response(null, { status: auth === 'Bearer tok-1' ? 401 : 200 })
    })
    const { host, client } = setup(
      { getInit: async () => baseInit({ apiMode: 'direct' }) },
      { fetch: fetchMock as unknown as typeof fetch },
    )
    await host.whenReady()
    const res = await client.fetchApi('/files/f1/content', {
      headers: { Accept: 'application/octet-stream' },
    })
    expect(res.status).toBe(200)
    expect(calls).toEqual([
      { url: `${ORIGIN}/api/files/f1/content`, auth: 'Bearer tok-1', credentials: 'omit' },
      { url: `${ORIGIN}/api/files/f1/content`, auth: 'Bearer tok-2', credentials: 'omit' },
    ])
  })

  it('fetchApi never sends the token outside apiBase', async () => {
    const fetchMock = vi.fn()
    const { host, client } = setup({}, { fetch: fetchMock as unknown as typeof fetch })
    await host.whenReady()
    await expect(client.fetchApi('https://evil.test/api/x')).rejects.toMatchObject({
      code: 'forbidden',
    })
    await expect(client.fetchApi(`${ORIGIN}/apix/steal`)).rejects.toMatchObject({
      code: 'forbidden',
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('api requests before init wait for the handshake instead of failing', async () => {
    const { client } = setup({
      api: { 'api.recents': async () => ({ files: [] }) },
    })
    // no await on host.whenReady(): the client queues behind init
    await expect(client.request('api.recents', {})).resolves.toEqual({ files: [] })
  })
})

// ---------------------------------------------------------------- X-02 (UNI-1339)

const REMOTE = {
  document_id: 'doc-1',
  revision: '6',
  version_id: 'v2',
  saved_at: '2026-10-12T10:00:00Z',
}

const bytesOf = (b: ArrayBuffer): number[] => [...new Uint8Array(b)]

/** a host built before X-02: no `api.download` handler, no `aiRun` listener, ignores `versionId` */
function legacyHost(
  hostWin: FakeWindow,
  frameWin: FakeWindow,
  init: Omit<InitPayload, 'protocolVersion'> = baseInit(),
): { ep: Endpoint; rejects: RejectInfo[]; opened: unknown[] } {
  const rejects: RejectInfo[] = []
  const opened: unknown[] = []
  const ep = new Endpoint({
    self: hostWin,
    peer: () => frameWin,
    allowedOrigins: [ORIGIN],
    idPrefix: 'h',
    timeoutMs: 1_000,
    onReject: (r) => rejects.push(r),
  })
  let sent = false
  ep.on('ready', () => {
    if (sent) return
    sent = true
    void ep.request('init', { ...init, protocolVersion: PROTOCOL_VERSION }).catch(() => {})
  })
  // the pre-X-02 answer: the latest version, no `revision`, whatever the frame asked for
  ep.handle('api.open', (p) => {
    opened.push(p)
    return {
      file: { fileId: 'doc-1', name: 'R.docx', versionId: 'v9', etag: '9' },
      source: { kind: 'bytes', data: new Uint8Array([9]).buffer },
    }
  })
  live.push(ep)
  return { ep, rejects, opened }
}

/** a frame built before X-02: answers init and doc.closeCheck, listens to nothing new */
function legacyFrame(
  frameWin: FakeWindow,
  hostWin: FakeWindow,
): { ep: Endpoint; rejects: RejectInfo[]; heard: unknown[] } {
  const rejects: RejectInfo[] = []
  const heard: unknown[] = []
  const ep = new Endpoint({
    self: frameWin,
    peer: () => hostWin,
    allowedOrigins: [ORIGIN],
    idPrefix: 'f',
    timeoutMs: 1_000,
    onReject: (r) => rejects.push(r),
  })
  ep.handle('init', () => ({ protocolVersion: PROTOCOL_VERSION, capabilities: { save: true } }))
  ep.handle('doc.closeCheck', () => ({ dirty: false, autoSave: false }))
  for (const t of ['file.renamed', 'theme', 'language', 'token.update']) {
    ep.on(t, (p) => heard.push([t, p]))
  }
  ep.emit('ready', { protocolVersion: PROTOCOL_VERSION, capabilities: { save: true } })
  live.push(ep)
  return { ep, rejects, heard }
}

describe('X-02 protocol shape', () => {
  const env = (kind: string, type: string, payload: unknown) =>
    parseEnvelope({ ns: PROTOCOL_NS, v: PROTOCOL_VERSION, id: 'x1', kind, type, payload })
  const file = { fileId: 'doc-1', name: 'R.docx' }
  const source = { kind: 'bytes', data: new ArrayBuffer(1) }

  it('keeps PROTOCOL_VERSION 1 and adds the new types and keys', () => {
    expect(PROTOCOL_VERSION).toBe(1)
    expect(HOST_EVENT_TYPES).toContain('doc.remoteVersion')
    expect(FRAME_REQUEST_TYPES).toContain('api.download')
    expect(FRAME_EVENT_TYPES).toContain('aiRun')
    expect(CAPABILITY_KEYS).toEqual(expect.arrayContaining(['download', 'uniworkAi']))
  })

  it('has no `ai` capability: UniWork AI (`uniworkAi`) is the only AI grant (UNI-2289)', () => {
    expect(CAPABILITY_KEYS).not.toContain('ai')
  })

  it('FileMeta.revision is optional and decimal', () => {
    expect(isDecimalRevision('0')).toBe(true)
    expect(isDecimalRevision('18446744073709551615')).toBe(true)
    for (const bad of ['', '07', '-1', '1.5', '1e3', ' 1', 'abc', 6, null]) {
      expect(isDecimalRevision(bad)).toBe(false)
    }
    expect(isFileMeta({ ...file, revision: '12' })).toBe(true)
    expect(isFileMeta(file)).toBe(true)
    expect(isFileMeta({ ...file, revision: 12 })).toBe(false)
    expect(isFileMeta({ ...file, revision: 'v12' })).toBe(false)
  })

  it('api.open: optional versionId; a versionChanged answer must carry the revision', () => {
    expect(env('request', 'api.open', { fileId: 'doc-1', versionId: 'v2' }).ok).toBe(true)
    expect(env('request', 'api.open', { fileId: 'doc-1', versionId: '' }).ok).toBe(false)
    expect(env('response', 'api.open', { file, source }).ok).toBe(true)
    expect(
      env('response', 'api.open', {
        file: { ...file, revision: '7' },
        source,
        versionChanged: true,
      }).ok,
    ).toBe(true)
    expect(env('response', 'api.open', { file, source, versionChanged: true }).ok).toBe(false)
    expect(env('response', 'api.open', { file, source, versionChanged: 'yes' }).ok).toBe(false)
    expect(openReplyRevision({ file: { ...file, revision: '7' } })).toBe('7')
    expect(openReplyRevision({ file })).toBeNull()
  })

  it('doc.remoteVersion, api.download and aiRun validators', () => {
    expect(env('event', 'doc.remoteVersion', REMOTE).ok).toBe(true)
    expect(env('event', 'doc.remoteVersion', { ...REMOTE, author_name: 'An' }).ok).toBe(true)
    expect(env('event', 'doc.remoteVersion', { ...REMOTE, revision: 'abc' }).ok).toBe(false)
    expect(env('event', 'doc.remoteVersion', { ...REMOTE, revision: 6 }).ok).toBe(false)
    expect(env('event', 'doc.remoteVersion', { ...REMOTE, version_id: undefined }).ok).toBe(false)
    expect(env('request', 'api.download', { data: new ArrayBuffer(2) }).ok).toBe(true)
    expect(env('request', 'api.download', { data: 'bytes' }).ok).toBe(false)
    expect(env('response', 'api.download', { delivered: true }).ok).toBe(true)
    expect(env('response', 'api.download', {}).ok).toBe(false)
    expect(env('event', 'aiRun', { state: 'running', run_id: 'r1' }).ok).toBe(true)
    expect(env('event', 'aiRun', { state: 'idle' }).ok).toBe(true)
    expect(env('event', 'aiRun', { state: 'done' }).ok).toBe(false)
    expect(env('event', 'aiRun', { state: 'idle', run_id: 3 }).ok).toBe(false)
  })

  it('download and uniworkAi are effective only when host grant AND frame claim', async () => {
    const both = setup(
      {
        getInit: vi.fn(async () => baseInit({ capabilities: { download: true, uniworkAi: true } })),
      },
      { capabilities: { download: true, uniworkAi: true } },
    )
    expect((await both.client.whenInitialized()).capabilities).toMatchObject({
      download: true,
      uniworkAi: true,
    })
    const hostOnly = setup(
      {
        getInit: vi.fn(async () => baseInit({ capabilities: { download: true, uniworkAi: true } })),
      },
      { capabilities: { save: true } },
    )
    expect((await hostOnly.client.whenInitialized()).capabilities).toMatchObject({
      download: false,
      uniworkAi: false,
    })
  })
})

describe('X-02 new frame -> old host', () => {
  function newFrame(hostWin: FakeWindow, frameWin: FakeWindow) {
    const rejects: RejectInfo[] = []
    const client = createDocsFrameClient({
      self: frameWin,
      parent: hostWin,
      allowedOrigins: [ORIGIN],
      capabilities: { save: true, download: true, uniworkAi: true },
      now: () => NOW,
      timeoutMs: 1_000,
      onReject: (r) => rejects.push(r),
    })
    live.push(client)
    return { client, rejects }
  }

  it('api.open with versionId is accepted; no revision in the reply -> the no-number path', async () => {
    const { host: hostWin, frame: frameWin } = wirePair()
    const old = legacyHost(hostWin, frameWin)
    const { client } = newFrame(hostWin, frameWin)
    await client.whenInitialized()
    const reply = await client.request('api.open', { fileId: 'doc-1', versionId: 'v2' })
    expect(old.opened).toEqual([{ fileId: 'doc-1', versionId: 'v2' }])
    expect(reply.file.revision).toBeUndefined()
    expect(reply.versionChanged).toBeUndefined()
    // never the number the frame asked for (nor the etag): no number at all
    expect(openReplyRevision(reply)).toBeNull()
  })

  it('an old host does not advertise download: the effective capability lacks it', async () => {
    const { host: hostWin, frame: frameWin } = wirePair()
    legacyHost(hostWin, frameWin)
    const { client } = newFrame(hostWin, frameWin)
    const session = await client.whenInitialized()
    expect(session.capabilities.download).toBe(false)
    expect(session.capabilities.uniworkAi).toBe(false)
  })

  it('api.download sent anyway -> unknown_type AND the host onReject hook', async () => {
    const { host: hostWin, frame: frameWin } = wirePair()
    const old = legacyHost(hostWin, frameWin)
    const { client } = newFrame(hostWin, frameWin)
    await client.whenInitialized()
    await expect(
      client.request('api.download', { data: new Uint8Array([1, 2]).buffer }),
    ).rejects.toMatchObject({ code: 'unknown_type' })
    expect(old.rejects).toEqual([
      expect.objectContaining({ reason: 'unknown_type', detail: 'api.download' }),
    ])
  })

  it('aiRun to an old host is dropped silently', async () => {
    const { host: hostWin, frame: frameWin } = wirePair()
    const old = legacyHost(hostWin, frameWin)
    const { client, rejects } = newFrame(hostWin, frameWin)
    await client.whenInitialized()
    const before = hostWin.sent.length // what the host posts back
    client.reportAiRun({ state: 'running', run_id: 'r1' })
    client.reportAiRun({ state: 'idle', run_id: 'r1' })
    await flush()
    expect(old.rejects).toEqual([])
    expect(rejects).toEqual([])
    // nothing came back to the frame
    expect(hostWin.sent.length).toBe(before)
  })
})

describe('X-02 old frame <- new host', () => {
  it('doc.remoteVersion reaches no listener, gets no reply, no reject; closeCheck still works', async () => {
    const { host: hostWin, frame: frameWin } = wirePair()
    const hostRejects: RejectInfo[] = []
    const host = createDocsFrameHost({
      self: hostWin,
      frame: () => frameWin,
      allowedOrigins: [ORIGIN],
      getInit: async () => baseInit({ capabilities: { save: true, download: true } }),
      refreshToken: async () => ({ token: 't', tokenExpiresAt: NOW + 60_000 }),
      onReject: (r) => hostRejects.push(r),
      timeoutMs: 1_000,
    })
    live.push(host)
    const old = legacyFrame(frameWin, hostWin)
    const ack = await host.whenReady()
    // advertising download to an old frame changes nothing
    expect(ack.capabilities).toEqual({ save: true })
    const before = frameWin.sent.length // what the frame posts
    host.notifyRemoteVersion(REMOTE)
    await flush()
    expect(frameWin.sent.length).toBe(before) // the frame answered nothing
    expect(old.rejects).toEqual([])
    expect(old.heard).toEqual([])
    expect(hostRejects).toEqual([])
    await expect(host.closeCheck()).resolves.toEqual({ dirty: false, autoSave: false })
  })
})

describe('X-02 new frame <-> new host', () => {
  it('doc.remoteVersion: this document only; a non-decimal revision is malformed', async () => {
    const { host, client, frameRejects } = setup()
    await host.whenReady()
    await client.whenInitialized()
    const heard: unknown[] = []
    client.onRemoteVersion((p) => heard.push(p))
    host.notifyRemoteVersion({ ...REMOTE, document_id: 'doc-2' })
    host.notifyRemoteVersion({ ...REMOTE, revision: 'abc' })
    host.notifyRemoteVersion({ ...REMOTE, author_name: 'An' })
    await flush()
    expect(heard).toEqual([{ ...REMOTE, author_name: 'An' }])
    expect(frameRejects).toEqual([expect.objectContaining({ reason: 'malformed' })])
  })

  it('aiRun reaches the host listener', async () => {
    const { host, client } = setup()
    await host.whenReady()
    const seen: unknown[] = []
    host.on('aiRun', (p) => seen.push(p))
    client.reportAiRun({ state: 'running', run_id: 'r1' })
    client.reportAiRun({ state: 'idle' })
    await flush()
    expect(seen).toEqual([{ state: 'running', run_id: 'r1' }, { state: 'idle' }])
  })

  it('aiRun with an empty run_id omits the key, so the host accepts the idle', async () => {
    const { host, client, hostRejects } = setup()
    await host.whenReady()
    const seen: unknown[] = []
    host.on('aiRun', (p) => seen.push(p))
    client.reportAiRun({ state: 'running', run_id: '' })
    client.reportAiRun({ state: 'idle', run_id: '' })
    await flush()
    expect(seen).toEqual([{ state: 'running' }, { state: 'idle' }])
    expect(hostRejects).toEqual([])
  })

  it('api.download goes to the host handler; without one it is unsupported', async () => {
    const handler = vi.fn(async () => ({ delivered: true as const }))
    const withHandler = setup({ api: { 'api.download': handler } })
    await withHandler.host.whenReady()
    await expect(
      withHandler.client.request('api.download', { data: new Uint8Array([1, 2]).buffer }),
    ).resolves.toEqual({ delivered: true })
    expect(bytesOf((handler.mock.calls[0] as unknown as [{ data: ArrayBuffer }])[0].data)).toEqual([
      1, 2,
    ])
    await expect(
      withHandler.client.request('api.download', { data: 'x' } as unknown as { data: ArrayBuffer }),
    ).rejects.toMatchObject({ code: 'malformed' })
    expect(handler).toHaveBeenCalledTimes(1)

    const without = setup()
    await without.host.whenReady()
    await expect(
      without.client.request('api.download', { data: new ArrayBuffer(1) }),
    ).rejects.toMatchObject({ code: 'unsupported' })
  })
})

describe('X-02 OQ-P3: api.open for a version that is no longer the head (fake host)', () => {
  /** the OQ-P3 host rule over an in-memory version list (the real host is G5-03w) */
  function fakeDocument() {
    const versions = [
      { id: 'v1', revision: '5', bytes: [1] },
      { id: 'v2', revision: '6', bytes: [2] },
    ]
    const apiOpen = async ({ fileId, versionId }: { fileId: string; versionId?: string }) => {
      if (versionId !== undefined && !versions.some((v) => v.id === versionId)) {
        throw new DocsProtocolError({ code: 'not_found', message: 'no such version' })
      }
      const head = versions[versions.length - 1]! // one read: bytes + revision + id of the head
      return {
        file: { fileId, name: 'R.docx', versionId: head.id, revision: head.revision },
        source: { kind: 'bytes' as const, data: new Uint8Array(head.bytes).buffer },
        ...(versionId !== undefined && versionId !== head.id ? { versionChanged: true } : {}),
      }
    }
    const commit = (id: string, revision: string, bytes: number[]) =>
      versions.push({ id, revision, bytes })
    return { apiOpen, commit }
  }

  it('a commit between the event and api.open -> the head with its own revision', async () => {
    const doc = fakeDocument()
    const { host, client } = setup({ api: { 'api.open': doc.apiOpen } })
    await host.whenReady()
    await client.whenInitialized()
    const events: Array<{ version_id: string; revision: string }> = []
    client.onRemoteVersion((p) => events.push(p))
    host.notifyRemoteVersion(REMOTE)
    await flush()
    doc.commit('v3', '7', [3]) // lands before the frame reloads
    const reply = await client.request('api.open', {
      fileId: 'doc-1',
      versionId: events[0]!.version_id,
    })
    expect(reply.versionChanged).toBe(true)
    expect(reply.file).toMatchObject({ versionId: 'v3', revision: '7' })
    expect(bytesOf((reply.source as { data: ArrayBuffer }).data)).toEqual([3])
    expect(openReplyRevision(reply)).toBe('7')
    expect(openReplyRevision(reply)).not.toBe(events[0]!.revision)
  })

  it('the asked version is still the head -> no flag', async () => {
    const doc = fakeDocument()
    const { host, client } = setup({ api: { 'api.open': doc.apiOpen } })
    await host.whenReady()
    const reply = await client.request('api.open', { fileId: 'doc-1', versionId: 'v2' })
    expect(reply.versionChanged).toBeUndefined()
    expect(reply.file).toMatchObject({ versionId: 'v2', revision: '6' })
    expect(bytesOf((reply.source as { data: ArrayBuffer }).data)).toEqual([2])
  })

  it('an unknown / purged / other-document version is refused with not_found', async () => {
    const doc = fakeDocument()
    const { host, client } = setup({ api: { 'api.open': doc.apiOpen } })
    await host.whenReady()
    await expect(
      client.request('api.open', { fileId: 'doc-1', versionId: 'other-doc-v1' }),
    ).rejects.toMatchObject({ code: 'not_found' })
  })
})

// ---------------------------------------------------------------- doc.blocked (G5-03w, additive)

describe('doc.blocked (G5-03w, additive)', () => {
  const BLOCKED = { document_id: 'doc-1', reason: 'permission_revoked' } as const
  const env = (payload: unknown) =>
    parseEnvelope({
      ns: PROTOCOL_NS,
      v: PROTOCOL_VERSION,
      id: 'b1',
      kind: 'event',
      type: 'doc.blocked',
      payload,
    })

  it('is a host event under PROTOCOL_VERSION 1; any non-empty reason passes, so a newer reason still arrives', () => {
    expect(PROTOCOL_VERSION).toBe(1)
    expect(HOST_EVENT_TYPES).toContain('doc.blocked')
    for (const reason of [
      'permission_revoked',
      'document_deleted',
      'organization_suspended',
      'member_deactivated',
      'document_archived',
      'a_reason_from_a_newer_host',
    ]) {
      expect(env({ document_id: 'doc-1', reason }).ok).toBe(true)
    }
    expect(env({ document_id: 'doc-1', reason: '' }).ok).toBe(false)
    expect(env({ document_id: 'doc-1' }).ok).toBe(false)
    expect(env({ document_id: '', reason: 'document_deleted' }).ok).toBe(false)
    expect(env({ reason: 'document_deleted' }).ok).toBe(false)
  })

  it('an old frame: no listener, no reply, no reject; closeCheck still works', async () => {
    const { host: hostWin, frame: frameWin } = wirePair()
    const hostRejects: RejectInfo[] = []
    const host = createDocsFrameHost({
      self: hostWin,
      frame: () => frameWin,
      allowedOrigins: [ORIGIN],
      getInit: async () => baseInit(),
      refreshToken: async () => ({ token: 't', tokenExpiresAt: NOW + 60_000 }),
      onReject: (r) => hostRejects.push(r),
      timeoutMs: 1_000,
    })
    live.push(host)
    const old = legacyFrame(frameWin, hostWin)
    await host.whenReady()
    const before = frameWin.sent.length
    host.notifyBlocked(BLOCKED)
    await flush()
    expect(frameWin.sent.length).toBe(before)
    expect(old.rejects).toEqual([])
    expect(old.heard).toEqual([])
    expect(hostRejects).toEqual([])
    await expect(host.closeCheck()).resolves.toEqual({ dirty: false, autoSave: false })
  })

  it('a new frame hears it for this document only; a payload without a reason is malformed', async () => {
    const { host, client, frameRejects } = setup()
    await host.whenReady()
    await client.whenInitialized()
    const heard: unknown[] = []
    client.onBlocked((p) => heard.push(p))
    host.notifyBlocked({ document_id: 'doc-2', reason: 'document_deleted' })
    host.notifyBlocked({ document_id: 'doc-1', reason: '' as never })
    host.notifyBlocked({ document_id: 'doc-1', reason: 'document_deleted' })
    await flush()
    expect(heard).toEqual([{ document_id: 'doc-1', reason: 'document_deleted' }])
    expect(frameRejects).toEqual([expect.objectContaining({ reason: 'malformed' })])
  })

  it('is not sent before the handshake', async () => {
    const { host, client } = setup()
    const heard: unknown[] = []
    client.onBlocked((p) => heard.push(p))
    host.notifyBlocked(BLOCKED)
    await host.whenReady()
    await client.whenInitialized()
    await flush()
    expect(heard).toEqual([])
  })
})

import { DEFAULT_DOCUMENT_LIMITS } from '../types'

describe('document size limits, size_warning, save_blocked, and doc.download (SIZE-F1, additive)', () => {
  it('resolves session.limits with precedence open.limits ?? init.limits ?? DEFAULT_DOCUMENT_LIMITS and defaults downloadMaxBytes to limits.max_bytes when omitted', async () => {
    const { client: defaultClient } = setup()
    const defaultSession = await defaultClient.whenInitialized()
    expect(defaultSession.limits).toEqual(DEFAULT_DOCUMENT_LIMITS)
    expect(defaultSession.downloadMaxBytes).toBeUndefined()

    const { client: initClient, host } = setup(
      {
        getInit: async () =>
          baseInit({
            capabilities: { save: true, download: true, sizeUi: true },
            limits: { max_bytes: 10_000, warn_ratio: 0.85 },
          }),
        api: {
          'api.open': async ({ fileId }) => ({
            file: { fileId, name: 'A.docx' },
            source: { kind: 'bytes', data: new ArrayBuffer(2) },
            limits: { max_bytes: 4_000, warn_ratio: 0.75 },
          }),
        },
      },
      { capabilities: { save: true, download: true, sizeUi: true } },
    )
    const session = await initClient.whenInitialized()
    expect(session.capabilities.sizeUi).toBe(true)
    expect(session.limits).toEqual({ max_bytes: 10_000, warn_ratio: 0.85 })
    expect(session.downloadMaxBytes).toBe(10_000)

    initClient.handleOpen(() => ({ opened: true }))
    await host.open({
      file: { fileId: 'doc-1', name: 'A.docx' },
      source: { kind: 'bytes', data: new ArrayBuffer(1) },
      limits: { max_bytes: 6_000, warn_ratio: 0.8 },
    })
    expect(session.limits).toEqual({ max_bytes: 6_000, warn_ratio: 0.8 })
    expect(session.downloadMaxBytes).toBe(6_000)

    await initClient.request('api.open', { fileId: 'doc-1' })
    expect(session.limits).toEqual({ max_bytes: 4_000, warn_ratio: 0.75 })
    expect(session.downloadMaxBytes).toBe(4_000)
  })

  it.each(['open', 'api.open'])(
    'clears a document-derived download limit on %s when the next document has no limit',
    async (direction) => {
      const open = {
        file: { fileId: 'next', name: 'B.docx' },
        source: { kind: 'bytes' as const, data: new ArrayBuffer(2) },
      }
      const { client, host } = setup({ api: { 'api.open': async () => open } })
      const session = await client.whenInitialized()
      client.handleOpen(() => ({ opened: true }))
      await host.open({ ...open, limits: { max_bytes: 6000, warn_ratio: 0.8 } })
      expect(session.downloadMaxBytes).toBe(6000)
      if (direction === 'open') await host.open(open)
      else await client.request('api.open', { fileId: 'next' })
      expect(session.limits).toEqual(DEFAULT_DOCUMENT_LIMITS)
      expect(session.downloadMaxBytes).toBeUndefined()
    },
  )

  it('keeps the current file limits while another host open is pending and after it is refused', async () => {
    const { client, host } = setup({
      getInit: async () => baseInit({ limits: { max_bytes: 9000, warn_ratio: 0.8 } }),
    })
    const session = await client.whenInitialized()
    let refuse!: (reason: Error) => void
    let started!: () => void
    const opening = new Promise<void>((resolve) => {
      started = resolve
    })
    client.handleOpen(async () => {
      started()
      return new Promise<never>((_, reject) => {
        refuse = reject
      })
    })
    const result = host.open({
      file: { fileId: 'next', name: 'B.docx' },
      source: { kind: 'bytes', data: new ArrayBuffer(2) },
      limits: { max_bytes: 5000, warn_ratio: 0.7 },
    })
    await opening
    const pendingLimit = session.limits?.max_bytes
    refuse(new Error('open a new frame for this file'))
    await expect(result).rejects.toBeDefined()
    expect([pendingLimit, session.limits?.max_bytes, session.downloadMaxBytes]).toEqual([
      9000, 9000, 9000,
    ])
  })

  it('an api.open result without limits resets session.limits to the init limits (no leak of the previous document)', async () => {
    const { client, host } = setup({
      getInit: async () => baseInit({ limits: { max_bytes: 10_000, warn_ratio: 0.85 } }),
      api: {
        'api.open': async ({ fileId }) => ({
          file: { fileId, name: 'B.docx' },
          source: { kind: 'bytes', data: new ArrayBuffer(2) },
          // no limits: this document falls back to the init limits
        }),
      },
    })
    const session = await client.whenInitialized()
    client.handleOpen(() => ({ opened: true }))
    await host.open({
      file: { fileId: 'doc-1', name: 'A.docx' },
      source: { kind: 'bytes', data: new ArrayBuffer(1) },
      limits: { max_bytes: 6_000, warn_ratio: 0.8 },
    })
    expect(session.limits).toEqual({ max_bytes: 6_000, warn_ratio: 0.8 })

    await client.request('api.open', { fileId: 'doc-2' })
    expect(session.limits).toEqual({ max_bytes: 10_000, warn_ratio: 0.85 })
    expect(session.downloadMaxBytes).toBe(10_000)
  })

  it('emits size_warning and save_blocked and answers doc.download', async () => {
    const { host, client, hostWin, frameWin } = setup()
    await host.whenReady()
    await client.whenInitialized()

    client.reportSizeWarning({ bytes: 1800, max_bytes: 2000, warn_ratio: 0.9 })
    client.reportSaveBlocked({ bytes: 2500, max_bytes: 2000 })
    await flush()

    const events = frameWin.sent.filter((m) => (m as { kind?: string }).kind === 'event')
    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'size_warning',
          payload: { bytes: 1800, max_bytes: 2000, warn_ratio: 0.9 },
        }),
        expect.objectContaining({
          type: 'save_blocked',
          payload: { bytes: 2500, max_bytes: 2000 },
        }),
      ]),
    )

    const onDownload = vi.fn(async () => ({ delivered: true as const }))
    client.handleDownload(onDownload)
    frameWin.deliver(
      {
        ns: PROTOCOL_NS,
        v: PROTOCOL_VERSION,
        id: 'h-dl-1',
        kind: 'request',
        type: 'doc.download',
        payload: {},
      },
      ORIGIN,
      hostWin,
    )
    await flush()
    expect(onDownload).toHaveBeenCalledTimes(1)
    expect(frameWin.sent.at(-1)).toMatchObject({
      id: 'h-dl-1',
      kind: 'response',
      type: 'doc.download',
      payload: { delivered: true },
    })
  })

  it('emits lag_detected through the protocol endpoint (UNI-1865)', async () => {
    const { client, frameWin } = setup()
    await client.whenInitialized()

    client.reportLagDetected({
      reason: 'interactions',
      worst_ms: 480,
      count: 3,
      window_ms: 120_000,
      bytes: 68_157_440,
    })
    client.reportLagDetected({ reason: 'longtask', worst_ms: 1_200, count: 1, window_ms: 0 })
    await flush()

    const isLagEvent = (m: unknown): boolean =>
      typeof m === 'object' && m !== null && 'type' in m && m.type === 'lag_detected'
    const events = frameWin.sent.filter(isLagEvent)
    expect(events).toEqual([
      expect.objectContaining({
        kind: 'event',
        type: 'lag_detected',
        payload: {
          reason: 'interactions',
          worst_ms: 480,
          count: 3,
          window_ms: 120_000,
          bytes: 68_157_440,
        },
      }),
      expect.objectContaining({
        kind: 'event',
        type: 'lag_detected',
        payload: { reason: 'longtask', worst_ms: 1_200, count: 1, window_ms: 0 },
      }),
    ])
    // both envelopes pass the receiving side's own validation
    for (const m of events) expect(parseEnvelope(m).ok).toBe(true)
  })
})

describe('open_refused (SIZE-F1, additive)', () => {
  const env = (payload: unknown) =>
    parseEnvelope({
      ns: PROTOCOL_NS,
      v: PROTOCOL_VERSION,
      id: 'r1',
      kind: 'event',
      type: 'open_refused',
      payload,
    })

  it('validates OpenRefusedPayload reasons and optional bytes / measure shapes', () => {
    expect(FRAME_EVENT_TYPES).toContain('open_refused')
    expect(
      isOpenRefusedPayload({
        reason: 'too_large_to_open',
        bytes: 1024,
        measure: {
          kind: 'worksheet_xml_bytes',
          value: 512 * 1024 * 1024 + 1,
          limit: 512 * 1024 * 1024,
        },
      }),
    ).toBe(true)
    expect(env({ reason: 'engine_out_of_memory' }).ok).toBe(true)
    expect(env({ reason: 'engine_out_of_memory', bytes: 4096 }).ok).toBe(true)
    expect(
      env({
        reason: 'too_complex',
        bytes: 2048,
        measure: { kind: 'zip_parts', value: 10_001, limit: 10_000 },
      }).ok,
    ).toBe(true)
    // the limit is optional, and `cells` is a known kind
    expect(env({ reason: 'too_complex', measure: { kind: 'cells', value: 33_000_000 } }).ok).toBe(
      true,
    )
    expect(env({ reason: 'unknown_reason', bytes: 100 }).ok).toBe(false)
    expect(env({}).ok).toBe(false)
    expect(env({ reason: 'too_large_to_open', bytes: -1 }).ok).toBe(false)
    expect(
      env({ reason: 'too_large_to_open', measure: { kind: 'invalid_kind', value: 10, limit: 5 } })
        .ok,
    ).toBe(false)
    expect(
      env({ reason: 'too_large_to_open', measure: { kind: 'paragraphs', value: 10, limit: 0 } }).ok,
    ).toBe(false)
  })

  it('delivers open_refused to the host', async () => {
    const { host, client } = setup()
    await host.whenReady()
    const seen: unknown[] = []
    host.on('open_refused', (p) => seen.push(p))
    client.reportOpenRefused({
      reason: 'too_large_to_open',
      bytes: 500,
      measure: { kind: 'paragraphs', value: 230_001, limit: 230_000 },
    })
    await flush()
    expect(seen).toEqual([
      {
        reason: 'too_large_to_open',
        bytes: 500,
        measure: { kind: 'paragraphs', value: 230_001, limit: 230_000 },
      },
    ])
  })
})

describe('read-only profile and close_requested (UNI-1876, additive)', () => {
  it('includes close_requested in FRAME_EVENT_TYPES and delivers it from client.reportCloseRequested to host.on', async () => {
    expect(FRAME_EVENT_TYPES).toContain('close_requested')
    const { host, client, frameWin } = setup()
    await host.whenReady()
    await client.whenInitialized()

    const seen: unknown[] = []
    const off = host.on('close_requested', (p) => seen.push(p))

    client.reportCloseRequested('escape')
    await flush()

    expect(seen).toEqual([{ reason: 'escape' }])
    const closeEvents = frameWin.sent.filter(
      (m) => typeof m === 'object' && m !== null && 'type' in m && m.type === 'close_requested',
    )
    expect(closeEvents).toEqual([
      expect.objectContaining({
        kind: 'event',
        type: 'close_requested',
        payload: { reason: 'escape' },
      }),
    ])
    for (const m of closeEvents) expect(parseEnvelope(m).ok).toBe(true)

    off()
    client.reportCloseRequested('escape')
    await flush()
    expect(seen).toHaveLength(1)
  })

  it('propagates init.profile to client session and clears it on re-init without profile', async () => {
    let currentProfile: 'readOnly' | undefined = 'readOnly'
    const { host, client, hostWin, frameWin } = setup({
      getInit: async () => baseInit(currentProfile ? { profile: currentProfile } : undefined),
    })
    await host.whenReady()
    const session = await client.whenInitialized()
    expect(session.profile).toBe('readOnly')

    // Re-init without profile clears session.profile
    currentProfile = undefined
    frameWin.deliver(
      {
        ns: PROTOCOL_NS,
        v: PROTOCOL_VERSION,
        id: 'h-reinit',
        kind: 'request',
        type: 'init',
        payload: { ...baseInit(), protocolVersion: PROTOCOL_VERSION },
      },
      ORIGIN,
      hostWin,
    )
    // Re-init with an unknown future profile drops it to undefined without rejecting init (RFW1-4)
    frameWin.deliver(
      {
        ns: PROTOCOL_NS,
        v: PROTOCOL_VERSION,
        id: 'h-reinit-unknown',
        kind: 'request',
        type: 'init',
        payload: { ...baseInit(), protocolVersion: PROTOCOL_VERSION, profile: 'presenter' },
      },
      ORIGIN,
      hostWin,
    )
    await flush()
    expect(session.profile).toBeUndefined()
  })
})

describe('ai.start and the aiStart capability (UNI-2264, additive)', () => {
  const JOB = { handoffId: 'H01ABC', text: 'Draft the plan', displayText: 'Plan' }

  it('host grant + frame claim: startAi reaches handleAiStart and answers {queued:true}', async () => {
    const { host, client } = setup(
      { getInit: async () => baseInit({ capabilities: { save: true, aiStart: true } }) },
      { capabilities: { save: true, aiStart: true } },
    )
    await host.whenReady()
    const session = await client.whenInitialized()
    expect(session.capabilities.aiStart).toBe(true)
    const onStart = vi.fn(async () => ({ queued: true as const }))
    client.handleAiStart(onStart)
    await expect(host.startAi(JOB)).resolves.toEqual({ queued: true })
    expect(onStart).toHaveBeenCalledWith(JOB, expect.anything())
  })

  it('the frame did not claim aiStart: startAi rejects unsupported and sends nothing', async () => {
    const { host, client, hostWin } = setup(
      { getInit: async () => baseInit({ capabilities: { save: true, aiStart: true } }) },
      { capabilities: { save: true } },
    )
    await host.whenReady()
    await client.whenInitialized()
    const before = hostWin.sent.length
    await expect(host.startAi(JOB)).rejects.toMatchObject({ code: 'unsupported' })
    await flush()
    expect(hostWin.sent.length).toBe(before)
  })

  it('a granted and claimed frame with no handler answers unknown_type', async () => {
    const { host, client } = setup(
      { getInit: async () => baseInit({ capabilities: { save: true, aiStart: true } }) },
      { capabilities: { save: true, aiStart: true } },
    )
    await host.whenReady()
    await client.whenInitialized()
    await expect(host.startAi(JOB)).rejects.toMatchObject({ code: 'unknown_type' })
  })
})

describe('host chrome: hostChrome, chrome, discussion.set, discussion.state (UNI-2918, additive)', () => {
  const COMMENTS = { save: true, comments: true }
  const readyOf = (frameWin: FakeWindow) =>
    frameWin.sent.find(
      (m) => typeof m === 'object' && m !== null && (m as { type?: string }).type === 'ready',
    ) as { payload: Record<string, unknown> } | undefined

  it('a frame without hostChrome sends none in ready and keeps no chrome in the session', async () => {
    const { host, client, frameWin } = setup({
      getInit: async () => baseInit({ chrome: { discussion: 'host', save: 'host' } }),
    })
    await host.whenReady()
    const session = await client.whenInitialized()
    expect(readyOf(frameWin)!.payload).not.toHaveProperty('hostChrome')
    expect(session.chrome).toBeUndefined()
  })

  it('ready carries hostChrome; the host reads it in getInit; the session keeps only offered parts', async () => {
    const getInit = vi.fn(async (ready: { hostChrome?: string[] }) =>
      baseInit({
        // a host sends `chrome` only for parts the frame offered; this one also tries a part it did not
        chrome: ready.hostChrome?.includes('discussion')
          ? { discussion: 'host', save: 'host' }
          : {},
      }),
    )
    const { host, client, frameWin } = setup(
      { getInit: getInit as never },
      { hostChrome: ['discussion'] },
    )
    await host.whenReady()
    const session = await client.whenInitialized()
    expect(readyOf(frameWin)!.payload.hostChrome).toEqual(['discussion'])
    expect(getInit.mock.calls[0]![0].hostChrome).toEqual(['discussion'])
    expect(session.chrome).toEqual({ discussion: 'host' })
  })

  it('an unknown chrome value is dropped, a re-init without chrome clears it', async () => {
    let chrome: Record<string, unknown> | undefined = { discussion: 'frame', save: 'host' }
    const { host, client, hostWin, frameWin } = setup(
      { getInit: async () => baseInit(chrome ? { chrome: chrome as never } : {}) },
      { hostChrome: ['discussion', 'save'] },
    )
    await host.whenReady()
    const session = await client.whenInitialized()
    expect(session.chrome).toEqual({ save: 'host' })
    chrome = undefined
    frameWin.deliver(
      {
        ns: PROTOCOL_NS,
        v: PROTOCOL_VERSION,
        id: 'h-reinit-chrome',
        kind: 'request',
        type: 'init',
        payload: { ...baseInit(), protocolVersion: PROTOCOL_VERSION },
      },
      ORIGIN,
      hostWin,
    )
    await flush()
    expect(session.chrome).toBeUndefined()
  })

  it('a malformed chrome never fails init: the frame opens and ignores it', async () => {
    for (const bad of [null, 'host', ['discussion', 'save'], 1]) {
      const { host, client } = setup(
        { getInit: async () => ({ ...baseInit(), chrome: bad as never }) },
        { hostChrome: ['discussion', 'save'] },
      )
      await host.whenReady()
      const session = await client.whenInitialized()
      expect(session.chrome).toBeUndefined()
    }
  })

  it("pages: 'only' is kept only when offered and makes the session read-only (UNI-2923)", async () => {
    const run = async (chrome: unknown, hostChrome: ('discussion' | 'save' | 'pages')[]) => {
      const { host, client } = setup(
        { getInit: async () => ({ ...baseInit(), chrome: chrome as never }) },
        { hostChrome },
      )
      await host.whenReady()
      return client.whenInitialized()
    }
    const taken = await run({ pages: 'only', save: 'host' }, ['save', 'pages'])
    expect(taken.chrome).toEqual({ pages: 'only', save: 'host' })
    expect(taken.profile).toBe('readOnly')
    // a value other than 'only' is a hint the frame drops: no chrome, the grants stand
    for (const bad of ['host', true, 'ONLY', 1, null]) {
      const s = await run({ pages: bad }, ['pages'])
      expect(s.chrome).toBeUndefined()
      expect(s.profile).toBeUndefined()
    }
    // a frame that did not offer pages ignores it
    const notOffered = await run({ pages: 'only' }, ['save'])
    expect(notOffered.chrome).toBeUndefined()
    expect(notOffered.profile).toBeUndefined()
    // an old host (no chrome) sees no change
    const old = await run(undefined, ['discussion', 'save', 'pages'])
    expect(old.chrome).toBeUndefined()
    expect(old.profile).toBeUndefined()
  })

  it('discussion.set round-trips to handleDiscussionSet and answers {open}', async () => {
    const { host, client } = setup(
      {
        getInit: async () => baseInit({ capabilities: COMMENTS, chrome: { discussion: 'host' } }),
      },
      { capabilities: COMMENTS, hostChrome: ['discussion'] },
    )
    await host.whenReady()
    await client.whenInitialized()
    const onSet = vi.fn(({ open }: { open: boolean }) => ({ open }))
    client.handleDiscussionSet(onSet)
    await expect(host.setDiscussion(true)).resolves.toEqual({ open: true })
    await expect(host.setDiscussion(false)).resolves.toEqual({ open: false })
    expect(onSet.mock.calls.map((c) => c[0])).toEqual([{ open: true }, { open: false }])
  })

  it('discussion.set answers unsupported without Discussion (no comments, or no handler)', async () => {
    const noComments = setup(
      { getInit: async () => baseInit({ chrome: { discussion: 'host' } }) },
      { hostChrome: ['discussion'] },
    )
    await noComments.host.whenReady()
    await noComments.client.whenInitialized()
    noComments.client.handleDiscussionSet(({ open }) => ({ open }))
    await expect(noComments.host.setDiscussion(true)).rejects.toMatchObject({
      code: 'unsupported',
    })

    const noHandler = setup(
      { getInit: async () => baseInit({ capabilities: COMMENTS }) },
      { capabilities: COMMENTS, hostChrome: ['discussion'] },
    )
    await noHandler.host.whenReady()
    await noHandler.client.whenInitialized()
    const off = noHandler.client.handleDiscussionSet(({ open }) => ({ open }))
    off()
    await expect(noHandler.host.setDiscussion(true)).rejects.toMatchObject({
      code: 'unsupported',
    })
  })

  it('setDiscussion rejects unsupported without sending when the frame did not offer discussion', async () => {
    const { host, client, hostWin } = setup(
      { getInit: async () => baseInit({ capabilities: COMMENTS }) },
      { capabilities: COMMENTS },
    )
    await host.whenReady()
    await client.whenInitialized()
    client.handleDiscussionSet(({ open }) => ({ open }))
    const before = hostWin.sent.length
    await expect(host.setDiscussion(true)).rejects.toMatchObject({ code: 'unsupported' })
    await flush()
    expect(hostWin.sent.length).toBe(before)
  })

  it('discussion.state reaches host.on only for a host that took the discussion chrome', async () => {
    const taken = setup(
      {
        getInit: async () => baseInit({ capabilities: COMMENTS, chrome: { discussion: 'host' } }),
      },
      { capabilities: COMMENTS, hostChrome: ['discussion'] },
    )
    await taken.host.whenReady()
    await taken.client.whenInitialized()
    const seen: unknown[] = []
    taken.host.on('discussion.state', (p) => seen.push(p))
    taken.client.reportDiscussionState({ open: true, count: 3 })
    taken.client.reportDiscussionState({ open: false, count: -1 })
    taken.client.reportDiscussionState({ open: false, count: 3, returnFocus: true })
    await flush()
    expect(seen).toEqual([
      { open: true, count: 3 },
      { open: false, count: -1 },
      { open: false, count: 3, returnFocus: true },
    ])
    expect(taken.hostRejects).toEqual([])

    // an old host (no chrome in init) never hears the event
    const old = setup(
      { getInit: async () => baseInit({ capabilities: COMMENTS }) },
      { capabilities: COMMENTS, hostChrome: ['discussion'] },
    )
    await old.host.whenReady()
    await old.client.whenInitialized()
    const before = old.frameWin.sent.length
    old.client.reportDiscussionState({ open: true, count: 3 })
    await flush()
    expect(old.frameWin.sent.length).toBe(before)
  })
})

describe('the document Mind’s events (UNI-3062, additive)', () => {
  const CHAT = { conversationId: 'c1', queued: ['Thêm cột tháng 12'] }
  const granted = () =>
    setup(
      { getInit: async () => baseInit({ capabilities: { save: true, mindDocument: true } }) },
      { capabilities: { save: true, mindDocument: true } },
    )

  it('carries the chat and its waiting words both ways', async () => {
    const { host, client } = granted()
    await host.whenReady()
    await client.whenInitialized()
    const atHost: unknown[] = []
    const atFrame: unknown[] = []
    host.on('mind.opened', (p) => atHost.push(p))
    host.on('mind.busy', (p) => atHost.push(p))
    host.on('mind.moved', (p) => atHost.push(p))
    client.onMindPlace((p) => atFrame.push(p))

    client.reportMindOpened({ conversationId: null, queued: [] })
    client.reportMindBusy(true)
    client.reportMindMoved('c1')
    host.placeMind(CHAT)
    await flush()

    expect(atHost).toEqual([
      { conversationId: null, queued: [] },
      { busy: true },
      { conversationId: 'c1' },
    ])
    expect(atFrame).toEqual([CHAT])
  })

  it('sends none of them where either side lacks mindDocument', async () => {
    const olderFrame = setup(
      { getInit: async () => baseInit({ capabilities: { save: true, mindDocument: true } }) },
      { capabilities: { save: true } },
    )
    const olderHost = setup(
      { getInit: async () => baseInit({ capabilities: { save: true } }) },
      { capabilities: { save: true, mindDocument: true } },
    )
    for (const { host, client, hostWin, frameWin } of [olderFrame, olderHost]) {
      await host.whenReady()
      await client.whenInitialized()
      const sent = [hostWin.sent.length, frameWin.sent.length]
      client.reportMindOpened(CHAT)
      client.reportMindBusy(true)
      client.reportMindMoved('c1')
      host.placeMind(CHAT)
      await flush()
      expect([hostWin.sent.length, frameWin.sent.length]).toEqual(sent)
    }
  })

  it('drops one from a frame the handshake did not grant it', async () => {
    const { host, frameWin, hostWin } = setup()
    await host.whenReady()
    const seen: unknown[] = []
    host.on('mind.opened', (p) => seen.push(p))
    host.on('mind.busy', (p) => seen.push(p))
    host.on('mind.moved', (p) => seen.push(p))
    for (const [type, payload] of [
      ['mind.opened', CHAT],
      ['mind.busy', { busy: true }],
      ['mind.moved', { conversationId: 'c1' }],
    ] as const) {
      // past the frame's own guard, as a frame that ignored the grant would send it
      hostWin.postMessage(
        { ns: PROTOCOL_NS, v: PROTOCOL_VERSION, id: `x-${type}`, kind: 'event', type, payload },
        '*',
      )
    }
    await flush()
    expect(seen).toEqual([])
    expect(frameWin).toBeDefined()
  })

  it('leaves no job handoff beside the Mind, which runs the file’s job itself', async () => {
    const { host, client } = setup(
      {
        getInit: async () =>
          baseInit({ capabilities: { save: true, mindDocument: true, aiStart: true } }),
      },
      { capabilities: { save: true, mindDocument: true, aiStart: true } },
    )
    await host.whenReady()
    const session = await client.whenInitialized()

    expect(session.capabilities).toMatchObject({ mindDocument: true, aiStart: false })
    await expect(
      host.startAi({ handoffId: 'H01ABC', text: 'Draft the plan' }),
    ).rejects.toMatchObject({ code: 'unsupported' })
  })

  it('refuses a malformed one', () => {
    const env = (kind: string, type: string, payload: unknown) =>
      parseEnvelope({ ns: PROTOCOL_NS, v: PROTOCOL_VERSION, id: 'x1', kind, type, payload })
    for (const type of ['mind.opened', 'mind.place'] as const) {
      expect(env('event', type, CHAT).ok).toBe(true)
      expect(env('event', type, { conversationId: null, queued: [] }).ok).toBe(true)
      expect(env('event', type, { queued: [] }).ok).toBe(false)
      expect(env('event', type, { conversationId: '', queued: [] }).ok).toBe(false)
      expect(env('event', type, { conversationId: 'c1', queued: [''] }).ok).toBe(false)
      expect(env('event', type, { conversationId: 'c1', queued: Array(21).fill('a') }).ok).toBe(
        false,
      )
    }
    expect(env('event', 'mind.busy', { busy: 'yes' }).ok).toBe(false)
    expect(env('event', 'mind.moved', { conversationId: null }).ok).toBe(false)
  })
})

describe('what either side accepts beyond the other’s honesty (UNI-3062)', () => {
  it('a host takes no Mind from an answer that claims more than it granted', async () => {
    const { host: hostWin, frame: frameWin } = wirePair()
    const host = createDocsFrameHost({
      self: hostWin,
      frame: () => frameWin,
      allowedOrigins: [ORIGIN],
      getInit: async () => baseInit({ capabilities: { save: true } }),
      refreshToken: async () => ({ token: 't', tokenExpiresAt: NOW }),
      timeoutMs: 1_000,
    })
    const frame = new Endpoint({
      self: frameWin,
      peer: () => hostWin,
      allowedOrigins: [ORIGIN],
      idPrefix: 'f',
      timeoutMs: 1_000,
    })
    live.push(host, frame)
    const claimed = { save: true, mindDocument: true }
    frame.handle('init', () => ({ protocolVersion: PROTOCOL_VERSION, capabilities: claimed }))
    const placed: unknown[] = []
    frame.on('mind.place', (p) => placed.push(p))
    frame.emit('ready', { protocolVersion: PROTOCOL_VERSION, capabilities: claimed })
    const ack = await host.whenReady()
    const seen: unknown[] = []
    host.on('mind.opened', (p) => seen.push(p))

    frame.emit('mind.opened', { conversationId: 'c1', queued: [] })
    host.placeMind({ conversationId: 'c1', queued: ['private words'] })
    await flush()

    expect(ack.capabilities.mindDocument).toBe(false)
    expect(seen).toEqual([])
    expect(placed).toEqual([])
  })

  it('a frame with the Mind refuses a job sent to it anyway', async () => {
    const { host: hostWin, frame: frameWin } = wirePair()
    const host = new Endpoint({
      self: hostWin,
      peer: () => frameWin,
      allowedOrigins: [ORIGIN],
      idPrefix: 'h',
      timeoutMs: 1_000,
    })
    const ready = new Promise<void>((resolve) => host.on('ready', () => resolve()))
    const client = createDocsFrameClient({
      self: frameWin,
      parent: hostWin,
      allowedOrigins: [ORIGIN],
      capabilities: { save: true, mindDocument: true, aiStart: true },
      frameVersion: 'test-build',
      now: () => NOW,
      timeoutMs: 1_000,
    })
    live.push(host, client)
    const onStart = vi.fn(async () => ({ queued: true as const }))
    client.handleAiStart(onStart)
    await ready
    await host.request('init', {
      ...baseInit({ capabilities: { save: true, mindDocument: true, aiStart: true } }),
      protocolVersion: PROTOCOL_VERSION,
    })

    await expect(
      host.request('ai.start', { handoffId: 'H01ABC', text: 'Draft the plan' }),
    ).rejects.toMatchObject({ code: 'unsupported' })
    expect(onStart).not.toHaveBeenCalled()
  })
})
