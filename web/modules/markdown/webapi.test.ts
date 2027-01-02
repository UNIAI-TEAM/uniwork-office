// @vitest-environment jsdom
// GO-B4 M-1/M-2 (UNI-1014): window.markdownApi over a mocked frame port.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { webLanguage } from '../../docs/bridge/browser'
import { webText } from '../shared/i18n/strings-web'
import { installModuleBridge } from '../../docs/bridge/module-bridge'
import { createMockPort, type MockPort } from '../../docs/bridge/testing/mock-port'
import type { Capabilities } from '../../docs/protocol/types'
import {
  DRAFTS_DB,
  DRAFTS_STORE,
  createDraftRecovery,
  createIdbDraftStore,
  decryptDraft,
  type DraftChoice,
  type DraftInfo,
  type DraftRecord,
  type DraftRecovery,
  type DraftStore,
} from '../../docs/bridge/draft-recovery'
import { createFakeIdb } from '../../docs/bridge/testing/fake-idb'
import { TEXT_MODULE_WEB_CAPABILITIES, textModuleGrants } from '../shared/capabilities'
import type { TextWebApiOptions } from '../shared/text-webapi'
import { MARKDOWN_WEB_CAPABILITIES, createMarkdownWebApi } from './webapi'
import type { MarkdownApi } from '../../../apps/markdown/src/shared/ipc'

type Api = ReturnType<typeof createMarkdownWebApi> & { capabilities: Record<string, unknown> }

const enc = (s: string) => new TextEncoder().encode(s)
// BOM + CRLF + raw HTML: the bridge must hand back exactly these bytes
const FIXTURE = new Uint8Array([
  0xef,
  0xbb,
  0xbf,
  ...enc('# Notes\r\n\r\n<!-- keep -->\r\n\r\nText ä\r\n'),
])

const FULL: Capabilities = { save: true, saveAs: true, print: true, exportPdf: true, images: true }

function setup(
  opts: {
    caps?: Capabilities
    profile?: 'readOnly'
    bytes?: Uint8Array
    name?: string
    drafts?: TextWebApiOptions['drafts']
    downloadMaxBytes?: number
    revision?: string
    reloadStore?: TextWebApiOptions['reloadStore']
  } = {},
) {
  const mock = createMockPort()
  const file = mock.seed(opts.name ?? 'Notes.md', opts.bytes ?? FIXTURE)
  const print = vi.fn(async (_html: string) => ({ ok: true }))
  const reload = vi.fn()
  const target: Record<string, unknown> = {}
  installModuleBridge({
    module: 'markdown',
    frameCapabilities: FULL,
    capabilities: {
      defaults: { ...TEXT_MODULE_WEB_CAPABILITIES, ...MARKDOWN_WEB_CAPABILITIES },
      grants: textModuleGrants,
    },
    globals: {
      markdownApi: (ctx) =>
        createMarkdownWebApi(ctx, {
          print,
          reload,
          drafts: opts.drafts,
          ...(opts.reloadStore ? { reloadStore: opts.reloadStore } : {}),
        }),
    },
    client: mock.port,
    target,
  })
  const api = target.markdownApi as Api
  mock.init({
    documentId: file.fileId,
    capabilities: opts.caps ?? FULL,
    ...(opts.profile ? { profile: opts.profile } : {}),
    ...(opts.revision !== undefined
      ? { open: { ...mock.openPayload(file.fileId), file: { ...file, revision: opts.revision } } }
      : {}),
    ...(opts.downloadMaxBytes !== undefined ? { downloadMaxBytes: opts.downloadMaxBytes } : {}),
  })
  return { mock, file, api, print, reload }
}

async function open(api: Api): Promise<{ path: string; text: string }> {
  const path = (await api.consumePending())!
  return { path, text: await api.readFile(path) }
}

function lastSave(mock: MockPort) {
  return mock.calls.filter((c) => c.type === 'api.save').at(-1)?.payload as
    { fileId: string; data: ArrayBuffer; etag?: string; auto?: boolean } | undefined
}

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('markdownApi: open and save', () => {
  it('opens the document as text with the BOM and CRLF intact', async () => {
    const { api, mock, file } = setup()
    const { path, text } = await open(api)
    expect(path).toBe(`uniwork://files/${file.fileId}/Notes.md`)
    expect(text.startsWith('﻿# Notes\r\n')).toBe(true)
    expect(text).toContain('<!-- keep -->')
    expect(mock.titles).toContain('Notes.md')
  })

  it('open -> save without edits writes the exact input bytes, with If-Match, never auto', async () => {
    const { api, mock, file } = setup()
    const { text } = await open(api)
    const res = await api.save({ text, imageSources: [], mode: 'save' })
    expect(res).toEqual({ ok: true, path: `uniwork://files/${file.fileId}/Notes.md` })
    const sent = lastSave(mock)!
    expect(new Uint8Array(sent.data)).toEqual(FIXTURE)
    expect(sent.etag).toBe(file.etag)
    expect(sent.auto).toBeUndefined()
    expect(mock.bytesOf(file.fileId)).toEqual(FIXTURE)
    expect(mock.saved.at(-1)).toMatchObject({ initiatedByFrame: true })
  })

  it('the next save uses the new etag; dirty is mirrored to the host', async () => {
    const { api, mock } = setup()
    const { text } = await open(api)
    api.setDirty(true)
    await api.save({ text: `${text}more\r\n`, imageSources: [], mode: 'save' })
    api.setDirty(false)
    await api.save({ text, imageSources: [], mode: 'save' })
    expect(mock.calls.filter((c) => c.type === 'api.save').length).toBe(2)
    expect(mock.dirty).toEqual([true, false])
    expect(await mock.host['doc.closeCheck']({})).toEqual({ dirty: false, autoSave: false })
  })

  it('Save As goes through api.saveAs with a .md name and the source file', async () => {
    const { api, mock, file } = setup()
    const { text } = await open(api)
    const res = await api.save({ text, imageSources: [], mode: 'saveAs' })
    expect(res.ok && 'path' in res && res.path).toMatch(/Notes\.md$/)
    const call = mock.calls.find((c) => c.type === 'api.saveAs')!
    expect(call.payload).toMatchObject({ name: 'Notes.md', sourceFileId: file.fileId })
  })

  it('a failed save reads in the UI language, never the raw browser error', async () => {
    const { api, mock } = setup()
    const { text } = await open(api)
    mock.override('api.save', () => ({
      ok: false,
      error: { code: 'network', message: 'Failed to fetch' },
    }))
    const net = await api.save({ text, imageSources: [], mode: 'save' })
    expect(net).toEqual({
      ok: false,
      error: 'UniWork could not be reached. Check your connection and try again.',
    })
    mock.override('api.save', () => ({
      ok: false,
      error: { code: 'timeout', message: 'save timed out' },
    }))
    const slow = await api.save({ text, imageSources: [], mode: 'save' })
    expect(slow).toEqual({
      ok: false,
      error: 'Saving took too long. Check your connection and try again.',
    })
    // any other failure shows the shared sentence of its code, not the host's English message
    mock.override('api.save', () => ({
      ok: false,
      error: { code: 'internal', message: 'Internal Server Error', status: 500 },
    }))
    const server = await api.save({ text, imageSources: [], mode: 'save' })
    expect(server).toEqual({
      ok: false,
      error: 'UniWork had a problem saving. Try again in a moment.',
    })
    // a 403 is the revoke lock now, so it comes last: the shared sentence of its code, not the host's English message
    mock.override('api.save', () => ({
      ok: false,
      error: { code: 'forbidden', message: 'You can only view this document.' },
    }))
    const denied = await api.save({ text, imageSources: [], mode: 'save' })
    expect(denied).toEqual({
      ok: false,
      error: 'You do not have permission to save this document.',
    })
  })

  it('the next edit after a failed save tells the host the document is dirty again', async () => {
    const { api, mock } = setup()
    const { text } = await open(api)
    api.setDirty(true)
    mock.override('api.save', () => ({
      ok: false,
      error: { code: 'network', message: 'Failed to fetch' },
    }))
    expect((await api.save({ text, imageSources: [], mode: 'save' })).ok).toBe(false)
    // the host's header sits in its "could not be confirmed" state; the client dedupes an
    // unchanged dirty flag, so this edit must be sent explicitly or the header never moves on
    const before = mock.dirtySent
    api.setDirty(true)
    expect(mock.dirtySent).toBe(before + 1)
    // only that first edit: further edits stay deduplicated
    api.setDirty(true)
    expect(mock.dirtySent).toBe(before + 1)
  })

  it('a cancelled host dialog is a quiet cancel', async () => {
    const { api, mock } = setup()
    const { text } = await open(api)
    mock.override('api.saveAs', () => ({ ok: false, error: { code: 'cancelled', message: 'x' } }))
    expect(await api.save({ text, imageSources: [], mode: 'saveAs' })).toEqual({
      ok: true,
      canceled: true,
    })
  })

  it('a host-declined in-place save (api.save "cancelled") is a quiet cancel too', async () => {
    const { api, mock } = setup()
    const { text } = await open(api)
    // SAVE-01 (UNI-1909): the host declines the frame's own save to open its name
    // dialog — the same quiet cancel as a dismissed Save As, never an error
    mock.override('api.save', () => ({
      ok: false,
      error: { code: 'cancelled', message: 'cancelled', retryable: false },
    }))
    expect(await api.save({ text, imageSources: [], mode: 'save' })).toEqual({
      ok: true,
      canceled: true,
    })
    expect(mock.errors).toHaveLength(0)
  })
})

// UNI-1905 (UN-02): a stored *.txt opens through the markdown module; the bridge must hand the
// renderer the real file name so it lands in the plain source mode (CodeMirror, bytes untouched),
// and a save / conflict-save / Save As must keep the *.txt name so the server keeps text/plain.
describe('markdownApi: a .txt opens in plain mode and stays .txt', () => {
  // markup the block editor would reinterpret, in CRLF: nothing may normalize on open -> save.
  // Built like FIXTURE (a literal array): TextEncoder produces foreign-realm Uint8Arrays that
  // jsdom toEqual refuses to compare.
  const TXT_BYTES = new Uint8Array([...enc('---\r\n*x*\r\n1. first\r\n')])

  it('the opened path carries the real name .txt, so the renderer picks the plain mode', async () => {
    const txt = setup({ name: 'notes.txt', bytes: TXT_BYTES })
    const txtOpen = await open(txt.api)
    expect(txtOpen.path).toBe(`uniwork://files/${txt.file.fileId}/notes.txt`)
    // textModeForPath stays in the app (web tests import it type-side only); the renderer's
    // mapping of this uniwork://files path to 'plain' is pinned in text-mode.test.ts
    const md = setup({ name: 'notes.md', bytes: TXT_BYTES })
    const mdOpen = await open(md.api)
    expect(mdOpen.path).toBe(`uniwork://files/${md.file.fileId}/notes.md`)
  })

  it('save without edits writes the exact input bytes and never renames or retypes the file', async () => {
    const { api, mock, file } = setup({ name: 'notes.txt', bytes: TXT_BYTES })
    const { text } = await open(api)
    const res = await api.save({ text, imageSources: [], mode: 'save' })
    expect(res).toEqual({ ok: true, path: `uniwork://files/${file.fileId}/notes.txt` })
    const sent = lastSave(mock)!
    // api.save carries fileId + bytes (+ If-Match), never a name: the server keeps notes.txt,
    // so DetectContentType keeps text/plain
    expect(sent).not.toHaveProperty('name')
    expect(new Uint8Array(sent.data)).toEqual(TXT_BYTES)
    expect(mock.bytesOf(file.fileId)).toEqual(TXT_BYTES)
    expect(mock.saved.at(-1)).toMatchObject({ file: { name: 'notes.txt' } })
  })

  it('a conflict Overwrite still lands on notes.txt with the exact bytes', async () => {
    const { api, mock, file } = setup({ name: 'notes.txt', bytes: TXT_BYTES })
    const { text } = await open(api)
    mock.bumpRemote(file.fileId)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const edited = `${text}mine\r\n`
    const editedBytes = new Uint8Array([...enc(edited)])
    const pending = api.save({ text: edited, imageSources: [], mode: 'save' })
    await vi.waitFor(() =>
      expect(document.querySelector('[data-office-web="conflict"]')).not.toBeNull(),
    )
    for (const choice of ['overwrite', 'go']) {
      await vi.waitFor(() =>
        expect(document.querySelector(`[data-choice="${choice}"]`)).not.toBeNull(),
      )
      // the dialog renders plain buttons (see 'save conflicts' below): an HTMLButtonElement is certain
      const button = document.querySelector(`[data-choice="${choice}"]`) as HTMLButtonElement
      button.click()
    }
    expect(await pending).toEqual({ ok: true, path: `uniwork://files/${file.fileId}/notes.txt` })
    expect(new Uint8Array(lastSave(mock)!.data)).toEqual(editedBytes)
    expect(mock.saved.at(-1)).toMatchObject({ file: { name: 'notes.txt' } })
  })

  it("Save As defaults to the opened file's extension: notes.txt stays .txt, never .txt.md", async () => {
    const { api, mock } = setup({ name: 'notes.txt', bytes: TXT_BYTES })
    const { text } = await open(api)
    const res = await api.save({ text, imageSources: [], mode: 'saveAs' })
    expect(res.ok && 'path' in res && res.path).toMatch(/notes\.txt$/)
    const call = mock.calls.find((c) => c.type === 'api.saveAs')!
    expect(call.payload).toMatchObject({ name: 'notes.txt' })
  })

  it('a host saveAs that names *.txt keeps it; a bare name gets the .txt default', async () => {
    const { api, mock } = setup({ name: 'notes.txt', bytes: TXT_BYTES })
    const { text } = await open(api)
    api.onSaveRequest((mode) => void api.save({ text, imageSources: [], mode }))
    const named = await mock.host.saveAs({ name: 'ban-sao.txt' })
    expect(named).toMatchObject({ ok: true, file: { name: 'ban-sao.txt' } })
    const bare = await mock.host.saveAs({ name: 'Copy' })
    expect(bare).toMatchObject({ ok: true, file: { name: 'Copy.txt' } })
  })
})

// UNI-1905 fix1 (2a120de89 regression): the save-as else-branch must append the document's
// extension, never cut the last dotted segment the user typed — 'Báo cáo 2026.10.18' is the
// whole name, not 'Báo cáo 2026.10' plus a stripped '.18'.
describe('markdownApi: a dotted save-as name is kept whole', () => {
  it('on a .md document user-typed dotted names save as <name>.md in full', async () => {
    const { api, mock } = setup()
    const { text } = await open(api)
    api.onSaveRequest((mode) => void api.save({ text, imageSources: [], mode }))
    expect(await mock.host.saveAs({ name: 'Báo cáo 2026.10.18' })).toMatchObject({
      ok: true,
      file: { name: 'Báo cáo 2026.10.18.md' },
    })
    expect(await mock.host.saveAs({ name: 'v1.2 notes' })).toMatchObject({
      ok: true,
      file: { name: 'v1.2 notes.md' },
    })
  })

  it('on a .txt document a dotted name gets .txt whole; *.md / *.txt names pass through', async () => {
    const { api, mock } = setup({ name: 'notes.txt' })
    const { text } = await open(api)
    api.onSaveRequest((mode) => void api.save({ text, imageSources: [], mode }))
    expect(await mock.host.saveAs({ name: 'Báo cáo 2026.10.18' })).toMatchObject({
      ok: true,
      file: { name: 'Báo cáo 2026.10.18.txt' },
    })
    expect(await mock.host.saveAs({ name: 'x.md' })).toMatchObject({
      ok: true,
      file: { name: 'x.md' },
    })
    expect(await mock.host.saveAs({ name: 'notes.txt' })).toMatchObject({
      ok: true,
      file: { name: 'notes.txt' },
    })
  })
})

describe('markdownApi: save conflicts', () => {
  async function conflicted() {
    const s = setup()
    const { text } = await open(s.api)
    s.mock.bumpRemote(s.file.fileId)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const pending = s.api.save({ text: `${text}mine\r\n`, imageSources: [], mode: 'save' })
    await vi.waitFor(() =>
      expect(document.querySelector('[data-office-web="conflict"]')).not.toBeNull(),
    )
    return { ...s, text, pending, click }
  }

  /** clicks a choice once it is on screen (a confirmation step renders after an await) */
  async function click(choice: string): Promise<void> {
    await vi.waitFor(() =>
      expect(document.querySelector(`[data-choice="${choice}"]`)).not.toBeNull(),
    )
    ;(document.querySelector(`[data-choice="${choice}"]`) as HTMLButtonElement).click()
  }

  it('shows Reload latest / Overwrite / Cancel in the UI language, Overwrite destructive, Reload latest primary, Cancel focused', async () => {
    const { pending, mock } = await conflicted()
    const labels = [...document.querySelectorAll('[data-choice]')].map((b) => b.textContent)
    expect(labels).toEqual(['Reload latest', 'Overwrite…', 'Cancel'])
    expect(document.querySelector('.ow-dlg-btn.danger')?.getAttribute('data-choice')).toBe(
      'overwrite',
    )
    expect(document.querySelector('.ow-dlg-btn.primary')?.getAttribute('data-choice')).toBe(
      'reload',
    )
    expect((document.activeElement as HTMLElement).dataset.choice).toBe('cancel')
    expect(document.querySelector('.ow-dlg-close')).not.toBeNull()
    expect(mock.errors.at(-1)).toMatchObject({ fatal: false })
    await click('cancel')
    expect((await pending).ok).toBe(false)
  })

  it('Overwrite… asks to confirm, then re-reads the head etag and saves again', async () => {
    const { pending, mock, file } = await conflicted()
    await click('overwrite')
    await click('go')
    expect(await pending).toMatchObject({ ok: true })
    expect(new TextDecoder().decode(mock.bytesOf(file.fileId)!)).toContain('mine')
  })

  it('Reload latest drops the edits and reloads the frame (the host re-runs the handshake)', async () => {
    const { pending, reload, mock } = await conflicted()
    await click('reload')
    await click('discard')
    expect((await pending).ok).toBe(false)
    expect(reload).toHaveBeenCalledOnce()
    expect(mock.dirty.at(-1)).toBe(false)
  })

  async function hostConflict(caps?: Capabilities, downloadMaxBytes?: number) {
    const s = setup({
      ...(caps ? { caps } : {}),
      ...(downloadMaxBytes !== undefined ? { downloadMaxBytes } : {}),
    })
    const { text } = await open(s.api)
    s.api.onSaveRequest(() => void s.api.save({ text: `${text}x`, imageSources: [], mode: 'save' }))
    s.api.setDirty(true)
    s.mock.bumpRemote(s.file.fileId)
    const res = s.mock.host.save({ reason: 'user' })
    await vi.waitFor(() =>
      expect(document.querySelector('[data-office-web="conflict"]')).not.toBeNull(),
    )
    return { ...s, res }
  }

  it('a host `save` opens the one conflict dialog in the frame and reports modal', async () => {
    const { mock, res } = await hostConflict()
    expect(document.querySelectorAll('[role="alertdialog"]')).toHaveLength(1)
    expect(mock.modals).toEqual([true])
    await click('cancel')
    expect(await res).toMatchObject({ ok: false, error: { code: 'cancelled' } })
    expect(mock.modals).toEqual([true, false])
    expect(mock.errors).toHaveLength(0)
  })

  it('a host `save` -> Overwrite… confirmed answers ok with the new version', async () => {
    const { res } = await hostConflict()
    await click('overwrite')
    await click('go')
    expect(await res).toMatchObject({ ok: true, versionId: 'v3' })
  })

  it('a host `save` -> Reload answers ok without a versionId, then the frame reloads', async () => {
    const { res, reload } = await hostConflict()
    await click('reload')
    await click('discard')
    const answer = await res
    expect(answer).toMatchObject({ ok: true })
    expect(answer).not.toHaveProperty('versionId')
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
  })

  it('a host `save` -> Reload answers with the head that was loaded, not the stale file meta', async () => {
    const { res, mock, file } = await hostConflict()
    const head = (mock.openPayload(file.fileId) as { file: { etag?: string } }).file
    expect(head.etag).not.toBe(file.etag)
    await click('reload')
    await click('discard')
    const answer = await res
    expect(answer).toMatchObject({ ok: true, file: { fileId: file.fileId, etag: head.etag } })
  })

  it('the download choice shows only with the download capability', async () => {
    const plain = await hostConflict()
    await click('reload')
    await click('back')
    expect(document.querySelector('[data-choice="download"]')).toBeNull()
    await click('cancel')
    await plain.res
    document.body.replaceChildren()
    const granted = await hostConflict({ ...FULL, download: true })
    await click('reload')
    await click('download')
    await vi.waitFor(() =>
      expect(granted.mock.calls.some((c) => c.type === 'api.download')).toBe(true),
    )
    await click('go')
    expect(await granted.res).toMatchObject({ ok: true })
  })

  it('my version over init.downloadMaxBytes: the download choice is aria-disabled up front', async () => {
    const granted = await hostConflict({ ...FULL, download: true }, 4)
    await click('reload')
    await vi.waitFor(() =>
      expect(document.querySelector('[data-choice="download"]')).not.toBeNull(),
    )
    const choice = document.querySelector('[data-choice="download"]')!
    expect(choice.getAttribute('aria-disabled')).toBe('true')
    ;(choice as HTMLElement).click()
    expect(granted.mock.calls.some((c) => c.type === 'api.download')).toBe(false)
    await click('back')
    await click('cancel')
    await granted.res
  })

  it('a cap equal to my version leaves the download choice enabled', async () => {
    // measure the Save the dialog holds: overwrite it once and read what was sent
    const probe = await hostConflict()
    await click('overwrite')
    await click('go')
    await probe.res
    const size = lastSave(probe.mock)!.data.byteLength
    document.body.replaceChildren()
    const granted = await hostConflict({ ...FULL, download: true }, size)
    await click('reload')
    await vi.waitFor(() =>
      expect(document.querySelector('[data-choice="download"]')).not.toBeNull(),
    )
    expect(
      document.querySelector('[data-choice="download"]')!.getAttribute('aria-disabled'),
    ).toBeNull()
    await click('back')
    await click('cancel')
    await granted.res
  })
})

describe('markdownApi: host save conflict copy', () => {
  it('the renderer save result says the document changed elsewhere, no retry hint', async () => {
    const { api, mock, file } = setup()
    const { text } = await open(api)
    let failure = ''
    api.onSaveRequest(() => {
      void api.save({ text: `${text}x`, imageSources: [], mode: 'save' }).then((r) => {
        failure = r.ok ? '' : String(r.error)
      })
    })
    api.setDirty(true)
    mock.bumpRemote(file.fileId)
    const res = mock.host.save({ reason: 'user' })
    await vi.waitFor(() => expect(document.querySelector('[data-choice="cancel"]')).not.toBeNull())
    ;(document.querySelector('[data-choice="cancel"]') as HTMLButtonElement).click()
    await res
    await vi.waitFor(() => expect(failure).not.toBe(''))
    expect(failure).toBe('the document was changed elsewhere')
    expect(failure).not.toMatch(/try again|stale etag|409/i)
  })
})

describe('markdownApi: host requests', () => {
  it('host save runs the renderer save flow; clean documents answer at once', async () => {
    const { api, mock } = setup()
    const { text } = await open(api)
    const handler = vi.fn(() => void api.save({ text, imageSources: [], mode: 'save' }))
    api.onSaveRequest(handler)
    expect(await mock.host.save({ reason: 'user' })).toMatchObject({ ok: true })
    expect(handler).not.toHaveBeenCalled()
    api.setDirty(true)
    expect(await mock.host.save({ reason: 'user' })).toMatchObject({ ok: true })
    expect(handler).toHaveBeenCalledWith('save')
    expect(mock.saved.at(-1)).toMatchObject({ initiatedByFrame: false })
  })

  it('host save {reason: navigate} uses the close-save flow', async () => {
    const { api, mock } = setup()
    await open(api)
    api.setDirty(true)
    api.onCloseSaveRequest(() => api.sendCloseSaveResult(false))
    expect(await mock.host.save({ reason: 'navigate' })).toMatchObject({ ok: false })
  })

  it('host saveAs passes the host name to api.saveAs', async () => {
    const { api, mock } = setup()
    const { text } = await open(api)
    api.onSaveRequest((mode) => void api.save({ text, imageSources: [], mode }))
    const res = await mock.host.saveAs({ name: 'Copy' })
    expect(res).toMatchObject({ ok: true, file: { name: 'Copy.md' } })
  })

  it('host print runs the renderer PDF export into the print dialog', async () => {
    const { api, mock, print } = setup()
    await open(api)
    api.onExportRequest((format) => {
      expect(format).toBe('pdf')
      void api.exportPdf({ html: '<!doctype html><p>x</p>', suggestedName: 'Notes' })
    })
    expect(await mock.host.print({ mode: 'pdf' })).toEqual({ printed: true })
    expect(print).toHaveBeenCalledWith('<!doctype html><p>x</p>')
  })

  it('a host open after boot is refused (one document per frame load)', async () => {
    const { api, mock, file } = setup()
    await open(api)
    await expect(mock.host.open(mock.openPayload(file.fileId))).rejects.toMatchObject({
      code: 'unsupported',
    })
  })

  it('file.renamed updates the path, the title and the renderer', async () => {
    const { api, mock, file } = setup()
    await open(api)
    const seen: string[] = []
    api.onFileRenamed((p) => seen.push(p))
    mock.rename(file.fileId, 'Renamed.md')
    expect(seen).toEqual([`uniwork://files/${file.fileId}/Renamed.md`])
    expect(mock.titles.at(-1)).toBe('Renamed.md')
  })
})

describe('markdownApi: view only and capabilities', () => {
  it('web defaults hide AI, autosave and open-in-Docs; grants turn save/images on', async () => {
    const { api } = setup()
    await open(api)
    expect(api.capabilities).toMatchObject({
      platform: 'web',
      ai: false,
      autoSave: false,
      autoSaveToDisk: false,
      openInDocs: false,
      save: true,
      images: true,
    })
  })

  it('the note vault is off on the web: capability false, its api members are the bridge no-op', async () => {
    const { api } = setup()
    await open(api)
    expect(api.capabilities).toMatchObject({ wikiVault: false })
    const vault = api as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>
    // nothing is implemented behind them: a caller gets undefined, never a note list or a file write
    for (const member of [
      'wikiBacklinks',
      'wikiGraph',
      'wikiTags',
      'listWikiNotes',
      'createWikiNote',
    ]) {
      expect(await vault[member]!({ target: 'x' }), member).toBeUndefined()
    }
  })

  it('without the save grant: view only, every write refused, never dirty', async () => {
    const { api, mock } = setup({ caps: { print: true } })
    const { text } = await open(api)
    expect(api.capabilities.save).toBe(false)
    const res = await api.save({ text, imageSources: [], mode: 'save' })
    expect(res.ok).toBe(false)
    api.setDirty(true)
    expect(mock.dirty).toEqual([false])
    expect(mock.calls.some((c) => c.type === 'api.save')).toBe(false)
    expect(await mock.host.save({ reason: 'user' })).toMatchObject({
      ok: false,
      error: { code: 'forbidden' },
    })
  })

  it('a file that is not UTF-8 opens view only (saving would rewrite its bytes)', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { api, mock } = setup({ bytes: new Uint8Array([0x61, 0xff, 0x0a]) })
    const { text } = await open(api)
    expect(api.capabilities.save).toBe(false)
    expect((await api.save({ text, imageSources: [], mode: 'save' })).ok).toBe(false)
    expect(mock.calls.some((c) => c.type === 'api.save')).toBe(false)
  })

  it('no autosave on the web: the shared preference answers off', async () => {
    const { api } = setup()
    expect(
      await (api as unknown as { getAutoSaveDefault: () => Promise<unknown> }).getAutoSaveDefault(),
    ).toEqual({ on: false, updatedAt: 0 })
  })

  it('disk-watch is desktop-only: webapi omits onFileChangedOnDisk/ackFileChangedOnDisk and save never reports a disk conflict', async () => {
    const rawApi = createMarkdownWebApi({
      module: 'markdown',
      client: createMockPort().port,
      capabilities: FULL,
    })
    expect('onFileChangedOnDisk' in rawApi).toBe(false)
    expect('ackFileChangedOnDisk' in rawApi).toBe(false)
    const { api } = setup()
    const { text } = await open(api)
    const saved = await api.save({ text, imageSources: [], mode: 'save' })
    expect(saved).toMatchObject({ ok: true })
    expect('conflict' in saved).toBe(false)
  })

  it('skills-attach is desktop-only: webapi omits openSkillsSettings/skillsList/skillText and optional calls do not throw', async () => {
    const rawApi = createMarkdownWebApi({
      module: 'markdown',
      client: createMockPort().port,
      capabilities: FULL,
    })
    expect('openSkillsSettings' in rawApi).toBe(false)
    expect('skillsList' in rawApi).toBe(false)
    expect('skillText' in rawApi).toBe(false)
    const { api } = setup()
    const maybeSkills: Partial<MarkdownApi> = api
    expect(await maybeSkills.openSkillsSettings?.()).toBeUndefined()
    expect(await maybeSkills.skillsList?.()).toBeUndefined()
    expect(await maybeSkills.skillText?.('tables')).toBeUndefined()
  })
})

describe('markdownApi: pictures and exports', () => {
  it('relative pictures resolve through OpenPayload.assets', async () => {
    const mock = createMockPort()
    const file = mock.seed('Pics.md', enc('![a](assets/a.png)\n'))
    const target: Record<string, unknown> = {}
    installModuleBridge({
      module: 'markdown',
      frameCapabilities: FULL,
      globals: { markdownApi: (ctx) => createMarkdownWebApi(ctx) },
      client: mock.port,
      target,
    })
    const api = target.markdownApi as Api
    mock.init({
      documentId: file.fileId,
      capabilities: FULL,
      open: { ...mock.openPayload(file.fileId), assets: { 'assets/a.png': '/files/a' } },
    })
    await open(api)
    expect(api.resolveAssetUrl('assets/a.png')).toBe('/files/a')
    expect(api.resolveAssetUrl('./assets/a.png')).toBe('/files/a')
    expect(api.unresolveAssetUrl('/files/a')).toBe('assets/a.png')
    // a relative picture the host has no copy of gets a placeholder that maps back to its path
    const missing = api.resolveAssetUrl('assets/none.png')!
    expect(missing.startsWith('data:image/svg+xml')).toBe(true)
    expect(decodeURIComponent(missing)).toContain('assets/none.png')
    expect(api.unresolveAssetUrl(missing)).toBe('assets/none.png')
    // anything that is not a relative document path is left to the renderer
    expect(api.resolveAssetUrl('https://example.com/a.png')).toBeNull()
    expect(api.resolveAssetUrl('data:image/png;base64,AA==')).toBeNull()
    expect(api.resolveAssetUrl('/abs/a.png')).toBeNull()
  })

  it('pasted pictures upload with the images grant, else embed as data: URIs', async () => {
    const withGrant = setup()
    await open(withGrant.api)
    expect(await withGrant.api.saveImage({ base64: 'AQID', ext: 'png' })).toMatch(/^assets\//)

    const noGrant = setup({ caps: { save: true } })
    await open(noGrant.api)
    expect(await noGrant.api.saveImage({ base64: 'AQID', ext: 'png' })).toBe(
      'data:image/png;base64,AQID',
    )
    expect(noGrant.mock.calls.some((c) => c.type === 'api.images.upload')).toBe(false)
  })

  it('WebP pastes upload as assets, an SVG stays a data: URI (UNI-1232 A1)', async () => {
    const { api, mock } = setup()
    await open(api)
    const webp = await api.saveImage({ base64: 'UklGRg==', ext: 'webp' })
    expect(webp).toMatch(/^assets\/image-\d{8}-\d{6}-[a-z0-9]+\.webp$/)
    const upload = mock.calls.find((c) => c.type === 'api.images.upload')!
    expect(upload.payload).toMatchObject({ mimeType: 'image/webp' })
    expect(api.resolveAssetUrl(webp!)).toBe('/img/i1')
    expect(await api.saveImage({ base64: 'PHN2Zy8+', ext: 'svg' })).toBe(
      'data:image/svg+xml;base64,PHN2Zy8+',
    )
    expect(mock.calls.filter((c) => c.type === 'api.images.upload')).toHaveLength(1)
  })

  it('a mapped URL the host answers 401/403 to shows the missing-picture placeholder, not a broken icon', async () => {
    const mock = createMockPort()
    const file = mock.seed('Pics.md', enc('![a](assets/a.png) ![b](assets/b.webp) ![c](c.svg)\n'))
    const target: Record<string, unknown> = {}
    installModuleBridge({
      module: 'markdown',
      frameCapabilities: FULL,
      globals: { markdownApi: (ctx) => createMarkdownWebApi(ctx) },
      client: mock.port,
      target,
    })
    const api = target.markdownApi as Api
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => new Response(null, { status: url === '/files/a' ? 200 : 403 })),
    )
    mock.init({
      documentId: file.fileId,
      capabilities: FULL,
      open: {
        ...mock.openPayload(file.fileId),
        assets: { 'assets/a.png': '/files/a', 'assets/b.webp': '/files/b', 'c.svg': '/files/c' },
      },
    })
    await open(api)
    expect(api.resolveAssetUrl('assets/a.png')).toBe('/files/a')
    for (const src of ['assets/b.webp', 'c.svg']) {
      const url = api.resolveAssetUrl(src, 'not available')!
      expect(api.isMissingAsset(url)).toBe(true)
      expect(api.unresolveAssetUrl(url)).toBe(src)
    }
    vi.unstubAllGlobals()
  })

  it('A1b: a picture typed after the first edit asks the host for its URL and redraws; a refused image gets a fresh one', async () => {
    vi.useFakeTimers()
    const { api, mock } = setup()
    mock.override('api.assets.resolve', (p) => {
      const { paths } = p as { paths: string[] }
      return { assets: Object.fromEntries(paths.map((x) => [x, `/files/${x}?sig=2`])) }
    })
    const changed = vi.fn()
    api.onAssetsChanged(changed)
    await open(api)
    // met while the document renders: the host's open answer already said no
    expect(api.isMissingAsset(api.resolveAssetUrl('assets/open-time.png')!)).toBe(true)
    api.setDirty(true)
    const typed = api.resolveAssetUrl('./typed.png')!
    expect(api.isMissingAsset(typed)).toBe(true)
    await vi.advanceTimersByTimeAsync(700)
    const calls = mock.calls.filter((c) => c.type === 'api.assets.resolve')
    expect(calls.map((c) => (c.payload as { paths: string[] }).paths)).toEqual([['./typed.png']])
    expect(api.resolveAssetUrl('./typed.png')).toBe('/files/./typed.png?sig=2')
    expect(changed).toHaveBeenCalledTimes(1)

    // an <img> of the map that fails to load with a 403: one fresh URL
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 403 })),
    )
    const img = document.createElement('img')
    img.src = '/files/./typed.png?sig=2'
    document.body.appendChild(img)
    img.dispatchEvent(new Event('error'))
    await vi.advanceTimersByTimeAsync(10)
    expect(mock.calls.filter((c) => c.type === 'api.assets.resolve')).toHaveLength(2)
    expect(changed).toHaveBeenCalledTimes(2)
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('exportDocx downloads the renderer-built bytes; open-in-Docs is refused', async () => {
    const { api } = setup()
    await open(api)
    const create = vi.fn(() => 'blob:x')
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: () => {} })
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    expect(
      await api.exportDocx({ base64: 'UEsDBA==', suggestedName: 'Notes', mode: 'dialog' }),
    ).toEqual({ ok: true, path: 'Notes.docx' })
    expect(click).toHaveBeenCalledOnce()
    expect(
      (await api.exportDocx({ base64: 'UEsDBA==', suggestedName: 'Notes', mode: 'openInDocs' })).ok,
    ).toBe(false)
  })
})

describe('markdownApi: draft recovery (C18)', () => {
  const SCOPE = 'u1:doc-1'
  const dec = (b: ArrayBuffer) => new TextDecoder().decode(b)
  let disposers: Array<() => void> = []
  afterEach(() => {
    for (const d of disposers) d()
    disposers = []
  })

  /** one browser profile: the IndexedDB and the session key survive a frame reload */
  async function profile() {
    const fake = createFakeIdb()
    const store: DraftStore = createIdbDraftStore(fake.idb)
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ])
    const records = () =>
      (fake.store(DRAFTS_DB, DRAFTS_STORE) ?? new Map<string, unknown>()) as Map<
        string,
        DraftRecord
      >
    /** one frame load; `answer` = the user's choice in the Restore / Discard prompt */
    function frame(answer: DraftChoice = 'restore', caps: Capabilities = FULL) {
      let recovery: DraftRecovery | null = null
      const prompt = vi.fn(async (_d: DraftInfo) => answer)
      const s = setup({
        caps,
        drafts: (host) => {
          recovery = createDraftRecovery({
            module: 'markdown',
            host,
            prompt,
            store,
            recovery: () => ({ key, scope: SCOPE }),
            target: new EventTarget() as unknown as Window,
            intervalMs: 3_600_000,
          })
          disposers.push(() => recovery?.dispose())
          return recovery
        },
      })
      return { ...s, prompt, flush: () => recovery!.flush() }
    }
    return { key, records, frame }
  }

  it('writes the renderer text encrypted while dirty, never while clean', async () => {
    const p = await profile()
    const f = p.frame()
    const { text } = await open(f.api)
    f.api.provideText(() => `${text}draft line\r\n`)
    await f.flush()
    expect(p.records().size).toBe(0)

    f.api.setDirty(true)
    await f.flush()
    const [[key, record]] = [...p.records()]
    expect(key).toMatch(new RegExp(`^${SCOPE}:${f.file.etag}:[0-9a-f]{16}$`))
    expect(record).toMatchObject({ module: 'markdown', name: 'Notes.md', baseEtag: f.file.etag })
    expect(dec(record.ciphertext)).not.toContain('draft line')
    // the BOM is part of the saved bytes: keep it while decoding
    const plain = new TextDecoder('utf-8', { ignoreBOM: true }).decode(
      (await decryptDraft(p.key, key, record))!,
    )
    expect(plain.startsWith('\uFEFF# Notes\r\n')).toBe(true)
    expect(plain).toContain('draft line')
  })

  it('Restore on boot loads the draft text as a recovered (dirty) document; a save deletes it', async () => {
    const p = await profile()
    const first = p.frame()
    const { text: original } = await open(first.api)
    first.api.provideText(() => `${original}restored\r\n`)
    first.api.setDirty(true)
    await first.flush()

    const second = p.frame('restore')
    const { text } = await open(second.api)
    expect(second.prompt).toHaveBeenCalledOnce()
    expect(text).toBe(`${original}restored\r\n`)
    expect(second.api.consumeRecovered()).toBe(original)
    expect(second.api.consumeRecovered()).toBeNull()

    second.api.setDirty(true)
    expect(await second.api.save({ text, imageSources: [], mode: 'save' })).toMatchObject({
      ok: true,
    })
    await vi.waitFor(() => expect(p.records().size).toBe(0))
  })

  it('Discard keeps the server text and deletes the draft', async () => {
    const p = await profile()
    const first = p.frame()
    const { text: original } = await open(first.api)
    first.api.provideText(() => 'lost edits')
    first.api.setDirty(true)
    await first.flush()

    const second = p.frame('discard')
    const { text } = await open(second.api)
    expect(second.prompt).toHaveBeenCalledOnce()
    expect(text).toBe(original)
    expect(second.api.consumeRecovered()).toBeNull()
    expect(p.records().size).toBe(0)
  })

  // M-01 (post-A9 sweep): the AI panel's view-only mode keys off uniworkState().readOnly
  it('uniworkState reports readOnly for a frame without the save grant, editable otherwise', async () => {
    const view = setup({ caps: { ...FULL, save: false } })
    await open(view.api)
    expect(await view.api.uniworkState()).toEqual({ bound: false, readOnly: true })
    const edit = setup()
    await open(edit.api)
    expect(await edit.api.uniworkState()).toEqual({ bound: false, readOnly: false })
  })

  it('a view-only document is never drafted', async () => {
    const p = await profile()
    const f = p.frame('restore', { print: true })
    await open(f.api)
    f.api.provideText(() => 'x')
    f.api.setDirty(true)
    await f.flush()
    expect(p.records().size).toBe(0)
  })
})

// G5-03w: a newer version saved elsewhere (doc.remoteVersion)
describe('markdownApi: new version on UniWork', () => {
  const event = (fileId: string, revision: string) => ({
    document_id: fileId,
    revision,
    version_id: `v${revision}`,
    saved_at: new Date(Date.UTC(2026, 9, 12, 8)).toISOString(),
    author_name: 'Trần An',
  })
  const barText = () => document.querySelector('.uw-remote-bar-text')?.textContent ?? null

  it('clean: the frame reloads on the event version, and no bar is left behind', async () => {
    const { api, mock, file, reload } = setup({ revision: '10' })
    await open(api)
    api.setDirty(false)
    mock.sendRemoteVersion(event(file.fileId, '12'))
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    const opens = mock.calls.filter((c) => c.type === 'api.open')
    expect(opens.at(-1)!.payload).toEqual({ fileId: file.fileId, versionId: 'v12' })
  })

  describe('the frame restarts for a clean version: the info bar and the reading position survive', () => {
    const SAVED_AT = Date.UTC(2026, 9, 12, 8)
    const head12 = (mock: MockPort, file: { fileId: string }) =>
      mock.override('api.open', () => ({
        ...mock.openPayload(file.fileId),
        file: {
          ...mock.openPayload(file.fileId).file,
          revision: '12',
          etag: '12',
          versionId: 'v12',
          modifiedAt: SAVED_AT,
        },
      }))
    const stashKey = (fileId: string) => `uw-reload-notice:${fileId}`

    it('stashes the notice and the scrolled elements before the reload, then shows the bar on the next boot', async () => {
      sessionStorage.clear()
      document.body.innerHTML = '<div id="root"><div id="scroller"></div></div>'
      const scroller = document.getElementById('scroller')!
      Object.defineProperty(scroller, 'scrollTop', { value: 240, writable: true })
      const first = setup({ revision: '10' })
      await open(first.api)
      first.api.setDirty(false)
      head12(first.mock, first.file)
      first.mock.sendRemoteVersion(event(first.file.fileId, '12'))
      await vi.waitFor(() => expect(first.reload).toHaveBeenCalledOnce())
      // the page is about to go: no bar of this page, the notice waits in the session
      const stash = JSON.parse(sessionStorage.getItem(stashKey(first.file.fileId))!)
      expect(stash.notice).toEqual({ revision: '12', author: 'Trần An', savedAt: SAVED_AT })
      expect(stash.scroll).toEqual([{ path: [0], top: 240 }])

      // the next page: same document, boots on the head
      document.body.innerHTML = '<div id="root"></div>'
      const next = setup({ revision: '12' })
      expect(next.file.fileId).toBe(first.file.fileId)
      await open(next.api)
      expect(barText()).toBe(
        webText(webLanguage(), 'uwRemoteUpdated', {
          n: '12',
          author: 'Trần An',
          time: new Intl.DateTimeFormat(webLanguage(), {
            dateStyle: 'medium',
            timeStyle: 'short',
          }).format(SAVED_AT),
        }),
      )
      expect(document.querySelector('.uw-remote-bar--info')).not.toBeNull()
      // taken once: a plain reload of the page afterwards shows nothing
      expect(sessionStorage.getItem(stashKey(first.file.fileId))).toBeNull()
    })

    it('a boot with nothing stashed shows no bar', async () => {
      sessionStorage.clear()
      const { api } = setup({ revision: '12' })
      await open(api)
      expect(document.querySelector('.uw-remote-bar')).toBeNull()
    })

    it('storage that throws only means no bar: the reload still happens', async () => {
      const { api, mock, file, reload } = setup({
        revision: '10',
        reloadStore: {
          getItem: () => {
            throw new Error('blocked')
          },
          setItem: () => {
            throw new Error('blocked')
          },
          removeItem: () => {},
        },
      })
      await open(api)
      api.setDirty(false)
      head12(mock, file)
      mock.sendRemoteVersion(event(file.fileId, '12'))
      await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    })
  })

  it('dirty: nothing is reloaded and the warn bar offers Reload', async () => {
    const { api, mock, file, reload } = setup({ revision: '10' })
    await open(api)
    api.setDirty(true)
    mock.sendRemoteVersion(event(file.fileId, '12'))
    await vi.waitFor(() => expect(barText()).toContain('12'))
    expect(reload).not.toHaveBeenCalled()
    expect(document.querySelector('[data-action="reload"]')).not.toBeNull()
  })

  it('a revoked document locks saving with the status bar', async () => {
    const { api, mock, file } = setup({ revision: '10' })
    await open(api)
    api.setDirty(false)
    mock.override('api.open', () => {
      throw Object.assign(new Error('revoked'), { code: 'forbidden', status: 403 })
    })
    mock.sendRemoteVersion(event(file.fileId, '12'))
    await vi.waitFor(() => expect(document.querySelector('.uw-remote-bar--error')).not.toBeNull())
    const res = await api.save({ text: 'x', imageSources: [], mode: 'save' })
    expect(res.ok).toBe(false)
    expect(mock.calls.filter((c) => c.type === 'api.save')).toHaveLength(0)
  })

  it('doc.blocked locks at once on a dirty document: the bar, saves refused, no reload', async () => {
    const { api, mock, file, reload } = setup({ revision: '10' })
    await open(api)
    api.setDirty(true)
    mock.sendBlocked({ document_id: file.fileId, reason: 'document_deleted' })
    expect(document.querySelector('.uw-remote-bar--error')).not.toBeNull()
    expect(barText()).not.toBeNull()
    const res = await api.save({ text: 'mine', imageSources: [], mode: 'save' })
    expect(res.ok).toBe(false)
    const copy = await api.save({ text: 'mine', imageSources: [], mode: 'saveAs' })
    expect(copy.ok).toBe(false)
    expect(mock.calls.filter((c) => c.type === 'api.save' || c.type === 'api.saveAs')).toHaveLength(
      0,
    )
    expect(reload).not.toHaveBeenCalled()
  })

  it('doc.blocked with an organisation reason: the bar only, the editor usable, Save still reaches the host', async () => {
    const { api, mock, file } = setup({ revision: '10' })
    await open(api)
    api.setDirty(true)
    mock.sendBlocked({ document_id: file.fileId, reason: 'organization_suspended' })
    expect(document.querySelector('.uw-remote-bar--error')).not.toBeNull()
    expect(barText()).toBe(
      webText(webLanguage(), 'uwRemoteOrgBlockedWeb', {
        reason: webText(webLanguage(), 'uwReasonSuspended'),
      }),
    )
    expect((await api.save({ text: 'mine', imageSources: [], mode: 'save' })).ok).toBe(true)
    expect(mock.calls.filter((c) => c.type === 'api.save')).toHaveLength(1)
  })
})

describe('markdownApi: save size gate (SIZE-F1, UNI-1861)', () => {
  it('warns at warn_ratio, blocks above limits.max_bytes, and serves doc.download from live text', async () => {
    const { api, mock, file } = setup()
    mock.override('api.open', () => ({
      ...mock.openPayload(file.fileId),
      limits: { max_bytes: 40, warn_ratio: 0.5 },
    }))
    await open(api)
    api.provideText(() => '# Live markdown\n')

    // 25 UTF-8 bytes >= 20 B warn threshold
    const warnRes = await api.save({
      text: '1234567890123456789012345',
      imageSources: [],
      mode: 'save',
    })
    expect(warnRes.ok).toBe(true)
    expect(mock.sizeWarnings).toEqual([{ bytes: 25, max_bytes: 40, warn_ratio: 0.5 }])
    expect(mock.calls.filter((c) => c.type === 'api.save')).toHaveLength(1)

    // 50 UTF-8 bytes > 40 B max_bytes -> blocked before api.save
    const blockedRes = await api.save({
      text: 'x'.repeat(50),
      imageSources: [],
      mode: 'save',
    })
    expect(blockedRes.ok).toBe(false)
    expect(document.querySelector('[data-office-web="save-blocked"]')).not.toBeNull()
    expect(mock.saveBlocked).toEqual([{ bytes: 50, max_bytes: 40 }])
    expect(mock.calls.filter((c) => c.type === 'api.save')).toHaveLength(1)
    document
      .querySelector<HTMLButtonElement>('[data-office-web="save-blocked"] [data-choice="close"]')!
      .click()

    // doc.download invokes getLiveBytes -> api.download
    const dl = await mock.host['doc.download']({})
    expect(dl).toEqual({ delivered: true })
    expect(mock.calls.filter((c) => c.type === 'api.download')).toHaveLength(1)
  })
})

describe('FRAME-RO-01: capability flags and readOnly profile (UNI-1876)', () => {
  it('refuses saveAs and exportDocx without the saveAs grant even when save is granted', async () => {
    const { api, mock } = setup({
      caps: { save: true, saveAs: false, print: true, exportPdf: true, images: true },
    })
    const { text } = await open(api)
    api.provideText(() => text)
    expect(api.capabilities).toMatchObject({
      save: true,
      saveAs: false,
      exportPdf: true,
    })
    expect(
      await api.save({ text, imageSources: [], mode: 'saveAs', defaultName: 'Copy.md' }),
    ).toEqual({
      ok: false,
      error: 'unsupported',
    })
    expect(await mock.host.saveAs({ name: 'Copy.md' })).toMatchObject({
      ok: false,
      error: { code: 'unsupported' },
    })
    expect(
      await api.exportDocx({ base64: 'UEsDBA==', suggestedName: 'Notes', mode: 'dialog' }),
    ).toEqual({
      ok: false,
      error: 'unsupported',
    })
    expect(mock.calls.filter((c) => c.type === 'api.saveAs')).toHaveLength(0)
  })

  it('allows saveAs in view-only mode when saveAs is granted (without save)', async () => {
    const { api, mock } = setup({
      caps: { save: false, saveAs: true, print: true, exportPdf: true },
    })
    const { text } = await open(api)
    api.provideText(() => text)
    api.onSaveRequest((mode) => {
      void api.save({ text, imageSources: [], mode, defaultName: 'Copy2.md' })
    })
    expect(api.capabilities).toMatchObject({
      save: false,
      saveAs: true,
    })
    expect(
      await api.save({ text, imageSources: [], mode: 'saveAs', defaultName: 'Copy.md' }),
    ).toMatchObject({
      ok: true,
    })
    expect(await mock.host.saveAs({ name: 'Copy2.md' })).toMatchObject({
      ok: true,
    })
    expect(mock.calls.filter((c) => c.type === 'api.saveAs')).toHaveLength(2)
  })

  it('refuses exportPdf without the exportPdf grant', async () => {
    const { api, print } = setup({
      caps: { save: true, saveAs: true, print: true, exportPdf: false },
    })
    await open(api)
    expect(api.capabilities.exportPdf).toBe(false)
    expect(await api.exportPdf({ html: '<p>x</p>', suggestedName: 'Notes' })).toEqual({
      ok: false,
      error: 'unsupported',
    })
    expect(print).not.toHaveBeenCalled()
  })

  it('readOnly profile forces viewOnly, save:false, saveAs:false, refuses save/saveAs/exportDocx, and keeps print and exportPdf', async () => {
    const { api, mock, print } = setup({
      profile: 'readOnly',
      caps: { save: true, saveAs: true, print: true, exportPdf: true, images: true },
    })
    const { text } = await open(api)
    api.provideText(() => text)
    expect(await api.uniworkState()).toEqual({ bound: false, readOnly: true })
    expect(api.capabilities).toMatchObject({
      save: false,
      saveAs: false,
      print: true,
      exportPdf: true,
    })
    expect(await api.save({ text, imageSources: [], mode: 'save' })).toEqual({
      ok: false,
      error: 'read-only document',
    })
    expect(
      await api.save({ text, imageSources: [], mode: 'saveAs', defaultName: 'Copy.md' }),
    ).toEqual({
      ok: false,
      error: 'unsupported',
    })
    expect(await mock.host.saveAs({ name: 'Copy.md' })).toMatchObject({
      ok: false,
      error: { code: 'unsupported' },
    })
    expect(
      await api.exportDocx({ base64: 'UEsDBA==', suggestedName: 'Notes', mode: 'dialog' }),
    ).toEqual({
      ok: false,
      error: 'unsupported',
    })
    // D3: granted print and exportPdf stay available in readOnly profile
    expect(await api.exportPdf({ html: '<p>x</p>', suggestedName: 'Notes' })).toEqual({
      ok: true,
      path: 'Notes.pdf',
    })
    api.onExportRequest(() => void api.exportPdf({ html: '<p>x</p>', suggestedName: 'Notes' }))
    expect(await mock.host.print({ mode: 'dialog' })).toEqual({ printed: true })
    expect(print).toHaveBeenCalledTimes(2)
  })
})

describe('markdownApi: source view', () => {
  it('keeps the wrap choice in the browser', async () => {
    localStorage.clear()
    const { api } = setup()
    expect(await api.getSourceWrap()).toBe(false)
    await api.setSourceWrap(true)
    expect(await setup().api.getSourceWrap()).toBe(true)
    localStorage.clear()
  })
})
