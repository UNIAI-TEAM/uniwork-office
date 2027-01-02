// @vitest-environment jsdom
/**
 * Contract tests of the Slides web bridge (GO-B5 S2): every preload method exists, open / save
 * / conflict / save-as / host requests map onto the protocol as documented in
 * web-slides-api.ts and web-host-io.ts, and exports / print / media / clipboard behave.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import JSZip from 'jszip'
import { appClipboard, editorAttachedIds, sessions } from '../../../apps/slides/src/session'
import {
  createDraftRecovery,
  createIdbDraftStore,
  decryptDraft,
  type DraftChoice,
  type DraftHost,
  type DraftRecovery,
  type DraftStore,
} from '../../docs/bridge/draft-recovery'
import { webLanguage } from '../../docs/bridge/browser'
import { pathFor } from '../../docs/bridge/webapi'
import { webText } from '../shared/i18n/strings-web'
import { createFakeIdb } from '../../docs/bridge/testing/fake-idb'
import { createMockPort, protocolError, type MockPort } from '../../docs/bridge/testing/mock-port'
import { setPendingTextEditProbe } from '../../../apps/slides/src/renderer/pending-text-edit'
import { encodePng } from './tiff'
import { cfbKind, createWebSlidesApi, type WebSlidesOptions } from './web-slides-api'
import { SLIDES_WEB_CAPABILITIES, slidesHostGrants } from './capabilities'

const here = dirname(fileURLToPath(import.meta.url))
const FIXTURE = new Uint8Array(readFileSync(join(here, '..', '..', 'fixtures', 'sample.pptx')))
const FIT = 1280

const flush = async (n = 10) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0))
}

/** the keys of the Electron preload's `api` object (the contract the renderer codes against) */
function preloadKeys(): string[] {
  const src = readFileSync(
    join(here, '..', '..', '..', 'apps', 'slides', 'src', 'preload', 'index.ts'),
    'utf8',
  )
  const body = src.slice(
    src.indexOf('const api: SlidesApi = {'),
    src.indexOf('\n}\n', src.indexOf('const api: SlidesApi = {')),
  )
  return [...body.matchAll(/^ {2}([A-Za-z0-9]+)[:(]/gm)].map((m) => m[1]!)
}

interface Setup {
  mock: MockPort
  fileId: string
  api: ReturnType<typeof createWebSlidesApi>['slidesApi']
  web: ReturnType<typeof createWebSlidesApi>
  downloads: Array<{ name: string; blob: Blob }>
}

async function setup(
  opts: WebSlidesOptions & {
    capabilities?: Record<string, unknown>
    user?: string
    bytes?: Uint8Array
    /** the host marks the file view-only for the current token (FileMeta.writable) */
    writable?: boolean
    /** the revision the handshake open reports (G5-03w: an event must be newer than it) */
    revision?: string
    /** SIZE-F1: `init.limits` the host advertises for the session */
    limits?: { max_bytes: number; warn_ratio: number }
  } = {},
): Promise<Setup> {
  const mock = createMockPort()
  const file = mock.seed('deck.pptx', opts.bytes ?? FIXTURE)
  if (opts.writable === false) {
    const open = mock.openPayload(file.fileId)
    mock.override('api.open', () => ({ ...open, file: { ...open.file, writable: false } }))
  }
  const downloads: Setup['downloads'] = []
  const web = createWebSlidesApi(
    {
      client: mock.port,
      capabilities: opts.capabilities ?? {
        ...SLIDES_WEB_CAPABILITIES,
        save: true,
        saveAs: true,
        print: true,
        exportPdf: true,
      },
    },
    { download: (name, blob) => downloads.push({ name, blob }), editorStartMs: 1000, ...opts },
  )
  mock.init({
    documentId: file.fileId,
    ...(opts.limits ? { limits: opts.limits } : {}),
    ...(opts.revision !== undefined
      ? { open: { ...mock.openPayload(file.fileId), file: { ...file, revision: opts.revision } } }
      : {}),
    ...(opts.user ? ({ user: { displayName: opts.user } } as object) : {}),
  })
  return { mock, fileId: file.fileId, api: web.slidesApi, web, downloads }
}

async function titleId(api: Setup['api']): Promise<string> {
  const slides = (await api.getRenderSlides())!
  return slides[0]!.nodes.find((n) => 'text' in n && n.text)!.sourceId
}

function clickChoice(marker: string, label: string): void {
  const root = document.querySelector(`[data-slides-web="${marker}"]`)
  const button = [...(root?.querySelectorAll('button') ?? [])].find((b) => b.textContent === label)
  if (!button) throw new Error(`no "${label}" button in the ${marker} dialog`)
  button.click()
}

/** clicks a labelled choice once it is on screen (a confirmation step renders after an await) */
async function pickChoice(marker: string, label: string): Promise<void> {
  await waitFor(() =>
    [...document.querySelectorAll(`[data-slides-web="${marker}"] button`)].find(
      (b) => b.textContent === label,
    ),
  )
  clickChoice(marker, label)
}

async function waitFor<T>(fn: () => T | null | undefined, tries = 200): Promise<T> {
  for (let i = 0; i < tries; i++) {
    const v = fn()
    if (v) return v
    await flush(1)
  }
  throw new Error('condition not met')
}

beforeEach(() => {
  // jsdom has no object URLs
  let n = 0
  URL.createObjectURL = vi.fn(() => `blob:test/${++n}`)
  URL.revokeObjectURL = vi.fn()
})

afterEach(() => {
  sessions.clear()
  appClipboard.slide = null
  appClipboard.elements = null
  document.body.innerHTML = ''
})

describe('the document’s Mind', () => {
  it('is given to the document the frame was opened for, and to no other', async () => {
    const mock = createMockPort()
    const { fileId } = mock.seed('deck.pptx', FIXTURE)
    Object.assign(mock.port, { getToken: async () => 't', refreshToken: async () => 't' })
    const api = createWebSlidesApi({
      client: mock.port,
      capabilities: { ...SLIDES_WEB_CAPABILITIES },
    }).slidesApi
    mock.init({ documentId: fileId, apiBase: '/api', capabilities: { mindDocument: true } })

    const opened = api.mindHost!(pathFor({ fileId, name: 'Renamed.pptx' }))
    expect(await opened).not.toBeNull()
    expect(await api.mindHost!(pathFor({ fileId: 'other', name: 'Copy.pptx' }))).toBeNull()
    expect(api.mindKey!(pathFor({ fileId, name: 'Renamed.pptx' }))).toBe(fileId)
  })
})

describe('a picture Mind made', () => {
  it('is put in from its bytes, cropped to fill its frame, and one Undo takes it out', async () => {
    vi.stubGlobal('createImageBitmap', async () => ({ width: 4, height: 1 }))
    const { api } = await setup()
    await api.consumePendingOpen(1280)
    const before = (await api.getRenderSlides())![0]!.nodes.length
    const place = { slideIndex: 0, xPx: 40, yPx: 40, wPx: 200, hPx: 200, fitWidthPx: 1280 }
    const png = Buffer.from('iVBORw0KGgo=', 'base64').toString('base64')

    // a web address is not fetched by the frame
    expect(await api.insertImageUrl({ ...place, url: 'https://example.test/a.png' })).toBeNull()
    await api.beginHistoryBatch(true)
    const added = await api.insertImageUrl({ ...place, base64: png, ext: 'png' })
    const swapped = await api.replacePictureUrl({
      slideIndex: 0,
      sourceId: added!.sourceId,
      base64: png,
      ext: 'png',
    })
    await api.endHistoryBatch()
    expect(swapped).not.toBeNull()

    const node = added!.slide.nodes.find((n) => n.sourceId === added!.sourceId)
    expect(node?.type).toBe('picture')
    const session = [...sessions.values()][0]!
    const element = session.opened.deck.slides[0]!.elements.at(-1)!
    expect(element).toMatchObject({ type: 'picture', srcRect: { l: 0.375, r: 0.375 } })
    await api.undo()
    expect((await api.getRenderSlides())![0]!.nodes).toHaveLength(before)
    vi.unstubAllGlobals()
  })
})

describe('a picture Mind made, while it is read', () => {
  const png = 'iVBORw0KGgo='
  const place = { slideIndex: 0, xPx: 40, yPx: 40, wPx: 200, hPx: 200, fitWidthPx: 1280 }

  it.each([
    ['another deck is opened', (id: number) => sessions.set(id, { ...sessions.get(id)! })],
    ['the deck is saved under another name', (id: number) => (sessions.get(id)!.path = 'b.pptx')],
  ])('goes into no deck when %s', async (_name, change) => {
    let decoded!: () => void
    vi.stubGlobal(
      'createImageBitmap',
      () =>
        new Promise((resolve) => {
          decoded = () => resolve({ width: 4, height: 1 })
        }),
    )
    const { api } = await setup()
    await api.consumePendingOpen(1280)
    const id = [...sessions.keys()][0]!
    const elements = (): number => sessions.get(id)!.opened.deck.slides[0]!.elements.length
    const before = elements()

    const asked = api.insertImageUrl({ ...place, base64: png, ext: 'png' })
    change(id)
    decoded()

    expect(await asked).toBeNull()
    expect(elements()).toBe(before)
    vi.unstubAllGlobals()
  })
})

describe('slidesApi contract', () => {
  it('implements every preload method (no Proxy fallback)', async () => {
    const { api } = await setup()
    const keys = preloadKeys()
    expect(keys.length).toBeGreaterThanOrEqual(181)
    // These optional native integrations have no web transport. The renderer
    // detects their absence before offering desktop video export or local skills.
    type OptionalKey<T> = { [K in keyof T]-?: object extends Pick<T, K> ? K : never }[keyof T]
    const desktopOnly = [
      'getMeasurementUnit',
      'onMeasurementUnitChanged',
      // the desktop asks before closing over an open text box; the frame has no close of its own
      'setTextDraft',
      'pickExportVideoPath',
      'videoFileOpen',
      'videoFileWrite',
      'videoAudioWrite',
      'getVideoExportSupport',
      'videoFileClose',
      'skillsList',
      'skillText',
      'openSkillsSettings',
    ] as const satisfies readonly OptionalKey<typeof api>[]
    expect(keys.filter((k) => !(k in api)).sort()).toEqual([...desktopOnly].sort())
    // the web-only optional members (SlidesApi: the desktop never sets them)
    expect(Object.keys(api).filter((k) => !keys.includes(k))).toEqual([
      'noteDocumentMounted',
      'mindHost',
      'mindKey',
      'mindRun',
      'openInDesktopApp',
      'presenterOpenAudience',
      'presenterCloseAudience',
    ])
  })

  it('the installed web capabilities keep AI, autosave and desktop-only features off', () => {
    for (const key of [
      'ai',
      'autoSave',
      'autoSaveToDisk',
      'open',
      'recents',
      'fontDownload',
      'fontInstallLocal',
      'model3d',
      'slideRecord',
      'headlessExport',
    ])
      expect(SLIDES_WEB_CAPABILITIES[key]).toBe(false)
    // the presenter view's audience window works in the browser (SP1)
    expect(SLIDES_WEB_CAPABILITIES.presenterWindow).toBe(true)
  })
})

describe('open', () => {
  it('preview cancellation uses the shared engine and preserves undo/redo in the editable web frame', async () => {
    const { api, mock } = await setup()
    await api.consumePendingOpen(FIT)
    const original = (await api.getRenderSlides())![0]!
    const node = original.nodes.find((n) => !n.decoration)!
    const op = {
      slideIndex: 0,
      sourceId: node.sourceId,
      fitWidthPx: FIT,
      xPx: node.box.x,
      yPx: node.box.y,
      wPx: node.box.w + 40,
      hPx: node.box.h,
      rotationDeg: node.box.rotationDeg,
    }
    await api.editTransform(op)
    await api.undo()
    await api.editTransform({ ...op, wPx: node.box.w + 80, preview: true })
    const restored = await api.cancelTransformPreview({ slideIndex: 0 })
    expect(restored).toEqual(original)
    expect(await api.isDirty()).toBe(false)
    expect(
      (await api.redo())![0]!.nodes.find((n) => n.sourceId === node.sourceId)!.box.w,
    ).toBeCloseTo(node.box.w + 40)
    expect(mock.calls.some((c) => c.type === 'api.save' || c.type === 'api.saveAs')).toBe(false)
  })

  it('preview cancellation remains unavailable through a read-only web host', async () => {
    const { api } = await setup({ capabilities: { ...SLIDES_WEB_CAPABILITIES, save: false } })
    await api.consumePendingOpen(FIT)
    const original = await api.getRenderSlides()
    expect(await api.cancelTransformPreview({ slideIndex: 0 })).toBeNull()
    expect(await api.masterCancelTransformPreview()).toBeNull()
    expect(await api.getRenderSlides()).toEqual(original)
    expect(await api.isDirty()).toBe(false)
  })

  it('opens init.documentId through api.open at boot and reports title / clean state', async () => {
    const { mock, api } = await setup()
    const opened = (await api.consumePendingOpen(FIT))!
    expect(opened.slides).toHaveLength(5)
    expect(opened.path).toMatch(/^uniwork:\/\/files\/f1\/deck\.pptx$/)
    expect(mock.titles).toContain('deck.pptx')
    expect(mock.calls.map((c) => c.type)).toContain('api.open')
    expect(await api.isDirty()).toBe(false)
  })

  it('refuses legacy .ppt / encrypted containers with a fatal notice', async () => {
    const cfb = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0])
    expect(cfbKind(cfb)).toBe('legacy')
    const enc = new Uint8Array([
      ...cfb,
      ...new TextEncoder().encode('E\0n\0c\0r\0y\0p\0t\0e\0d\0P\0a\0c\0k\0a\0g\0e\0'),
    ])
    expect(cfbKind(enc)).toBe('encrypted')
    const { mock, api } = await setup({ bytes: cfb })
    expect(await api.consumePendingOpen(FIT)).toBeNull()
    expect(document.querySelector('[data-slides-web="fatal"]')).not.toBeNull()
    expect(mock.errors.at(-1)?.fatal).toBe(true)
    expect(await api.save()).toMatchObject({ ok: false })
  })

  it('a host `open` replaces the deck and notifies onOpened', async () => {
    const { mock, api } = await setup()
    await api.consumePendingOpen(FIT)
    const other = mock.seed('other.pptx', FIXTURE)
    const seen: string[] = []
    api.onOpened((r) => seen.push(r.path))
    await mock.host.open(mock.openPayload(other.fileId))
    expect(seen).toEqual([`uniwork://files/${other.fileId}/other.pptx`])
  })
})

describe('save', () => {
  it('edits mark dirty; save sends api.save with the etag, no auto flag, and clears dirty', async () => {
    const { mock, api, fileId } = await setup()
    await api.consumePendingOpen(FIT)
    await api.editText({
      slideIndex: 0,
      sourceId: await titleId(api),
      paragraphs: [{ runs: [{ text: 'x' }] }],
    })
    await flush()
    expect(mock.dirty.at(-1)).toBe(true)
    const r = await api.save()
    expect(r).toMatchObject({ ok: true, path: `uniwork://files/${fileId}/deck.pptx` })
    const call = mock.calls.find((c) => c.type === 'api.save')!
    expect(call.payload).toMatchObject({ fileId, etag: `"${fileId}-v1"` })
    expect(call.payload).not.toHaveProperty('auto')
    expect(mock.saved.at(-1)).toMatchObject({ initiatedByFrame: true })
    await flush()
    expect(mock.dirty.at(-1)).toBe(false)
    expect(await api.isDirty()).toBe(false)
  })

  it('conflict dialog focuses Cancel, not Reload latest (discards edits) or the destructive Overwrite', async () => {
    const { mock, api, fileId } = await setup()
    await api.consumePendingOpen(FIT)
    await api.setNotes({ slideIndex: 0, text: 'mine' })
    mock.bumpRemote(fileId)
    const pending = api.save()
    await waitFor(() => document.querySelector('[data-slides-web="conflict"]'))
    expect((document.activeElement as HTMLElement | null)?.textContent).toBe('Cancel')
    expect(document.querySelector('[data-slides-web="conflict"] .ow-dlg-close')).not.toBeNull()
    clickChoice('conflict', 'Cancel')
    await pending
  })

  it('a network failure on save reads as localised text, without the raw browser error', async () => {
    const { mock, api } = await setup()
    await api.consumePendingOpen(FIT)
    await api.setNotes({ slideIndex: 0, text: 'mine' })
    mock.override('api.save', () => Promise.reject(protocolError('network', 'Failed to fetch')))
    const res = (await api.save()) as { ok: boolean; error?: string }
    expect(res.ok).toBe(false)
    expect(res.error).toBe('UniWork could not be reached. Check your connection and try again.')
    expect(res.error).not.toMatch(/Failed to fetch|^Error:/)
  })

  it('conflict -> Overwrite re-reads the head etag and saves again', async () => {
    const { mock, api, fileId } = await setup()
    await api.consumePendingOpen(FIT)
    await api.setNotes({ slideIndex: 0, text: 'mine' })
    mock.bumpRemote(fileId)
    const pending = api.save()
    await waitFor(() => document.querySelector('[data-slides-web="conflict"]'))
    expect(mock.errors.at(-1)?.error).toMatchObject({ code: 'conflict' })
    clickChoice('conflict', 'Overwrite…')
    // the confirmation step: nothing is written before it
    await pickChoice('conflict', 'Overwrite')
    expect(await pending).toMatchObject({ ok: true })
    expect(mock.calls.filter((c) => c.type === 'api.save')).toHaveLength(2)
  })

  it('conflict -> Reload latest replaces the deck; Cancel keeps it dirty', async () => {
    const { mock, api, fileId } = await setup()
    await api.consumePendingOpen(FIT)
    const reloaded: string[] = []
    api.onOpened((r) => reloaded.push(r.path))
    await api.setNotes({ slideIndex: 0, text: 'mine' })
    mock.bumpRemote(fileId)
    let pending = api.save()
    await waitFor(() => document.querySelector('[data-slides-web="conflict"]'))
    clickChoice('conflict', 'Cancel')
    expect(await pending).toMatchObject({
      ok: false,
      error: expect.stringMatching(/changed elsewhere/),
    })
    expect(await api.isDirty()).toBe(true)
    pending = api.save()
    await waitFor(() => document.querySelector('[data-slides-web="conflict"]'))
    clickChoice('conflict', 'Reload latest')
    await pickChoice('conflict', 'Discard changes and reload')
    expect(await pending).toMatchObject({ ok: false })
    expect(reloaded).toHaveLength(1)
    expect(await api.isDirty()).toBe(false)
  })

  it('a host `save` request runs the renderer save flow; its conflict opens the frame dialog', async () => {
    const { mock, api, fileId } = await setup()
    await api.consumePendingOpen(FIT)
    api.onCloseSaveRequest(() => {
      void api.save().then((r) => api.reportCloseSaveResult(r.ok))
    })
    await api.setNotes({ slideIndex: 0, text: 'host save' })
    expect(await mock.host.save({ reason: 'navigate' } as never)).toMatchObject({ ok: true })
    expect(mock.saved.at(-1)).toMatchObject({ initiatedByFrame: false })
    await api.setNotes({ slideIndex: 0, text: 'again' })
    mock.bumpRemote(fileId)
    const res = mock.host.save({ reason: 'navigate' } as never)
    await pickChoice('conflict', 'Cancel')
    expect(await res).toMatchObject({ ok: false, error: { code: 'cancelled' } })
    expect(document.querySelector('[data-slides-web="conflict"]')).toBeNull()
  })

  it('a host `save` conflict: one dialog, DOM order, Overwrite… confirmed answers the new version', async () => {
    const { mock, api, fileId } = await setup()
    await api.consumePendingOpen(FIT)
    api.onCloseSaveRequest(() => {
      void api.save().then((r) => api.reportCloseSaveResult(r.ok))
    })
    await api.setNotes({ slideIndex: 0, text: 'mine' })
    mock.bumpRemote(fileId)
    const res = mock.host.save({ reason: 'user' } as never)
    await waitFor(() => document.querySelector('[data-slides-web="conflict"] [data-choice]'))
    expect(document.querySelectorAll('[role="alertdialog"]')).toHaveLength(1)
    expect(
      [...document.querySelectorAll('[data-choice]')].map((b) => (b as HTMLElement).dataset.choice),
    ).toEqual(['reload', 'overwrite', 'cancel'])
    clickChoice('conflict', 'Overwrite…')
    await pickChoice('conflict', 'Overwrite')
    expect(await res).toMatchObject({ ok: true, versionId: 'v3' })
    expect(
      mock.errors.filter((e) => (e.error as { code?: string }).code === 'conflict'),
    ).toHaveLength(0)
  })

  it('the conflict dialog offers no Overwrite… for a deck the current token cannot edit', async () => {
    const { mock, api, fileId } = await setup({ writable: false })
    await api.consumePendingOpen(FIT)
    await api.setNotes({ slideIndex: 0, text: 'mine' })
    mock.bumpRemote(fileId)
    const pending = api.save()
    await waitFor(() => document.querySelector('[data-slides-web="conflict"] [data-choice]'))
    expect(
      [...document.querySelectorAll('[data-choice]')].map((b) => (b as HTMLElement).dataset.choice),
    ).toEqual(['reload', 'cancel'])
    clickChoice('conflict', 'Cancel')
    await pending
  })

  it('a host `save` conflict -> Reload answers ok without a versionId', async () => {
    const { mock, api, fileId } = await setup()
    await api.consumePendingOpen(FIT)
    api.onCloseSaveRequest(() => {
      void api.save().then((r) => api.reportCloseSaveResult(r.ok))
    })
    await api.setNotes({ slideIndex: 0, text: 'mine' })
    mock.bumpRemote(fileId)
    const res = mock.host.save({ reason: 'user' } as never)
    await pickChoice('conflict', 'Reload latest')
    expect(
      document.querySelector('[data-slides-web="conflict"] [data-choice="download"]'),
    ).toBeNull()
    await pickChoice('conflict', 'Discard changes and reload')
    const answer = await res
    expect(answer).toMatchObject({ ok: true, file: { fileId } })
    expect(answer).not.toHaveProperty('versionId')
  })

  it('a host `save` conflict reads as a conflict, not as "try again" (a retry conflicts again)', async () => {
    const { mock, api, fileId } = await setup()
    await api.consumePendingOpen(FIT)
    let failure = ''
    api.onCloseSaveRequest(() => {
      void api.save().then((r) => {
        failure = r.ok ? '' : String(r.error)
        api.reportCloseSaveResult(r.ok)
      })
    })
    await api.setNotes({ slideIndex: 0, text: 'again' })
    mock.bumpRemote(fileId)
    const res = mock.host.save({ reason: 'navigate' } as never)
    await pickChoice('conflict', 'Cancel')
    await res
    expect(failure).toMatch(/changed elsewhere/)
    expect(failure).not.toMatch(/try again/i)
  })

  it('save as: the renderer flow under a host `saveAs` uses the host name; cancel -> ok:false', async () => {
    const { mock, api } = await setup()
    await api.consumePendingOpen(FIT)
    api.onMenuCommand((cmd) => {
      if (cmd === 'save-as') void api.saveAs('Renderer default')
    })
    const renamed: string[] = []
    api.onRenamed((p) => renamed.push(p))
    const res = await mock.host.saveAs({ name: 'Host name' } as never)
    expect(res).toMatchObject({ ok: true, file: { name: 'Host name.pptx' } })
    expect(renamed.at(-1)).toMatch(/Host name\.pptx$/)
    mock.override('api.saveAs', () => Promise.reject(protocolError('cancelled')))
    expect(await api.saveAs('Copy')).toEqual({ ok: false })
  })

  it('closeCheck reports dirty and never autosave', async () => {
    const { mock, api } = await setup()
    await api.consumePendingOpen(FIT)
    expect(await mock.host['doc.closeCheck']({} as never)).toEqual({
      dirty: false,
      autoSave: false,
    })
    await api.setNotes({ slideIndex: 0, text: 'x' })
    expect(await mock.host['doc.closeCheck']({} as never)).toEqual({ dirty: true, autoSave: false })
  })

  // S-01 (visual test): text typed on the canvas is not in the session until the box commits,
  // yet the leave dialog and the header chip must already see it
  it('typing in the on-canvas editor or the notes pane is dirty before it is committed', async () => {
    const { mock, api, web } = await setup()
    await api.consumePendingOpen(FIT)
    const editor = document.createElement('div')
    editor.className = 'slide-text-editor'
    editor.contentEditable = 'true'
    document.body.append(editor)
    try {
      expect(web.isDirty()).toBe(false)
      editor.dispatchEvent(new Event('input', { bubbles: true }))
      expect(mock.dirty.at(-1)).toBe(true)
      expect(web.isDirty()).toBe(true)
      expect(await mock.host['doc.closeCheck']({} as never)).toEqual({
        dirty: true,
        autoSave: false,
      })
      // cancelled (Escape removes the box, nothing was committed): clean again
      editor.remove()
      await new Promise((r) => setTimeout(r, 800)) // the watcher notices the removed editor
      expect(mock.dirty.at(-1)).toBe(false)
      expect(web.isDirty()).toBe(false)

      const notes = document.createElement('div')
      notes.className = 'notes-pane'
      const area = document.createElement('textarea')
      notes.append(area)
      document.body.append(notes)
      area.dispatchEvent(new Event('input', { bubbles: true }))
      expect(web.isDirty()).toBe(true)
      // blur: the page commits the notes to the session, which carries the edit from here on
      await api.setNotes({ slideIndex: 0, text: 'typed' })
      area.dispatchEvent(new Event('focusout', { bubbles: true }))
      await new Promise((r) => setTimeout(r, 400))
      expect(web.isDirty()).toBe(true) // still dirty, now through the session
      notes.remove()
    } finally {
      editor.remove()
    }
  })

  it('text typed outside the slide editors (dialogs, search boxes) does not mark the deck dirty', async () => {
    const { api, web } = await setup()
    await api.consumePendingOpen(FIT)
    const field = document.createElement('input')
    document.body.append(field)
    field.dispatchEvent(new Event('input', { bubbles: true }))
    expect(web.isDirty()).toBe(false)
    field.remove()
  })

  // S-02 (visual test): "Deck Vietnamese Notes.pptx" keeps the note in a plain shape named
  // "Notes Placeholder" with no <p:ph>; the editor pane and the Presenter View read it with getNotes
  it('getNotes reads notes held in a plain "Notes" shape without a placeholder', async () => {
    const zip = await JSZip.loadAsync(FIXTURE)
    const slide1Rels = await zip.file('ppt/slides/_rels/slide1.xml.rels')!.async('string')
    expect(slide1Rels).not.toContain('notesSlide')
    zip.file(
      'ppt/slides/_rels/slide1.xml.rels',
      slide1Rels.replace(
        '</Relationships>',
        '<Relationship Id="rIdN1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide1.xml"/></Relationships>',
      ),
    )
    zip.file(
      'ppt/notesSlides/notesSlide1.xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Notes Placeholder"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr wrap="square"/><a:lstStyle/><a:p><a:r><a:rPr lang="vi-VN" sz="2400"/><a:t>Ghi chú trình bày cho buổi họp tuần.</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>',
    )
    const ct = await zip.file('[Content_Types].xml')!.async('string')
    zip.file(
      '[Content_Types].xml',
      ct.replace(
        '</Types>',
        '<Override PartName="/ppt/notesSlides/notesSlide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/></Types>',
      ),
    )
    const bytes = await zip.generateAsync({ type: 'uint8array' })
    const { api } = await setup({ bytes })
    await api.consumePendingOpen(FIT)
    expect(await api.getNotes(0)).toBe('Ghi chú trình bày cho buổi họp tuần.')
  })
})

describe('draft recovery (C18)', () => {
  /** one browser profile: the IndexedDB store and the host's session key outlive the tabs */
  async function browserProfile() {
    const store: DraftStore = createIdbDraftStore(createFakeIdb().idb)
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ])
    const grant = { key, scope: 'u1:f1' }
    const live: DraftRecovery[] = []
    let answer: DraftChoice = 'restore'
    const prompt = vi.fn(async () => answer)
    /** one frame (tab) of the Slides module in this profile */
    const tab = async () => {
      let recovery!: DraftRecovery
      const s = await setup({
        drafts: (host: DraftHost) => {
          recovery = createDraftRecovery({
            module: 'slides',
            host,
            prompt,
            store,
            recovery: () => grant,
            target: new EventTarget() as unknown as Window,
          })
          live.push(recovery)
          return recovery
        },
      })
      return { ...s, recovery }
    }
    return {
      store,
      grant,
      prompt,
      tab,
      answer: (c: DraftChoice) => {
        answer = c
      },
      dispose: () => live.forEach((r) => r.dispose()),
    }
  }

  let profile: Awaited<ReturnType<typeof browserProfile>> | null = null
  afterEach(() => {
    profile?.dispose()
    profile = null
  })

  /** tab 1 edits the notes and keeps a draft, then "crashes" (its session is gone) */
  async function crashedTab(p: NonNullable<typeof profile>) {
    const first = await p.tab()
    await first.api.consumePendingOpen(FIT)
    await first.recovery.flush()
    expect(await p.store.list('u1:f1:')).toEqual([]) // clean: nothing is written
    await first.api.setNotes({ slideIndex: 0, text: 'draft notes' })
    await first.recovery.flush()
    first.recovery.dispose()
    sessions.clear()
    document.body.innerHTML = ''
  }

  it('writes an encrypted pptx while dirty, keyed by scope, etag and tab', async () => {
    profile = await browserProfile()
    await crashedTab(profile)
    const records = await profile.store.list('u1:f1:')
    expect(records).toHaveLength(1)
    expect(records[0]!.key).toMatch(/^u1:f1:"f1-v1":[0-9a-f]{16}$/)
    const { record } = records[0]!
    expect(record).toMatchObject({ module: 'slides', name: 'deck.pptx', baseEtag: '"f1-v1"' })
    // stored as ciphertext, not as a zip
    expect([...new Uint8Array(record.ciphertext, 0, 2)]).not.toEqual([0x50, 0x4b])
    const plain = await decryptDraft(profile.grant.key, records[0]!.key, record)
    expect([...new Uint8Array(plain!, 0, 2)]).toEqual([0x50, 0x4b])
  })

  it('Restore opens the draft bytes as a dirty deck; a save deletes the draft', async () => {
    profile = await browserProfile()
    await crashedTab(profile)
    profile.answer('restore')
    const { mock, api, fileId } = await profile.tab()
    const opened = await api.consumePendingOpen(FIT)
    expect(opened?.path).toBe(`uniwork://files/${fileId}/deck.pptx`)
    expect(profile.prompt).toHaveBeenCalledTimes(1)
    expect(await api.getNotes(0)).toBe('draft notes')
    expect(await api.isDirty()).toBe(true)
    await flush()
    expect(mock.dirty.at(-1)).toBe(true)
    // the save goes to the same file with the etag the draft was opened against
    expect(await api.save()).toMatchObject({ ok: true })
    const call = mock.calls.find((c) => c.type === 'api.save')!
    expect(call.payload).toMatchObject({ fileId, etag: `"${fileId}-v1"` })
    await flush()
    expect(await profile.store.list('u1:f1:')).toEqual([])
    expect(await api.isDirty()).toBe(false)
  })

  it('Discard opens the server bytes clean and deletes the draft', async () => {
    profile = await browserProfile()
    await crashedTab(profile)
    profile.answer('discard')
    const { mock, api } = await profile.tab()
    await api.consumePendingOpen(FIT)
    expect(profile.prompt).toHaveBeenCalledTimes(1)
    expect(await api.getNotes(0)).not.toBe('draft notes')
    expect(await api.isDirty()).toBe(false)
    expect(mock.dirty.at(-1) ?? false).toBe(false)
    expect(await profile.store.list('u1:f1:')).toEqual([])
  })

  // N3-02 (visual round 3): text typed in a box still in edit mode never reached the draft
  it('a text box still in edit mode is in the draft, and the edit stays open', async () => {
    profile = await browserProfile()
    const first = await profile.tab()
    await first.api.consumePendingOpen(FIT)
    const sourceId = await titleId(first.api)
    setPendingTextEditProbe(() => ({
      slideIndex: 0,
      sourceId,
      paragraphs: [{ runs: [{ text: 'typed, not yet committed' }] }],
    }))
    const before = await first.api.isDirty()
    await first.recovery.flush()
    setPendingTextEditProbe(null)
    first.recovery.dispose()
    // the draft copy did not touch the session: still the committed deck
    expect(before).toBe(false)
    expect(await first.api.isDirty()).toBe(false)
    sessions.clear()
    document.body.innerHTML = ''
    const records = await profile.store.list('u1:f1:')
    expect(records).toHaveLength(1)
    profile.answer('restore')
    const second = await profile.tab()
    await second.api.consumePendingOpen(FIT)
    const slides = await second.api.getRenderSlides()
    const node = slides![0]!.nodes.find((n) => 'placeholder' in n && n.placeholder === 'ctrTitle')!
    const lines = 'text' in node && node.text ? node.text.lines : []
    expect(lines.map((l) => l.runs.map((r) => r.text).join('')).join('')).toBe(
      'typed, not yet committed',
    )
  })

  it('another document (not the init one) gets no draft written', async () => {
    profile = await browserProfile()
    const { mock, api, recovery } = await profile.tab()
    await api.consumePendingOpen(FIT)
    const other = mock.seed('other.pptx', FIXTURE)
    await mock.host.open(mock.openPayload(other.fileId))
    await api.setNotes({ slideIndex: 0, text: 'other edits' })
    await recovery.flush()
    expect(await profile.store.list('u1:')).toEqual([])
  })
})

describe('view-only (no host save grant)', () => {
  it('serves reads, refuses edits and saves, ignores Ctrl+S', async () => {
    const { api, mock } = await setup({ capabilities: { ...SLIDES_WEB_CAPABILITIES } })
    expect((await api.consumePendingOpen(FIT))?.slides).toHaveLength(5)
    expect(await api.getRenderSlides()).toHaveLength(5)
    expect(await api.setNotes({ slideIndex: 0, text: 'x' })).toBeNull()
    expect(await api.getNotes(0)).not.toBe('x')
    expect(await api.isDirty()).toBe(false)
    expect(await api.save()).toMatchObject({ ok: false, error: expect.any(String) })
    const seen: string[] = []
    api.onMenuCommand((c) => seen.push(c))
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 's', ctrlKey: true, cancelable: true }),
    )
    expect(seen).toEqual([])
    expect(mock.calls.filter((c) => c.type === 'api.save')).toHaveLength(0)
  })

  // N-02 (visual round 2): with a token `can_edit: false` the canvas still took typing
  it('answers uniworkState readOnly so the renderer keeps Reading view, and typing never marks dirty', async () => {
    const view = await setup({ capabilities: { ...SLIDES_WEB_CAPABILITIES } })
    await view.api.consumePendingOpen(FIT)
    expect(await view.api.uniworkState()).toEqual({ bound: false, readOnly: true })
    const editor = document.createElement('div')
    editor.className = 'slide-text-editor'
    editor.contentEditable = 'true'
    document.body.append(editor)
    editor.dispatchEvent(new Event('input', { bubbles: true }))
    expect(view.web.isDirty()).toBe(false)
    expect(view.mock.dirty.at(-1)).not.toBe(true)
    expect(await view.api.save()).toMatchObject({ ok: false })
    editor.remove()
  })

  it('an editing frame is not read-only', async () => {
    const { api } = await setup()
    expect(await api.uniworkState()).toEqual({ bound: false, readOnly: false })
  })

  it('host grants turn save / saveAs / open / recents / print / exportPdf / exportHtml on', () => {
    expect(
      slidesHostGrants({
        save: true,
        saveAs: true,
        filePick: true,
        recents: true,
        print: true,
        exportPdf: true,
        exportHtml: true,
      }),
    ).toEqual({
      save: true,
      saveAs: true,
      open: true,
      recents: true,
      print: true,
      exportPdf: true,
      exportHtml: true,
      desktopOpen: false,
      // the shared hostGrants carries saveCopy since UNI-1920; no grant was passed here
      saveCopy: false,
    })
    expect(slidesHostGrants({ desktopOpen: true }).desktopOpen).toBe(true)
    expect(slidesHostGrants({})).toEqual({
      save: false,
      saveAs: false,
      open: false,
      recents: false,
      print: false,
      exportPdf: false,
      exportHtml: false,
      desktopOpen: false,
      saveCopy: false,
    })
  })
})

describe('open in the desktop app (A7 contract, app.open)', () => {
  it('asks the host to run its flow with the opaque feature tag and relays the outcome', async () => {
    const { api, mock } = await setup()
    mock.override('app.open', () => ({ outcome: 'installer' }))
    await expect(api.openInDesktopApp!('slides.linkedMedia')).resolves.toEqual({
      outcome: 'installer',
    })
    expect(mock.calls.filter((c) => c.type === 'app.open').map((c) => c.payload)).toEqual([
      { feature: 'slides.linkedMedia' },
    ])
  })

  it('an old host without app.open (unsupported) or a failing flow answers unavailable', async () => {
    const { api, mock } = await setup()
    mock.override('app.open', () => {
      throw Object.assign(new Error('nope'), { code: 'unsupported' })
    })
    await expect(api.openInDesktopApp!('slides.printPdf')).resolves.toEqual({
      outcome: 'unavailable',
    })
  })
})

describe('menu accelerators', () => {
  it('mod+S / mod+Shift+S become the save / save-as menu commands; mod+O only when granted', async () => {
    const { api } = await setup()
    await api.consumePendingOpen(FIT)
    const seen: string[] = []
    api.onMenuCommand((c) => seen.push(c))
    const press = (key: string, shiftKey = false) => {
      const e = new KeyboardEvent('keydown', { key, ctrlKey: true, shiftKey, cancelable: true })
      window.dispatchEvent(e)
      return e.defaultPrevented
    }
    expect(press('s')).toBe(true)
    expect(press('S', true)).toBe(true)
    expect(press('o')).toBe(true)
    expect(press('z')).toBe(false)
    expect(seen).toEqual(['save', 'save-as'])
  })
})

describe('host io', () => {
  it('recents only when granted; comment author from init.user', async () => {
    const off = await setup({ user: 'Lan Anh' })
    await off.api.consumePendingOpen(FIT)
    expect(await off.api.getRecentFiles()).toEqual([])
    const comments = await off.api.addComment({ slideIndex: 0, text: 'hi' })
    expect(comments?.[0]).toMatchObject({ author: 'Lan Anh' })
    sessions.clear()
    const on = await setup({
      capabilities: { ...SLIDES_WEB_CAPABILITIES, save: true, saveAs: true, recents: true },
    })
    await on.api.consumePendingOpen(FIT)
    expect(await on.api.getRecentFiles()).toEqual([`uniwork://files/${on.fileId}/deck.pptx`])
  })

  it('inserts a picked image from the file input', async () => {
    const png = encodePng(new Uint8Array(4 * 4), 2, 2)
    const { api } = await setup({
      pickFiles: async () => [
        new File([png as Uint8Array<ArrayBuffer>], 'pic.png', { type: 'image/png' }),
      ],
    })
    await api.consumePendingOpen(FIT)
    const r = await api.insertImage(0, FIT)
    expect(r && 'sourceId' in r ? r.sourceId : null).toBeTruthy()
  })

  it('media playback gets a blob: URL, never a data: URL', async () => {
    const { api } = await setup()
    await api.consumePendingOpen(FIT)
    const added = (await api.addMediaBytes({
      slideIndex: 0,
      kind: 'video',
      base64: btoa('fake-webm-recording'),
      ext: 'webm',
      fitWidthPx: FIT,
    }))!
    const media = await api.getMediaData(0, added.sourceId)
    expect(media).toEqual({ kind: 'video', dataUrl: 'blob:test/1' })
    // cached per element
    expect(await api.getMediaData(0, added.sourceId)).toEqual(media)
  })

  it('clipboard: an in-app copy is recognised by its marker, an external copy wins', async () => {
    let text = ''
    const clipboard = {
      writeText: async (t: string) => {
        text = t
      },
      readText: async () => text,
    }
    const { api } = await setup({ clipboard })
    await api.consumePendingOpen(FIT)
    expect(await api.copyElements({ slideIndex: 0, sourceIds: [await titleId(api)] })).toBe(1)
    await flush()
    expect(await api.clipboardExternal()).toEqual({ kind: 'internal' })
    text = 'copied elsewhere'
    expect(await api.clipboardExternal()).toEqual({ kind: 'text', text: 'copied elsewhere' })
    expect(await api.clipboardProbe()).toBe(true)
  })
})

describe('export and print', () => {
  const png = () => btoa(String.fromCharCode(...encodePng(new Uint8Array(16), 2, 2)))

  it('exportImages downloads one zip of <base>-NN.png', async () => {
    const { api, downloads } = await setup()
    expect(await api.pickExportDir()).toBeTruthy()
    const r = await api.exportImages({
      dir: 'web-download',
      baseName: 'Deck',
      pngsBase64: [png(), png()],
    })
    expect(r).toEqual({ ok: true, paths: ['Deck-images.zip'] })
    const zip = await JSZip.loadAsync(await downloads[0]!.blob.arrayBuffer())
    expect(Object.keys(zip.files)).toEqual(['Deck-01.png', 'Deck-02.png'])
  })

  it('printSlides prints the desktop print document; a host print waits for it', async () => {
    const printed: string[] = []
    const { mock, api } = await setup({
      print: async (html) => {
        printed.push(html)
        return { ok: true }
      },
    })
    await api.consumePendingOpen(FIT)
    api.onMenuCommand((cmd) => {
      if (cmd === 'print')
        void api.printSlides({ pngsBase64: [png()], widthPx: 1280, heightPx: 720, layout: 'full' })
    })
    expect(await mock.host.print({} as never)).toEqual({ printed: true })
    expect(printed[0]).toContain('<img src="data:image/png;base64,')
    expect(printed[0]).toContain('@page')
  })

  it('pickExportPdfPath names a .pdf download (no path on the web)', async () => {
    const { api } = await setup()
    expect(await api.pickExportPdfPath('Quarterly review')).toBe('Quarterly review.pdf')
  })
})

describe('hidden features answer with typed stubs', () => {
  it('AI, fonts, presenter, headless', async () => {
    const { api } = await setup()
    expect(await api.cloudGenStatus()).toEqual({ enabled: false })
    expect(await api.landGeneratedPages([], FIT)).toHaveProperty('error')
    expect(await api.presenterStart()).toEqual({ audience: false })
    expect(await api.fontCatalog()).toEqual([])
    expect(await api.consumeHeadlessExport()).toBeNull()
    expect(await api.getAutoSaveDefault()).toEqual({ on: false, updatedAt: 0 })
    expect(typeof api.onAiStream(() => {})).toBe('function')
  })
})

// G5-03w: a newer version saved elsewhere (doc.remoteVersion)
describe('new version on UniWork (doc.remoteVersion)', () => {
  const event = (fileId: string, revision: string) => ({
    document_id: fileId,
    revision,
    version_id: `v${revision}`,
    saved_at: new Date(Date.UTC(2026, 9, 12, 8)).toISOString(),
    author_name: 'Trần An',
  })
  const barText = () => document.querySelector('.uw-remote-bar-text')?.textContent ?? null

  it('clean: the deck is re-read through api.open on the event version and onOpened fires', async () => {
    const { mock, api, fileId } = await setup({ revision: '10' })
    await api.consumePendingOpen(FIT)
    const seen: string[] = []
    api.onOpened((r) => seen.push(r.path))
    mock.override('api.open', (payload) => {
      const open = mock.openPayload((payload as { fileId: string }).fileId)
      return { ...open, file: { ...open.file, revision: '12', versionId: 'v12' } }
    })
    mock.sendRemoteVersion(event(fileId, '12'))
    await waitFor(() => (seen.length ? seen : null))
    expect(seen).toEqual([`uniwork://files/${fileId}/deck.pptx`])
    expect(mock.calls.filter((c) => c.type === 'api.open').at(-1)!.payload).toEqual({
      fileId,
      versionId: 'v12',
    })
    expect(barText()).toContain('12')
  })

  it('dirty: the deck is kept and the warn bar offers Reload', async () => {
    const { mock, api, fileId } = await setup({ revision: '10' })
    await api.consumePendingOpen(FIT)
    const seen: string[] = []
    api.onOpened((r) => seen.push(r.path))
    await api.setNotes({ slideIndex: 0, text: 'mine' })
    await flush()
    mock.sendRemoteVersion(event(fileId, '12'))
    await waitFor(() => barText())
    expect(seen).toEqual([])
    expect(barText()).toContain('12')
    expect(document.querySelector('[data-action="reload"]')).not.toBeNull()
  })

  it('a revoked document locks saving with the status bar', async () => {
    const { mock, api, fileId } = await setup({ revision: '10' })
    await api.consumePendingOpen(FIT)
    mock.override('api.open', () => {
      throw protocolError('forbidden', 'revoked')
    })
    mock.sendRemoteVersion(event(fileId, '12'))
    await waitFor(() => document.querySelector('.uw-remote-bar--error'))
    await api.setNotes({ slideIndex: 0, text: 'mine' })
    const r = await api.save()
    expect(r.ok).toBe(false)
    expect(mock.calls.filter((c) => c.type === 'api.save')).toHaveLength(0)
  })

  it('doc.blocked locks at once on an edited deck: the bar, Save refused, the deck kept', async () => {
    const { mock, api, fileId } = await setup({ revision: '10' })
    await api.consumePendingOpen(FIT)
    const seen: string[] = []
    api.onOpened((r) => seen.push(r.path))
    await api.setNotes({ slideIndex: 0, text: 'mine' })
    await flush()
    mock.sendBlocked({ document_id: fileId, reason: 'permission_revoked' })
    expect(document.querySelector('.uw-remote-bar--error')).not.toBeNull()
    const r = await api.save()
    expect(r.ok).toBe(false)
    expect(mock.calls.filter((c) => c.type === 'api.save')).toHaveLength(0)
    expect(seen).toEqual([])
  })

  it('doc.blocked with an organisation reason: the bar only, the deck usable, Save still reaches the host', async () => {
    const { mock, api, fileId } = await setup({ revision: '10' })
    await api.consumePendingOpen(FIT)
    await api.setNotes({ slideIndex: 0, text: 'mine' })
    await flush()
    mock.sendBlocked({ document_id: fileId, reason: 'organization_suspended' })
    expect(barText()).toBe(
      webText(webLanguage(), 'uwRemoteOrgBlockedWeb', {
        reason: webText(webLanguage(), 'uwReasonSuspended'),
      }),
    )
    expect((await api.save()).ok).toBe(true)
    expect(mock.calls.filter((c) => c.type === 'api.save')).toHaveLength(1)
  })
})

describe('open_refused and zip part-count refusal (SIZE-F1)', () => {
  it('refuses a pptx exceeding the 10 000 zip-parts limit with open_refused + localized fatal copy, blocks newBlank and saves, and resets on another documentId (d2-5)', async () => {
    const zip = new JSZip()
    for (let i = 0; i < 10_001; i++) {
      zip.file(`p/${i}.xml`, '')
    }
    const manyPartsBytes = await zip.generateAsync({ type: 'uint8array' })
    const { mock, api } = await setup({ bytes: manyPartsBytes })

    expect(await api.consumePendingOpen(FIT)).toBeNull()
    const fatalEl = document.querySelector('[data-slides-web="fatal"]')
    expect(fatalEl).not.toBeNull()
    expect(fatalEl?.textContent ?? '').toContain('10001')
    expect(fatalEl?.textContent ?? '').toContain('10000')
    expect(fatalEl?.textContent ?? '').not.toMatch(/pptx rejected:|zip rejected:/i)
    expect(mock.openRefused).toEqual([
      {
        reason: 'too_complex',
        bytes: manyPartsBytes.byteLength,
        measure: {
          kind: 'zip_parts',
          value: 10_001,
          limit: 10_000,
        },
      },
    ])
    expect(mock.errors.at(-1)).toMatchObject({ fatal: true })
    expect((await api.uniworkState()).readOnly).toBe(true)
    const blankErr = await api.newBlank(FIT).catch((e: unknown) => e)
    expect(blankErr).toBeInstanceOf(Error)
    expect((blankErr as Error).message).toContain('10001')
    expect((blankErr as Error).message).not.toMatch(/pptx rejected:|zip rejected:/i)
    const saveRes = (await api.save()) as { ok: boolean; error?: string }
    expect(saveRes.ok).toBe(false)
    expect(saveRes.error ?? '').toContain('10001')
    expect(saveRes.error ?? '').not.toMatch(/pptx rejected:|zip rejected:/i)
    expect(await api.saveAs('Copy.pptx')).toMatchObject({ ok: false })
    expect(await mock.host.save({ reason: 'user' })).toMatchObject({ ok: false })
    expect(await mock.host.saveAs({ name: 'Copy.pptx' })).toMatchObject({ ok: false })
    expect(mock.calls.filter((c) => c.type === 'api.save' || c.type === 'api.saveAs')).toEqual([])

    // Opening another documentId resets the refused state and allows saving
    const other = mock.seed('valid.pptx', FIXTURE)
    await mock.host.open(mock.openPayload(other.fileId))
    expect((await api.uniworkState()).readOnly).toBe(false)
    await api.setNotes({ slideIndex: 0, text: 'recovered' })
    await flush()
    expect((await api.save()).ok).toBe(true)
    expect(mock.calls.filter((c) => c.type === 'api.save')).toHaveLength(1)
  })

  it('does not emit open_refused for a corrupt zip entry ("cannot be inflated") and keeps declared uncompressed size gate as too_large_to_open (d2-4, d2-5)', async () => {
    const corruptZip = await JSZip.loadAsync(FIXTURE)
    corruptZip.file('ppt/presentation.xml', 'x'.repeat(2_000), { compression: 'DEFLATE' })
    const rawZip = await corruptZip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
    const nameLen = rawZip[26]! | (rawZip[27]! << 8)
    const extraLen = rawZip[28]! | (rawZip[29]! << 8)
    const dataOffset = 30 + nameLen + extraLen
    for (let i = 0; i < 16 && dataOffset + i < rawZip.length; i++) {
      rawZip[dataOffset + i] = 0xff
    }
    const corrupt = await setup({ bytes: rawZip })
    expect(await corrupt.api.consumePendingOpen(FIT)).toBeNull()
    expect(corrupt.mock.openRefused).toEqual([])

    const hugeHeaderZip = new Uint8Array(FIXTURE)
    const view = new DataView(
      hugeHeaderZip.buffer,
      hugeHeaderZip.byteOffset,
      hugeHeaderZip.byteLength,
    )
    for (let p = 0; p + 46 <= hugeHeaderZip.length; p++) {
      if (view.getUint32(p, true) === 0x02014b50) {
        view.setUint32(p + 24, 600 * 1024 * 1024, true)
        break
      }
    }
    const oversize = await setup({ bytes: hugeHeaderZip })
    expect(await oversize.api.consumePendingOpen(FIT)).toBeNull()
    expect(oversize.mock.openRefused).toEqual([
      {
        reason: 'too_large_to_open',
        bytes: hugeHeaderZip.byteLength,
      },
    ])
    const saveRes = (await oversize.api.save()) as { ok: boolean; error?: string }
    expect(saveRes.ok).toBe(false)
    expect(saveRes.error ?? '').not.toMatch(/pptx rejected:|zip rejected:/i)
  })
})

describe('save size gate (SIZE-F1, UNI-1861)', () => {
  it('blocks save and saveAs above limits.max_bytes without api.save / api.saveAs and returns handled { ok: false }', async () => {
    // a serialized deck is a real pptx (~KB) — a 1-byte cap blocks any save
    const { mock, api } = await setup({ limits: { max_bytes: 1, warn_ratio: 0.5 } })
    await api.consumePendingOpen(FIT)
    await api.setNotes({ slideIndex: 0, text: 'mine' })
    await flush()

    expect(await api.save()).toEqual({ ok: false })
    expect(mock.calls.filter((c) => c.type === 'api.save')).toHaveLength(0)
    expect(mock.saveBlocked).toHaveLength(1)

    // saveAs resolves cleanly as handled cancellation ({ ok: false }) so renderer shows no toast
    expect(await api.saveAs('Copy')).toEqual({ ok: false })
    expect(mock.calls.filter((c) => c.type === 'api.saveAs')).toHaveLength(0)
    expect(mock.saveBlocked).toHaveLength(2)

    // Host-initiated save and saveAs still receive the protocol too_large error
    const off = api.onMenuCommand((c) => {
      if (c === 'save-as') void api.saveAs('Copy')
    })
    expect(await mock.host.save({ reason: 'user' })).toMatchObject({
      ok: false,
      error: { code: 'too_large' },
    })
    expect(await mock.host.saveAs({ name: 'Copy.pptx' })).toMatchObject({
      ok: false,
      error: { code: 'too_large' },
    })
    off()
  })
})

describe('FRAME-RO-01: capability flags and readOnly profile (UNI-1876)', () => {
  it('SLIDES_WEB_CAPABILITIES defaults print/exportPdf/exportHtml to false', () => {
    expect(SLIDES_WEB_CAPABILITIES.print).toBe(false)
    expect(SLIDES_WEB_CAPABILITIES.exportPdf).toBe(false)
    expect(SLIDES_WEB_CAPABILITIES.exportHtml).toBe(false)
  })

  it('save: false with saveAs: true refuses in-place save and allows Save As and savePicture/exportImages', async () => {
    const { api, mock, downloads } = await setup({
      capabilities: {
        ...SLIDES_WEB_CAPABILITIES,
        save: false,
        saveAs: true,
        print: true,
        exportPdf: true,
      },
    })
    await api.consumePendingOpen(FIT)
    expect(await api.uniworkState()).toEqual({ bound: false, readOnly: true })
    expect(await api.save()).toEqual({
      ok: false,
      error: 'This presentation is read-only.',
    })
    expect(await mock.host.save({ reason: 'user' })).toMatchObject({
      ok: false,
      error: { code: 'unsupported' },
    })
    expect(mock.calls.filter((c) => c.type === 'api.save')).toHaveLength(0)

    const savedAs = await api.saveAs('Copy.pptx')
    expect(savedAs.ok).toBe(true)
    expect(mock.calls.filter((c) => c.type === 'api.saveAs')).toHaveLength(1)

    const pic = await api.savePicture({
      defaultName: 'slide-1',
      pngBase64: btoa('png'),
    })
    expect(pic).toEqual({ ok: true, path: 'slide-1.png' })
    expect(downloads.map((d) => d.name)).toContain('slide-1.png')
  })

  it('save: true with saveAs: false allows in-place save and refuses Save As, savePicture, and exportImages (D2)', async () => {
    const { api, mock, downloads } = await setup({
      capabilities: {
        ...SLIDES_WEB_CAPABILITIES,
        save: true,
        saveAs: false,
        print: true,
        exportPdf: true,
      },
    })
    await api.consumePendingOpen(FIT)
    expect(await api.uniworkState()).toEqual({ bound: false, readOnly: false })

    await api.setNotes({ slideIndex: 0, text: 'edited' })
    await flush()
    expect((await api.save()).ok).toBe(true)
    expect(mock.calls.filter((c) => c.type === 'api.save')).toHaveLength(1)

    expect(await api.saveAs('Copy.pptx')).toEqual({
      ok: false,
      error: 'This presentation is read-only.',
    })
    expect(await mock.host.saveAs({ name: 'Copy.pptx' })).toMatchObject({
      ok: false,
      error: { code: 'unsupported' },
    })
    expect(await api.pickExportDir()).toBeNull()
    expect(await api.savePicture({ defaultName: 'slide-1', pngBase64: btoa('png') })).toEqual({
      ok: false,
      error: 'This presentation is read-only.',
    })
    expect(
      await api.exportImages({
        dir: 'web-download',
        baseName: 'deck',
        pngsBase64: [btoa('png')],
      }),
    ).toEqual({
      ok: false,
      error: 'This presentation is read-only.',
    })
    expect(downloads).toHaveLength(0)
    expect(mock.calls.filter((c) => c.type === 'api.saveAs')).toHaveLength(0)
  })

  it('print and exportPdf capabilities gate host print and slidesApi printSlides / exportPdf independently', async () => {
    const printFn = vi.fn(async () => ({ ok: true as const }))
    const noPrint = await setup({
      print: printFn,
      capabilities: {
        ...SLIDES_WEB_CAPABILITIES,
        save: true,
        saveAs: true,
        print: false,
        exportPdf: true,
      },
    })
    await noPrint.api.consumePendingOpen(FIT)
    expect(
      await noPrint.api.printSlides({
        pngsBase64: [btoa('p')],
        widthPx: 960,
        heightPx: 540,
      }),
    ).toEqual({ ok: false, error: 'This presentation is read-only.' })
    expect(await noPrint.mock.host.print({ mode: 'dialog' })).toEqual({ printed: false })
    expect(printFn).not.toHaveBeenCalled()

    const noPdf = await setup({
      print: printFn,
      capabilities: {
        ...SLIDES_WEB_CAPABILITIES,
        save: true,
        saveAs: true,
        print: true,
        exportPdf: false,
      },
    })
    await noPdf.api.consumePendingOpen(FIT)
    expect(await noPdf.api.pickExportPdfPath('deck')).toBeNull()
    expect(
      await noPdf.api.exportPdf({
        filePath: 'deck.pptx',
        pages: [{ png: btoa('p') }],
        widthPx: 960,
        heightPx: 540,
      }),
    ).toEqual({ ok: false, error: 'This presentation is read-only.' })
    expect(await noPdf.mock.host.print({ mode: 'pdf' })).toEqual({ printed: false })
    expect(noPdf.downloads).toHaveLength(0)
    const offPrint = noPdf.api.onMenuCommand((cmd) => {
      if (cmd === 'print')
        void noPdf.api.printSlides({
          pngsBase64: [btoa('p')],
          widthPx: 960,
          heightPx: 540,
        })
    })
    expect(await noPdf.mock.host.print({ mode: 'dialog' })).toEqual({ printed: true })
    offPrint()
    expect(printFn).toHaveBeenCalledTimes(1)
  })

  it('readOnly profile forces readOnly state, clamps save/saveAs/exportHtml off, refuses writes, and keeps granted print and exportPdf (D3)', async () => {
    const mock = createMockPort()
    const file = mock.seed('deck.pptx', FIXTURE)
    const caps: Record<string, unknown> = {
      ...SLIDES_WEB_CAPABILITIES,
      save: true,
      saveAs: true,
      print: true,
      exportPdf: true,
      exportHtml: true,
    }
    const downloads: Setup['downloads'] = []
    const printFn = vi.fn(async () => ({ ok: true as const }))
    const web = createWebSlidesApi(
      { client: mock.port, capabilities: caps },
      {
        download: (name, blob) => downloads.push({ name, blob }),
        print: printFn,
        editorStartMs: 1000,
      },
    )
    mock.init({
      profile: 'readOnly',
      documentId: file.fileId,
      capabilities: {
        save: true,
        saveAs: true,
        print: true,
        exportPdf: true,
        exportHtml: true,
      },
    })
    await web.slidesApi.consumePendingOpen(FIT)

    expect(await web.slidesApi.uniworkState()).toEqual({ bound: false, readOnly: true })
    expect(caps).toMatchObject({
      save: false,
      saveAs: false,
      exportHtml: false,
      print: true,
      exportPdf: true,
    })

    expect(await web.slidesApi.save()).toEqual({
      ok: false,
      error: 'This presentation is read-only.',
    })
    expect(await web.slidesApi.saveAs('Copy.pptx')).toEqual({
      ok: false,
      error: 'This presentation is read-only.',
    })
    expect(await mock.host.save({ reason: 'user' })).toMatchObject({
      ok: false,
      error: { code: 'unsupported' },
    })
    expect(await mock.host.saveAs({ name: 'Copy.pptx' })).toMatchObject({
      ok: false,
      error: { code: 'unsupported' },
    })
    expect(await web.slidesApi.addComment({ slideIndex: 0, text: 'nope' })).toBeNull()
    expect(await web.slidesApi.savePicture({ defaultName: 's1', pngBase64: btoa('p') })).toEqual({
      ok: false,
      error: 'This presentation is read-only.',
    })
    expect(mock.calls.filter((c) => c.type === 'api.save' || c.type === 'api.saveAs')).toHaveLength(
      0,
    )

    // D3: granted print stays available in readOnly profile
    expect(
      await web.slidesApi.printSlides({
        pngsBase64: [btoa('p')],
        widthPx: 960,
        heightPx: 540,
      }),
    ).toEqual({ ok: true })
    expect(printFn).toHaveBeenCalledTimes(1)
  })
})

describe('partial SlideUpdate channels and web data-URL media invariant (7d1ffc4cc)', () => {
  it('returns partial slide updates, keeps data URLs and attaches a read-only audience for live edits', async () => {
    const png = encodePng(new Uint8Array(4 * 4), 2, 2)
    const popup = { closed: false, close: vi.fn(), focus: vi.fn() }
    const { api, web } = await setup({
      openWindow: () => popup as unknown as Window,
      pickFiles: async () => [
        new File([png as Uint8Array<ArrayBuffer>], 'pic.png', { type: 'image/png' }),
      ],
    })
    const opened = (await api.consumePendingOpen(FIT))!
    expect(opened.slides).toHaveLength(5)

    // Insert an image and verify web render trees use data: URLs (never genoffice-slide-media:)
    const inserted = await api.insertImage(0, FIT)
    expect(inserted && 'slide' in inserted).toBe(true)
    const picJson = JSON.stringify(inserted)
    expect(picJson).toContain('data:image/png;base64,')
    expect(picJson).not.toContain('genoffice-slide-media:')

    // Exercise all 15 SlideUpdate channels on the web bridge
    const added = (await api.addSlide({ sourceIndex: 0, fitWidthPx: FIT }))!
    expect(added.order).toHaveLength(6)
    expect(added.slides).toHaveLength(1)
    expect(JSON.stringify(added)).not.toContain('genoffice-slide-media:')

    const blank = (await api.addBlankSlide({ sourceIndex: 0, fitWidthPx: FIT }))!
    expect(blank.order).toHaveLength(7)
    expect(blank.slides).toHaveLength(1)

    const layouts = (await api.getLayouts())!
    const withLayout = (await api.addSlideWithLayout({
      sourceIndex: 0,
      layoutPath: layouts.layouts[0]!.path,
      fitWidthPx: FIT,
    }))!
    expect(withLayout.order).toHaveLength(8)
    expect(withLayout.slides).toHaveLength(1)

    const deletedOne = (await api.deleteSlide(7))!
    expect(deletedOne.order).toHaveLength(7)

    const deletedMulti = (await api.deleteSlides({ slideIndexes: [5, 6] }))!
    expect(deletedMulti.order).toHaveLength(5)

    const duped = (await api.duplicateSlides({ slideIndexes: [0], fitWidthPx: FIT }))!
    expect(duped.order).toHaveLength(6)
    expect(duped.slides).toHaveLength(1)

    const hidden = (await api.setSlidesHidden({ slideIndexes: [1], hidden: true }))!
    expect(hidden.order).toHaveLength(6)
    expect(hidden.slides).toHaveLength(1)

    const movedOne = (await api.moveSlide({ fromIndex: 0, toIndex: 2 }))!
    expect(movedOne.order).toHaveLength(6)
    expect(Array.isArray(movedOne.sections)).toBe(true)

    const movedMulti = (await api.moveSlides({ slideIndexes: [1, 2], insertAt: 0 }))!
    expect(movedMulti.order).toHaveLength(6)
    expect(Array.isArray(movedMulti.sections)).toBe(true)

    await api.addSection({ atSlideIndex: 0, name: 'A' })
    const secs = (await api.addSection({ atSlideIndex: 3, name: 'B' }))!
    const secB = secs.find((s) => s.name === 'B')!
    const movedSec = (await api.moveSection({ id: secB.id, dir: 'up' }))!
    expect(movedSec.order).toHaveLength(6)
    expect(Array.isArray(movedSec.sections)).toBe(true)

    const removedSec = (await api.removeSectionSlides({ id: secB.id }))!
    expect(removedSec.order.length).toBeLessThan(6)
    expect(Array.isArray(removedSec.sections)).toBe(true)

    const bg = (await api.editBackground({
      slideIndex: 0,
      kind: 'solid',
      color: 'FFF2CC',
      fitWidthPx: FIT,
    }))!
    expect(bg.order).toHaveLength(removedSec.order.length)
    expect(bg.slides).toHaveLength(1)

    await api.addElement({
      slideIndex: 0,
      kind: 'textbox',
      xPx: 20,
      yPx: 20,
      wPx: 200,
      hPx: 60,
      fitWidthPx: FIT,
      text: 'web-find-token',
    })
    const fr = (await api.findReplace({ find: 'web-find-token', replace: 'web-replaced' }))!
    expect(fr.count).toBe(1)
    expect(fr.update?.order).toHaveLength(removedSec.order.length)
    expect(fr.update?.slides).toHaveLength(1)

    await api.copySlides({ slideIndexes: [0], pngs: [btoa('png')] })
    const pasted = (await api.pasteSlide({ afterIndex: 0, fitWidthPx: FIT, mode: 'theme' }))!
    expect(pasted.order).toHaveLength(removedSec.order.length + 1)
    expect(pasted.slides).toHaveLength(1)

    const repasted = (await api.repasteSlide({ fitWidthPx: FIT, mode: 'picture' }))!
    expect(repasted.order).toHaveLength(removedSec.order.length)
    expect(repasted.slides).toHaveLength(1)

    // Record narration channels also return SlideUpdate on the web bridge
    const wavBase64 = 'UklGRiwAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQgAAAAAAAAAAAAAAA=='
    const recSaved = (await api.saveRecording({
      slides: [{ slideIndex: 0, wavBase64, durationMs: 800, advanceMs: 1000 }],
    }))!
    expect(recSaved.order).toHaveLength(removedSec.order.length)
    expect(recSaved.slides).toHaveLength(1)
    const recCleared = (await api.clearNarration([0]))!
    expect(recCleared.order).toHaveLength(removedSec.order.length)
    expect(recCleared.slides).toHaveLength(1)

    // Full render tree check: no genoffice-slide-media URL anywhere
    const allSlides = (await api.getRenderSlides())!
    expect(JSON.stringify(allSlides)).not.toContain('genoffice-slide-media:')
    expect(JSON.stringify(allSlides)).toContain('data:image/png;base64,')

    await flush()
    await api.presenterStart()
    expect(await api.presenterOpenAudience!()).toEqual({ audience: true })
    try {
      expect(editorAttachedIds(sessions.get(1)!)).toEqual([1])
      const forwarded = vi.spyOn(web.presenter, 'deckChanged')
      const changed = await api.setSlidesHidden({ slideIndexes: [0], hidden: false })
      await flush()
      expect(forwarded.mock.calls.at(-1)?.[0]).toMatchObject({
        order: changed!.order,
        slides: changed!.slides,
      })
      expect(changed!.slides).toHaveLength(1)
    } finally {
      await api.presenterEnd()
    }
    expect(popup.close).toHaveBeenCalledOnce()
    expect(sessions.size).toBe(1)

    // View-only frame still blocks all 15 mutating channels while serving READ_ONLY_CHANNELS
    const ro = await setup({ capabilities: { ...SLIDES_WEB_CAPABILITIES } })
    await ro.api.consumePendingOpen(FIT)
    expect(await ro.api.getRenderSlides()).toHaveLength(5)
    expect(await ro.api.addSlide({ sourceIndex: 0, fitWidthPx: FIT })).toBeNull()
    expect(await ro.api.deleteSlide(0)).toBeNull()
    expect(await ro.api.findReplace({ find: 'a', replace: 'b' })).toBeNull()
  })
})
