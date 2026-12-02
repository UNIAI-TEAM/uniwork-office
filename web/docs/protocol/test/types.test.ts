import { describe, expect, it } from 'vitest'
import {
  DocsProtocolError,
  FRAME_EVENT_TYPES,
  FRAME_REQUEST_TYPES,
  HOST_CHROME_PARTS,
  HOST_REQUEST_TYPES,
  PROTOCOL_NS,
  PROTOCOL_VERSION,
  errorFromHttpStatus,
  isFileSource,
  isInitPayload,
  parseEnvelope,
  toProtocolError,
  type InitPayload,
} from '../types'

const env = (over: Record<string, unknown> = {}) => ({
  ns: PROTOCOL_NS,
  v: PROTOCOL_VERSION,
  id: 'h1-abc',
  kind: 'event',
  type: 'dirty',
  payload: { dirty: true },
  ...over,
})

const init: InitPayload = {
  protocolVersion: PROTOCOL_VERSION,
  token: 'tok',
  tokenExpiresAt: 1_000,
  documentId: 'doc1',
  workspaceId: 'ws1',
  apiBase: 'https://app.uniwork.test/api',
  apiMode: 'host-proxy',
  locale: 'vi',
  theme: 'dark',
  capabilities: { save: true },
}

describe('parseEnvelope', () => {
  it('accepts a well-formed message', () => {
    const r = parseEnvelope(env())
    expect(r).toEqual({ ok: true, message: env() })
  })

  it('ignores foreign traffic silently', () => {
    expect(parseEnvelope(null)).toEqual({ ok: false, reason: 'foreign' })
    expect(parseEnvelope('hello')).toEqual({ ok: false, reason: 'foreign' })
    expect(parseEnvelope({ type: 'webpackOk' })).toEqual({ ok: false, reason: 'foreign' })
    expect(parseEnvelope({ ...env(), ns: 'other' })).toEqual({ ok: false, reason: 'foreign' })
  })

  it.each([
    ['missing v', { v: undefined }],
    ['fractional v', { v: 1.5 }],
    ['missing id', { id: undefined }],
    ['empty id', { id: '' }],
    ['huge id', { id: 'x'.repeat(500) }],
    ['bad kind', { kind: 'push' }],
    ['missing type', { type: undefined }],
    ['error on an event', { error: { code: 'internal', message: 'x' } }],
    ['bad payload', { payload: { dirty: 'yes' } }],
    ['missing payload', { payload: undefined }],
    ['array payload on unknown type', { type: 'x.y', payload: [] }],
  ])('rejects %s as malformed', (_name, over) => {
    const r = parseEnvelope(env(over))
    expect(r.ok).toBe(false)
    expect(r.ok === false && r.reason).toBe('malformed')
  })

  it('keeps id/kind of a malformed request so the endpoint can answer it', () => {
    const r = parseEnvelope(env({ kind: 'request', type: 'api.save', payload: { fileId: 'f' } }))
    expect(r.ok === false && r.reason === 'malformed' && r.partial).toMatchObject({
      id: 'h1-abc',
      kind: 'request',
      type: 'api.save',
    })
  })

  it('reports a version mismatch with the parsed envelope', () => {
    const r = parseEnvelope(env({ v: PROTOCOL_VERSION + 1 }))
    expect(r.ok === false && r.reason).toBe('version_mismatch')
    expect(r.ok === false && r.reason === 'version_mismatch' && r.message.v).toBe(
      PROTOCOL_VERSION + 1,
    )
  })

  it('validates known payloads per kind:type', () => {
    expect(parseEnvelope(env({ kind: 'request', type: 'init', payload: init })).ok).toBe(true)
    expect(
      parseEnvelope(env({ kind: 'request', type: 'init', payload: { ...init, theme: 'blue' } })).ok,
    ).toBe(false)
    expect(
      parseEnvelope(
        env({
          kind: 'request',
          type: 'api.save',
          payload: { fileId: 'f', data: new ArrayBuffer(2) },
        }),
      ).ok,
    ).toBe(true)
    // unknown types only need an object payload (the endpoint answers unknown_type)
    expect(parseEnvelope(env({ kind: 'request', type: 'future.thing', payload: {} })).ok).toBe(true)
  })

  it('accepts an error response without payload, rejects an unknown error code', () => {
    const ok = env({
      kind: 'response',
      type: 'api.save',
      payload: undefined,
      error: { code: 'conflict', message: 'x' },
    })
    expect(parseEnvelope(ok).ok).toBe(true)
    const bad = env({ kind: 'response', type: 'api.save', error: { code: 'teapot', message: 'x' } })
    expect(parseEnvelope(bad).ok).toBe(false)
  })

  it('tolerates unknown capability keys but not non-boolean values', () => {
    expect(isInitPayload({ ...init, capabilities: { future: true } })).toBe(true)
    expect(isInitPayload({ ...init, capabilities: { save: 'yes' } })).toBe(false)
    expect(isInitPayload({ ...init, apiMode: 'cookie' })).toBe(false)
  })

  it('checks file sources', () => {
    expect(isFileSource({ kind: 'url', url: 'https://x/y' })).toBe(true)
    expect(isFileSource({ kind: 'bytes', data: new ArrayBuffer(1) })).toBe(true)
    expect(isFileSource({ kind: 'bytes', data: [1, 2] })).toBe(false)
    expect(isFileSource({ kind: 'url', url: 'x', headers: { a: 1 } })).toBe(false)
  })
})

describe('error mapping', () => {
  it.each([
    [401, 'unauthorized', false],
    [403, 'forbidden', false],
    [404, 'not_found', false],
    [409, 'conflict', false],
    [412, 'conflict', false],
    [413, 'too_large', false],
    [429, 'rate_limited', true],
    [500, 'internal', true],
    [503, 'internal', true],
  ])('HTTP %i -> %s', (status, code, retryable) => {
    const e = errorFromHttpStatus(status)
    expect(e).toBeInstanceOf(DocsProtocolError)
    expect(e.toShape()).toEqual({ code, message: `HTTP ${status}`, status, retryable })
  })

  it('normalises thrown values', () => {
    expect(toProtocolError(new Error('boom')).code).toBe('internal')
    expect(toProtocolError(new TypeError('Failed to fetch')).code).toBe('network')
    expect(toProtocolError(Object.assign(new Error('x'), { name: 'AbortError' })).code).toBe(
      'cancelled',
    )
    expect(toProtocolError({ code: 'conflict', message: 'm' }).code).toBe('conflict')
    expect(toProtocolError({ code: 'busy', message: 'save running' }).code).toBe('busy')
    expect(toProtocolError('str').message).toBe('str')
    const pe = new DocsProtocolError({ code: 'timeout', message: 't' })
    expect(toProtocolError(pe)).toBe(pe)
  })
})

describe('additive fields (PROTOCOL_VERSION stays 1)', () => {
  const ready = (payload: Record<string, unknown>) =>
    parseEnvelope(
      env({ type: 'ready', payload: { protocolVersion: 1, capabilities: {}, ...payload } }),
    )

  it('ready.instanceId is optional and must be a string', () => {
    expect(ready({}).ok).toBe(true)
    expect(ready({ instanceId: 'abc123' }).ok).toBe(true)
    expect(ready({ instanceId: 42 })).toMatchObject({ ok: false, reason: 'malformed' })
  })

  it('a busy error and a filePick capability are valid on the wire', () => {
    const busy = parseEnvelope(
      env({ kind: 'response', type: 'save', error: { code: 'busy', message: 'save running' } }),
    )
    expect(busy).toMatchObject({ ok: true, message: { error: { code: 'busy' } } })
    expect(ready({ capabilities: { filePick: true, recents: false } }).ok).toBe(true)
  })
})

describe('app.open + desktopOpen (A7 contract, additive)', () => {
  const req = (payload: unknown) =>
    parseEnvelope(env({ kind: 'request', type: 'app.open', payload }))
  const res = (payload: unknown) =>
    parseEnvelope(env({ kind: 'response', type: 'app.open', payload }))

  it('accepts a request with or without the opaque feature tag', () => {
    expect(req({}).ok).toBe(true)
    expect(req({ feature: 'pdf.ocr' }).ok).toBe(true)
  })

  it('rejects a malformed request payload', () => {
    expect(req({ feature: 7 })).toMatchObject({ ok: false, reason: 'malformed' })
    expect(req({ feature: null })).toMatchObject({ ok: false, reason: 'malformed' })
    expect(req('pdf.ocr')).toMatchObject({ ok: false, reason: 'malformed' })
    expect(req([])).toMatchObject({ ok: false, reason: 'malformed' })
  })

  it('accepts the three outcomes and rejects anything else', () => {
    for (const outcome of ['launched', 'installer', 'unavailable']) {
      expect(res({ outcome }).ok).toBe(true)
    }
    expect(res({ outcome: 'opened' })).toMatchObject({ ok: false, reason: 'malformed' })
    expect(res({ outcome: true })).toMatchObject({ ok: false, reason: 'malformed' })
    expect(res({})).toMatchObject({ ok: false, reason: 'malformed' })
    expect(res(null)).toMatchObject({ ok: false, reason: 'malformed' })
  })

  it('desktopOpen is a boolean capability on the wire', () => {
    const ready = (capabilities: unknown) =>
      parseEnvelope(env({ type: 'ready', payload: { protocolVersion: 1, capabilities } }))
    expect(ready({ desktopOpen: true }).ok).toBe(true)
    expect(ready({ desktopOpen: 'yes' }).ok).toBe(false)
  })
})

describe('api.assets.resolve (A1b contract, additive)', () => {
  const req = (payload: unknown) =>
    parseEnvelope(env({ kind: 'request', type: 'api.assets.resolve', payload }))
  const res = (payload: unknown) =>
    parseEnvelope(env({ kind: 'response', type: 'api.assets.resolve', payload }))

  it('accepts 1..50 paths, with or without the file id', () => {
    expect(req({ paths: ['assets/a.png'] }).ok).toBe(true)
    expect(req({ fileId: 'f1', paths: ['./img/new.svg', 'a b.png'] }).ok).toBe(true)
    expect(req({ paths: Array.from({ length: 50 }, (_, i) => `p${i}.png`) }).ok).toBe(true)
  })

  it('rejects an empty list, more than 50 paths and an empty path', () => {
    expect(req({ paths: [] })).toMatchObject({ ok: false, reason: 'malformed' })
    expect(req({ paths: Array.from({ length: 51 }, (_, i) => `p${i}.png`) })).toMatchObject({
      ok: false,
      reason: 'malformed',
    })
    expect(req({ paths: ['a.png', ''] })).toMatchObject({ ok: false, reason: 'malformed' })
  })

  it('rejects a malformed request payload', () => {
    expect(req({})).toMatchObject({ ok: false, reason: 'malformed' })
    expect(req({ paths: 'assets/a.png' })).toMatchObject({ ok: false, reason: 'malformed' })
    expect(req({ paths: [1] })).toMatchObject({ ok: false, reason: 'malformed' })
    expect(req({ fileId: 5, paths: ['a'] })).toMatchObject({ ok: false, reason: 'malformed' })
    expect(req(['a'])).toMatchObject({ ok: false, reason: 'malformed' })
  })

  it('the result is a path -> URL map; an empty map is valid (nothing resolved)', () => {
    expect(res({ assets: {} }).ok).toBe(true)
    expect(res({ assets: { 'assets/a.png': '/frame/assets/a.png?sig=1' } }).ok).toBe(true)
    expect(res({ assets: { 'assets/a.png': 3 } })).toMatchObject({ ok: false, reason: 'malformed' })
    expect(res({ assets: { 'assets/a.png': '' } })).toMatchObject({
      ok: false,
      reason: 'malformed',
    })
    expect(res({ assets: ['a'] })).toMatchObject({ ok: false, reason: 'malformed' })
    expect(res({})).toMatchObject({ ok: false, reason: 'malformed' })
  })
})

import {
  CAPABILITY_KEYS,
  DEFAULT_DOCUMENT_LIMITS,
  DEFAULT_DOCUMENT_MAX_BYTES,
  DEFAULT_DOCUMENT_WARN_RATIO,
  commentsErrorFromHttp,
  isOpenPayload,
  resolveDocumentLimits,
  resolveDocumentSizeLimits,
} from '../types'

describe('document size limits and events (SIZE-F1, additive)', () => {
  it('exports default limits (200 MiB and 0.9 warn_ratio) and includes sizeUi in CAPABILITY_KEYS', () => {
    expect(DEFAULT_DOCUMENT_MAX_BYTES).toBe(200 * 1024 * 1024)
    expect(DEFAULT_DOCUMENT_WARN_RATIO).toBe(0.9)
    expect(DEFAULT_DOCUMENT_LIMITS).toEqual({
      max_bytes: 209_715_200,
      warn_ratio: 0.9,
    })
    expect(CAPABILITY_KEYS).toContain('sizeUi')
    expect(resolveDocumentLimits).toBe(resolveDocumentSizeLimits)
  })

  it('resolveDocumentSizeLimits falls back field-by-field for missing or invalid inputs', () => {
    expect(resolveDocumentSizeLimits()).toEqual(DEFAULT_DOCUMENT_LIMITS)
    expect(resolveDocumentSizeLimits(null)).toEqual(DEFAULT_DOCUMENT_LIMITS)
    expect(resolveDocumentSizeLimits('bad')).toEqual(DEFAULT_DOCUMENT_LIMITS)
    expect(resolveDocumentSizeLimits({ max_bytes: 1024, warn_ratio: 0.8 })).toEqual({
      max_bytes: 1024,
      warn_ratio: 0.8,
    })
    expect(resolveDocumentSizeLimits({ max_bytes: 0, warn_ratio: 0.75 })).toEqual({
      max_bytes: DEFAULT_DOCUMENT_MAX_BYTES,
      warn_ratio: 0.75,
    })
    expect(resolveDocumentSizeLimits({ max_bytes: -5, warn_ratio: 0.5 })).toEqual({
      max_bytes: DEFAULT_DOCUMENT_MAX_BYTES,
      warn_ratio: 0.5,
    })
    expect(resolveDocumentSizeLimits({ max_bytes: 1.5, warn_ratio: 0.5 })).toEqual({
      max_bytes: DEFAULT_DOCUMENT_MAX_BYTES,
      warn_ratio: 0.5,
    })
    expect(resolveDocumentSizeLimits({ max_bytes: 4096, warn_ratio: 0 })).toEqual({
      max_bytes: 4096,
      warn_ratio: DEFAULT_DOCUMENT_WARN_RATIO,
    })
    expect(resolveDocumentSizeLimits({ max_bytes: 4096, warn_ratio: 1 })).toEqual({
      max_bytes: 4096,
      warn_ratio: DEFAULT_DOCUMENT_WARN_RATIO,
    })
    expect(resolveDocumentSizeLimits({ max_bytes: 4096, warn_ratio: Number.NaN })).toEqual({
      max_bytes: 4096,
      warn_ratio: DEFAULT_DOCUMENT_WARN_RATIO,
    })
  })

  it('invalid or missing limits never reject init or open envelopes', () => {
    expect(isInitPayload({ ...init, limits: { max_bytes: -1, warn_ratio: 2 } as never })).toBe(true)
    expect(
      isOpenPayload({
        file: { fileId: 'f1', name: 'a.docx' },
        source: { kind: 'bytes', data: new ArrayBuffer(1) },
        limits: { max_bytes: 0, warn_ratio: 0 } as never,
      }),
    ).toBe(true)
  })

  it('validates size_warning, save_blocked, and doc.download envelopes', () => {
    expect(
      parseEnvelope(
        env({
          kind: 'event',
          type: 'size_warning',
          payload: { bytes: 1800, max_bytes: 2000, warn_ratio: 0.9 },
        }),
      ).ok,
    ).toBe(true)
    expect(
      parseEnvelope(
        env({
          kind: 'event',
          type: 'size_warning',
          payload: { bytes: 1800, max_bytes: 2000, warn_ratio: 1 },
        }),
      ).ok,
    ).toBe(false)
    expect(
      parseEnvelope(
        env({
          kind: 'event',
          type: 'save_blocked',
          payload: { bytes: 2500, max_bytes: 2000 },
        }),
      ).ok,
    ).toBe(true)
    expect(
      parseEnvelope(
        env({
          kind: 'event',
          type: 'save_blocked',
          payload: { bytes: -1, max_bytes: 2000 },
        }),
      ).ok,
    ).toBe(false)
    expect(parseEnvelope(env({ kind: 'request', type: 'doc.download', payload: {} })).ok).toBe(true)
    expect(
      parseEnvelope(env({ kind: 'response', type: 'doc.download', payload: { delivered: true } }))
        .ok,
    ).toBe(true)
  })

  it('validates the lag_detected event payload (UNI-1865)', () => {
    const lag = (payload: unknown) =>
      parseEnvelope(env({ kind: 'event', type: 'lag_detected', payload }))
    // both reasons, full and minimal shapes
    expect(
      lag({ reason: 'interactions', worst_ms: 480, count: 3, window_ms: 120_000, bytes: 4096 }).ok,
    ).toBe(true)
    expect(lag({ reason: 'longtask', worst_ms: 1200, count: 1, window_ms: 0 }).ok).toBe(true)
    // a bad payload is rejected: reason enum, non-negative ints, window_ms 0 | 120000
    expect(lag({ reason: 'scroll', worst_ms: 480, count: 3, window_ms: 120_000 }).ok).toBe(false)
    expect(lag({ reason: 'longtask', worst_ms: -1, count: 1, window_ms: 0 }).ok).toBe(false)
    expect(lag({ reason: 'interactions', worst_ms: 480, count: 0, window_ms: 120_000 }).ok).toBe(
      false,
    )
    expect(lag({ reason: 'interactions', worst_ms: 480, count: 3, window_ms: 60_000 }).ok).toBe(
      false,
    )
    expect(
      lag({ reason: 'interactions', worst_ms: 480, count: 3, window_ms: 120_000, bytes: -5 }).ok,
    ).toBe(false)
    expect(lag('interactions')).toMatchObject({ ok: false, reason: 'malformed' })
  })

  it('commentsErrorFromHttp copies fields.max_bytes into error.details.max_bytes on HTTP 413', () => {
    const err = commentsErrorFromHttp(413, {
      error: { code: 'payload_too_large', fields: { max_bytes: 52_428_800 } },
    })
    expect(err.code).toBe('too_large')
    expect(err.status).toBe(413)
    expect(err.details).toEqual({ code: 'payload_too_large', max_bytes: 52_428_800 })
  })

  it('validates api.saveCopy request and response payloads and saveCopy capability (UNI-1872)', () => {
    expect(CAPABILITY_KEYS).toContain('saveCopy')
    expect(FRAME_REQUEST_TYPES).toContain('api.saveCopy')
    const req = (payload: unknown) =>
      parseEnvelope(env({ kind: 'request', type: 'api.saveCopy', payload }))
    const res = (payload: unknown) =>
      parseEnvelope(env({ kind: 'response', type: 'api.saveCopy', payload }))

    expect(req({ data: new ArrayBuffer(8), name: 'Report (copy)' }).ok).toBe(true)
    expect(req({ data: new Uint8Array([1, 2, 3]).buffer, name: 'Báo cáo (bản sao)' }).ok).toBe(true)
    expect(req({ data: new ArrayBuffer(8), name: '' }).ok).toBe(false)
    expect(req({ data: 'not-bytes', name: 'Report (copy)' }).ok).toBe(false)
    expect(req(null).ok).toBe(false)

    expect(res({ documentId: 'doc-copy-1', title: 'Report (copy)' }).ok).toBe(true)
    expect(res({ documentId: '', title: 'Report (copy)' }).ok).toBe(false)
    expect(res({ documentId: 'doc-copy-1', title: '' }).ok).toBe(false)
    expect(res({ documentId: 'doc-copy-1' }).ok).toBe(false)
  })
})

import { commentsAccess, isReadOnlyProfile } from '../types'

describe('read-only profile and close_requested event (UNI-1876, additive)', () => {
  it('tolerates unknown profile values on init like commentsLevel (RFW1-4)', () => {
    expect(PROTOCOL_VERSION).toBe(1)
    expect(isInitPayload(init)).toBe(true)
    expect(isInitPayload({ ...init, profile: undefined })).toBe(true)
    expect(isInitPayload({ ...init, profile: 'readOnly' })).toBe(true)
    expect(
      parseEnvelope(
        env({ kind: 'request', type: 'init', payload: { ...init, profile: 'readOnly' } }),
      ).ok,
    ).toBe(true)

    for (const unknown of ['presenter', 'edit', 'readonly', 'view', '', null, true, false, 1, {}]) {
      expect(isInitPayload({ ...init, profile: unknown } as unknown)).toBe(true)
      expect(
        parseEnvelope(
          env({ kind: 'request', type: 'init', payload: { ...init, profile: unknown } }),
        ).ok,
      ).toBe(true)
    }
  })

  it('validates the close_requested frame event payload', () => {
    const closeEnv = (payload: unknown) =>
      parseEnvelope(env({ kind: 'event', type: 'close_requested', payload }))

    expect(closeEnv({ reason: 'escape' }).ok).toBe(true)
    for (const bad of [
      { reason: 'click' },
      { reason: 'Escape' },
      { reason: '' },
      { reason: null },
      { reason: 1 },
      {},
      null,
      'escape',
    ]) {
      expect(closeEnv(bad)).toMatchObject({ ok: false, reason: 'malformed' })
    }
  })

  it('exposes isReadOnlyProfile helper and forces commentsAccess to view only when profile is readOnly (D4)', () => {
    expect(isReadOnlyProfile({ profile: 'readOnly' })).toBe(true)
    expect(isReadOnlyProfile({})).toBe(false)
    expect(isReadOnlyProfile({ profile: undefined })).toBe(false)
    expect(isReadOnlyProfile({ profile: 'edit' })).toBe(false)
    expect(isReadOnlyProfile(null)).toBe(false)
    expect(isReadOnlyProfile(undefined)).toBe(false)

    // D4: save:false alone keeps comments per commentsLevel
    const commenter = commentsAccess({
      capabilities: { save: false, comments: true },
      commentsLevel: 'comment',
      user: { id: 'u1' },
    })
    expect(commenter).toMatchObject({ enabled: true, level: 'comment', canCreate: true })

    // profile:'readOnly' forces server comments to view-only regardless of commentsLevel
    const viewer = commentsAccess({
      capabilities: { save: false, comments: true },
      commentsLevel: 'edit',
      user: { id: 'u1' },
      profile: 'readOnly',
    })
    expect(viewer).toMatchObject({ enabled: true, level: 'view', canCreate: false })
  })
})

describe('ai.start envelope (UNI-2264, additive)', () => {
  const req = (payload: unknown) =>
    parseEnvelope({
      ns: PROTOCOL_NS,
      v: PROTOCOL_VERSION,
      id: 'h1-ai',
      kind: 'request',
      type: 'ai.start',
      payload,
    }).ok
  const ok = { handoffId: 'H01ABC', text: 'Draft the plan' }

  it('lists the capability and the request type', () => {
    expect(CAPABILITY_KEYS).toContain('aiStart')
    expect(HOST_REQUEST_TYPES).toContain('ai.start')
  })

  it('validates the request payload', () => {
    expect(req(ok)).toBe(true)
    expect(req({ ...ok, displayText: 'Plan' })).toBe(true)
    expect(req({ ...ok, text: 'x'.repeat(8000) })).toBe(true)
    expect(req({ ...ok, handoffId: 'a'.repeat(64) })).toBe(true)
    expect(req({ ...ok, handoffId: '' })).toBe(false)
    expect(req({ ...ok, handoffId: 'a-b' })).toBe(false)
    expect(req({ ...ok, handoffId: 'a'.repeat(65) })).toBe(false)
    expect(req({ ...ok, text: '' })).toBe(false)
    expect(req({ ...ok, text: 'x'.repeat(8001) })).toBe(false)
    expect(req({ ...ok, displayText: 5 })).toBe(false)
    expect(req({ ...ok, displayText: 'x'.repeat(8001) })).toBe(false)
  })

  it('validates the response payload', () => {
    const res = (payload: unknown) =>
      parseEnvelope({
        ns: PROTOCOL_NS,
        v: PROTOCOL_VERSION,
        id: 'h1-ai',
        kind: 'response',
        type: 'ai.start',
        payload,
      }).ok
    expect(res({ queued: true })).toBe(true)
    expect(res({ queued: false })).toBe(false)
  })
})

describe('host chrome: hostChrome, chrome, discussion.set, discussion.state (UNI-2918, additive)', () => {
  const ready = (payload: Record<string, unknown>) =>
    parseEnvelope(
      env({ type: 'ready', payload: { protocolVersion: 1, capabilities: {}, ...payload } }),
    )
  const initEnv = (over: Record<string, unknown>) =>
    parseEnvelope(env({ kind: 'request', type: 'init', payload: { ...init, ...over } }))

  it('lists the parts, the request and the event', () => {
    expect(PROTOCOL_VERSION).toBe(1)
    expect(HOST_CHROME_PARTS).toEqual(['discussion', 'save', 'pages'])
    expect(HOST_REQUEST_TYPES).toContain('discussion.set')
    expect(FRAME_EVENT_TYPES).toContain('discussion.state')
  })

  it('ready.hostChrome is optional, an array of strings (a future part passes)', () => {
    expect(ready({}).ok).toBe(true)
    expect(ready({ hostChrome: [] }).ok).toBe(true)
    expect(ready({ hostChrome: ['discussion', 'save'] }).ok).toBe(true)
    expect(ready({ hostChrome: ['discussion', 'ribbon'] }).ok).toBe(true)
    for (const bad of ['discussion', { discussion: true }, [1], [null], null, true]) {
      expect(ready({ hostChrome: bad })).toMatchObject({ ok: false, reason: 'malformed' })
    }
  })

  it('init.chrome is a hint: any value passes, so it never breaks the handshake', () => {
    expect(isInitPayload(init)).toBe(true)
    expect(initEnv({ chrome: { discussion: 'host', save: 'host' } }).ok).toBe(true)
    expect(initEnv({ chrome: {} }).ok).toBe(true)
    expect(initEnv({ chrome: { pages: 'only' } }).ok).toBe(true)
    expect(initEnv({ chrome: { pages: 'host' } }).ok).toBe(true)
    // an unknown part or value passes: the frame drops what it did not offer
    expect(initEnv({ chrome: { discussion: 'frame', ribbon: 'host' } }).ok).toBe(true)
    // a malformed chrome is accepted too; the frame ignores it (session.chrome stays unset)
    for (const bad of ['host', ['discussion'], null, true, 1]) {
      expect(initEnv({ chrome: bad }).ok).toBe(true)
    }
  })

  it('discussion.set request and response carry {open: boolean}', () => {
    const msg = (kind: string, payload: unknown) =>
      parseEnvelope(env({ kind, type: 'discussion.set', payload })).ok
    expect(msg('request', { open: true })).toBe(true)
    expect(msg('request', { open: false })).toBe(true)
    expect(msg('response', { open: true })).toBe(true)
    for (const bad of [{}, { open: 'yes' }, { open: 1 }, null]) {
      expect(msg('request', bad)).toBe(false)
      expect(msg('response', bad)).toBe(false)
    }
  })

  it('discussion.state carries {open, count} with count a safe integer >= -1', () => {
    const state = (payload: unknown) =>
      parseEnvelope(env({ kind: 'event', type: 'discussion.state', payload })).ok
    expect(state({ open: true, count: 0 })).toBe(true)
    expect(state({ open: false, count: 12 })).toBe(true)
    expect(state({ open: false, count: -1 })).toBe(true)
    expect(state({ open: false, count: 2, returnFocus: true })).toBe(true)
    // additive: an unknown or invalid returnFocus never drops the event (the host reads === true)
    expect(state({ open: false, count: 2, returnFocus: 'yes' })).toBe(true)
    for (const bad of [
      { open: true },
      { count: 1 },
      { open: 'no', count: 1 },
      { open: true, count: -2 },
      { open: true, count: 1.5 },
      { open: true, count: '3' },
      null,
    ]) {
      expect(state(bad)).toBe(false)
    }
  })
})
