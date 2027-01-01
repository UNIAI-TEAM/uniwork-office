import {
  dialog,
  nativeTheme,
  session,
  WebContentsView,
  type BrowserWindow,
  type MessageBoxOptions,
  type WebContents,
} from 'electron'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import {
  authorizedRequest,
  onUniworkAccountStatus,
  uniworkDeploymentProfile,
  uniworkSessionIdentity,
} from '../uniwork-auth'
import { blankDocuments } from '../uniwork-docs/blank-documents'
import { UniworkDocError } from '../uniwork-docs/errors'
import { createUniworkEditLockClient } from '../uniwork-edit-lock/client'
import {
  EditLockSession,
  asEditLockTransport,
  newEditorId,
  type EditLockSessionView,
} from '../uniwork-edit-lock/session'
import { createNoteActions } from './document-actions'
import { createNativeNoteClient, type NoteRef } from './client'

const origin = 'https://uninote.invalid'
const entry = origin + '/index.html'
const types: Record<string, string> = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
}
/** what the shell does for a page: it lives in a tab, and can move to a window of its own */
export interface NoteHost {
  /** brings the tab or window of an already open page forward; false when none shows it */
  show(docKey: string): boolean
  open(view: WebContentsView, page: { docKey: string; title: string }): void
  /** takes the page away with no question */
  drop(wcId: number): void
  retitle(wcId: number, title: string): void
  goToDocuments(workspaceId: string, folderId?: string): void
  /** true when Mind can be asked about a document of this workspace, in this build and account */
  canAskMind(workspaceId: string): Promise<boolean>
  /** opens Mind with this page as what the question is about */
  askMind(about: { workspaceId: string; documentId: string; title: string }): void
  /** null when the stars could not be read */
  starred(documentId: string): Promise<boolean | null>
  /** true when the server took it */
  setStar(documentId: string, on: boolean): Promise<boolean>
  /** power resume, window focus and quit treat the page's edit lock like any other */
  holdLock(
    key: string,
    lock: EditLockSession,
    owner: { deploymentId: string; accountId: string; deviceSessionId: string },
  ): () => void
}
interface Page {
  documentId: string
  dirty: boolean
  /** how many times the page reported typed work */
  edits: number
  prompting: boolean
  language(): string
  /** asks the page to write what it holds; false when that did not work */
  save(): Promise<boolean>
  /** the person gave the unsaved words up */
  discard(): void
  /** nothing is written while the person is asked about the words */
  hold(): void
  /** the page stays after all: it goes on writing what it holds */
  keep(): void
  retitle(title: string): void
  /** renamed somewhere else: the page is read again and told what the server holds */
  renamed(): Promise<void>
}
/** a write refused for a lock this page has since replaced */
class StaleLock extends Error {}
/** the web's words for leaving a page with unsaved changes (documents.leave) */
const LEAVE = {
  vi: {
    message: 'Còn thay đổi chưa lưu',
    detail: 'Tài liệu này có thay đổi chưa lưu. Lưu lại trước khi rời trang?',
    buttons: ['Lưu và rời đi', 'Rời đi và bỏ thay đổi', 'Ở lại'],
  },
  en: {
    message: 'Unsaved changes',
    detail: 'This document has unsaved changes. Save them before leaving?',
    buttons: ['Save and leave', 'Leave and drop the changes', 'Stay'],
  },
}
/** how long "save and leave" waits for the page, pictures still going up included */
const SAVE_WAIT_MS = 120_000
/** open pages, by the webContents id of their view */
const pages = new Map<number, Page>()
type Draft = Pick<
  Parameters<ReturnType<typeof createNativeNoteClient>['save']>[0],
  'revision' | 'title' | 'icon' | 'content'
>
// Session revocation must hide the old account's content immediately. Keep an unsaved
// draft in memory only, recoverable by that account on that deployment for this page.
const recovery = new Map<string, Draft>()
export function noteIsDirty(wcId: number): boolean {
  return pages.get(wcId)?.dirty ?? false
}

/** the document a page's tab key names (UNI-3062) */
export function notePageOf(
  docKey: string | undefined,
): { documentId: string; workspaceId: string } | null {
  try {
    const [, workspaceId, documentId] = JSON.parse(docKey ?? '') as unknown[]
    return typeof workspaceId === 'string' && typeof documentId === 'string'
      ? { documentId, workspaceId }
      : null
  } catch {
    return null
  }
}

/** moves with every report of typed work: an answer given about older words does not cover it */
export function noteEdits(wcId: number): number {
  return pages.get(wcId)?.edits ?? 0
}

/**
 * A window's close was called off: its pages go on as before. A page whose own question is still
 * open, in this window or another, stays held until that is answered.
 */
export function keepNotes(wcIds: number[]): void {
  for (const id of wcIds) {
    const page = pages.get(id)
    if (page && !page.prompting) page.keep()
  }
}

/** the question before a page with unsaved words closes; true when it may */
export async function requestNoteClose(
  wc: WebContents,
  win?: BrowserWindow | null,
  onDiscard?: () => void,
): Promise<boolean> {
  const page = pages.get(wc.id)
  if (!page?.dirty) return true
  if (page.prompting) return false
  page.prompting = true
  let leaving = false
  page.hold()
  try {
    const words = LEAVE[page.language() === 'vi' ? 'vi' : 'en']
    const options: MessageBoxOptions = {
      type: 'warning',
      message: words.message,
      detail: words.detail,
      buttons: [...words.buttons],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    }
    const { response } = await (win
      ? dialog.showMessageBox(win, options)
      : dialog.showMessageBox(options))
    if (response === 0) return (leaving = await page.save())
    if (response !== 1) return false
    page.discard()
    onDiscard?.()
    return (leaving = true)
  } finally {
    page.prompting = false
    if (!leaving) page.keep()
  }
}

/** a page renamed from the Documents list: its tab takes the new name */
export function noteRenamed(documentId: string, title: string): void {
  for (const page of pages.values()) {
    if (page.documentId !== documentId) continue
    page.retitle(title)
    void page.renamed()
  }
}

// The renderer and its chunks come only from the checked local Office bundle.
// A private in-memory session gives each note its own origin storage and permissions.
/** why somebody who may edit does not hold the page, for web's lock strip */
function holderOf({ phase, holderName, since, lostReason, byName, lockFree }: EditLockSessionView) {
  if (phase === 'other') return { kind: 'other' as const, name: holderName, since }
  if (phase === 'self_elsewhere') return { kind: 'self' as const }
  // a lost lock: the strip says why. It calls the page free, and offers to take it up again, only
  // after a read that found no lock, and never once the access itself is gone
  if (phase === 'lost' && lostReason !== 'session_revoked') {
    const lost = { reason: lostReason ?? null, byName: byName ?? '' }
    return lockFree && lostReason !== 'access_lost'
      ? { kind: 'free' as const, lost }
      : { kind: 'unknown' as const, lost }
  }
  return phase === 'free' ? { kind: 'free' as const } : null
}

export async function openNativeNote(
  ref: NoteRef,
  language: () => string,
  host: NoteHost,
): Promise<boolean> {
  const id = uniworkSessionIdentity(),
    profile = uniworkDeploymentProfile()
  if (!id || !profile) return false
  const owner = JSON.stringify([
    profile.apiOrigin,
    id.accountId,
    id.deploymentId,
    id.deviceSessionId,
  ])
  const draftKey = JSON.stringify([
    profile.apiOrigin,
    id.accountId,
    id.deploymentId,
    ref.workspaceId,
    ref.documentId,
  ])
  const current = () => {
    const now = uniworkSessionIdentity()
    return (
      !!now &&
      JSON.stringify([
        uniworkDeploymentProfile()?.apiOrigin,
        now.accountId,
        now.deploymentId,
        now.deviceSessionId,
      ]) === owner
    )
  }
  const check = () => {
    if (!current()) throw new UniworkDocError('session_expired')
  }
  const opts = {
    apiOrigin: profile.apiOrigin,
    isSignedIn: current,
    authorized: <T>(call: (token: string) => Promise<T>) =>
      authorizedRequest(async (token) => {
        check()
        const value = await call(token)
        check()
        return value
      }),
  }
  const client = createNativeNoteClient(opts, ref)
  const key = JSON.stringify([owner, ref.workspaceId, ref.documentId])
  if (host.show(key)) return true
  const partition = 'uninote-' + randomUUID(),
    ses = session.fromPartition(partition, { cache: false })
  ses.setPermissionRequestHandler((_wc, _permission, done) => done(false))
  ses.setPermissionCheckHandler(() => false)
  ses.on('will-download', (event) => event.preventDefault())
  ses.protocol.handle('https', async (req) => {
    const url = new URL(req.url),
      path = url.pathname.slice(1)
    if (
      req.method !== 'GET' ||
      url.origin !== origin ||
      !(path === 'index.html' || /^assets\/[a-zA-Z0-9_.-]+$/.test(path))
    )
      return new Response(null, { status: 404 })
    try {
      const bytes = await readFile(join(__dirname, 'uninote', path))
      return new Response(new Uint8Array(bytes), {
        headers: {
          'content-type': types[extname(path)] || 'application/octet-stream',
          'x-content-type-options': 'nosniff',
        },
      })
    } catch {
      return new Response(null, { status: 404 })
    }
  })
  const view = new WebContentsView({
    webPreferences: {
      preload: join(__dirname, '../preload/uninote.js'),
      session: ses,
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true,
      devTools: false,
    },
  })
  const wc = view.webContents
  const wcId = wc.id
  wc.setWindowOpenHandler(() => ({ action: 'deny' }))
  wc.on('will-navigate', (e) => e.preventDefault())
  wc.on('will-frame-navigate', (e) => e.preventDefault())
  wc.on('will-attach-webview', (e) => e.preventDefault())
  let canWrite = false
  let draft = recovery.get(draftKey),
    offerDraft = !!draft
  let pageTitle = ''
  const retitle = (title: string) => {
    pageTitle = title.trim()
    host.retitle(wcId, pageTitle || 'UniNote')
  }
  /** answers the "save and leave" that is waiting for the page, when one is */
  let settle: ((saved: boolean) => void) | null = null
  const page: Page = {
    documentId: ref.documentId,
    dirty: false,
    edits: 0,
    prompting: false,
    language,
    save: () =>
      new Promise<boolean>((resolve) => {
        const limit = setTimeout(() => settle?.(false), SAVE_WAIT_MS)
        settle = (saved) => {
          settle = null
          clearTimeout(limit)
          resolve(saved)
        }
        wc.send('note:flush')
      }),
    discard: () => recovery.delete(draftKey),
    // held also after "drop the changes": the window may still be asking about other tabs
    hold: () => wc.send('note:hold', true),
    keep: () => wc.send('note:hold', false),
    retitle,
    renamed: async () => {
      try {
        check()
        const fresh = await client.get()
        check()
        if (!wc.isDestroyed()) wc.send('note:renamed', fresh)
      } catch {
        // the next save meets the newer revision and the page asks there
      }
    },
  }
  const lock = new EditLockSession({
    documentId: ref.documentId,
    // no working copy: nothing on disk is told about this lock
    path: '',
    editorId: newEditorId(),
    isSignedIn: current,
    transport: asEditLockTransport(createUniworkEditLockClient(opts)),
    onChange: (held) => {
      if (wc.isDestroyed()) return
      const mine = current() && canWrite && held.phase === 'held'
      wc.send('note:lock', mine, canWrite ? holderOf(held) : null)
      // once per loss here: a read that failed is asked again at the next wake, not at once
      if (canWrite && held.phase === 'lost' && held.lockFree === undefined) void lock.look()
    },
  })
  const off = onUniworkAccountStatus(() => {
    if (current() || wc.isDestroyed()) return
    canWrite = false
    lock.dispose()
    wc.send('note:lock', false)
    if (page.dirty && draft) recovery.set(draftKey, draft)
    host.drop(wcId)
  })
  const endpoint = <T, U>(name: string, fn: (input: T) => Promise<U>, affectsEditLock = true) => {
    wc.ipc.handle('note:' + name, async (event, input: T) => {
      try {
        if (event.senderFrame !== wc.mainFrame || event.senderFrame?.url !== entry)
          throw new UniworkDocError('forbidden')
        check()
        const value = await fn(input)
        check()
        return { ok: true, value }
      } catch (e) {
        if (affectsEditLock && e instanceof UniworkDocError) {
          const lost = e.serverCode === 'edit_lock_lost' || e.code === 'edit_locked'
          const denied = !lost && (e.code === 'forbidden' || e.code === 'permission_revoked')
          // only a lost permission ends writing: a lost lock tells the page itself, with the way back
          if (denied) canWrite = false
          if (lost || denied) lock.markLostFromCommit(e)
          if (denied && !wc.isDestroyed()) wc.send('note:lock', false)
        }
        if (e instanceof StaleLock) return { ok: false, error: 'edit_lock_stale' }
        return {
          ok: false,
          ...(e instanceof UniworkDocError && e.code === 'conflict' && e.currentRevision
            ? { currentRevision: e.currentRevision }
            : {}),
          error:
            e instanceof UniworkDocError
              ? e.serverCode === 'edit_lock_lost'
                ? 'edit_lock_lost'
                : e.code
              : 'server_error',
        }
      }
    })
  }
  const actions = createNoteActions(opts, ref, async () => (await client.get()).actions)
  endpoint('actions:details', actions.details, false)
  endpoint('actions:discussion', actions.discussion, false)
  endpoint(
    'actions:post',
    (input: Parameters<typeof actions.post>[0]) => {
      // UNI-3062: a comment on its way is work on the page
      blankDocuments.changed(ref.documentId)
      return actions.post(input)
    },
    false,
  )
  endpoint('actions:history', actions.history, false)
  endpoint('actions:access', actions.access, false)
  endpoint('actions:people', actions.people, false)
  endpoint('actions:invite', actions.invite, false)
  endpoint('load', async () => {
    const note = await client.get()
    check()
    canWrite = note.editable
    if (canWrite) await lock.acquire()
    else await lock.release()
    const restore = offerDraft ? draft : undefined
    offerDraft = false
    retitle(restore?.title ?? note.title)
    const mind = await host.canAskMind(ref.workspaceId).catch(() => false)
    return {
      note,
      mind,
      draft: restore,
      editable: canWrite && !!lock.lockId(),
      holder: canWrite ? holderOf(lock.view()) : null,
      language: language(),
      dark: nativeTheme.shouldUseDarkColors,
    }
  })
  endpoint('editHere', async () => {
    if (!canWrite) throw new UniworkDocError('forbidden')
    await lock.editHere()
    return !!lock.lockId()
  })
  const requireLock = () => {
    const token = lock.lockId()
    if (!canWrite || !token) throw new UniworkDocError('edit_locked')
    return token
  }
  // Reviewing a conflict reads the current copy without acquiring a new
  // editing tenure, discarding a draft, or changing the renderer's state.
  endpoint('latest', () => client.get())
  endpoint('save', async (input: Parameters<typeof client.save>[0]) => {
    const sent = requireLock()
    try {
      return await client.save(input, sent)
    } catch (e) {
      const lost =
        e instanceof UniworkDocError &&
        (e.serverCode === 'edit_lock_lost' || e.code === 'edit_locked')
      // the answer is about a lock given up since: the one held now stays
      if (lost && lock.lockId() && lock.lockId() !== sent) throw new StaleLock()
      throw e
    }
  })
  endpoint('asset', async (input: string) => client.asset(input))
  endpoint('headerDetails', () => client.headerDetails())
  endpoint('star', () => host.starred(ref.documentId), false)
  endpoint('setStar', (on: unknown) => host.setStar(ref.documentId, on === true), false)
  endpoint('membership', async () => client.membership())
  endpoint('mentions', async (input: { q: string; include: boolean }) =>
    client.mentions(input.q, input.include),
  )
  endpoint('upload', async (input: Parameters<typeof client.upload>[0]) => {
    // UNI-3062: a picture under way is work on the page
    blankDocuments.changed(ref.documentId)
    requireLock()
    return client.upload(input)
  })
  const fromPage = (e: Electron.IpcMainEvent) =>
    e.senderFrame === wc.mainFrame && e.senderFrame?.url === entry
  wc.ipc.on('note:dirty', (e, value: unknown, body?: Draft) => {
    if (!fromPage(e) || typeof value !== 'boolean') return
    page.dirty = value
    // UNI-3062: typed, pasted or dropped, by key or not
    if (value) blankDocuments.changed(ref.documentId)
    if (value && body && body.content?.type === 'doc' && typeof body.revision === 'string') {
      draft = body
      page.edits++
      if (typeof body.title === 'string') retitle(body.title)
    }
    if (!value) {
      draft = undefined
      recovery.delete(draftKey)
    }
  })
  wc.ipc.on('note:mind', (e) => {
    if (fromPage(e)) host.askMind({ ...ref, title: pageTitle })
  })
  wc.ipc.on('note:flushed', (e, saved: unknown) => {
    if (fromPage(e)) settle?.(saved === true)
  })
  wc.ipc.on('note:back', (e, folder: unknown) => {
    if (!fromPage(e)) return
    const folderId =
      typeof folder === 'string' && /^[\w-]{1,128}$/.test(folder) ? folder : undefined
    host.goToDocuments(ref.workspaceId, folderId)
  })
  const paint = () => wc.send('note:dark', nativeTheme.shouldUseDarkColors)
  nativeTheme.on('updated', paint)
  const releaseLock = host.holdLock(key, lock, {
    deploymentId: id.deploymentId,
    accountId: id.accountId,
    deviceSessionId: id.deviceSessionId,
  })
  pages.set(wcId, page)
  wc.once('destroyed', () => {
    off()
    nativeTheme.off('updated', paint)
    pages.delete(wcId)
    settle?.(false)
    releaseLock()
  })
  host.open(view, { docKey: key, title: '' })
  try {
    await wc.loadURL(entry)
    check()
    return true
  } catch {
    if (!wc.isDestroyed()) host.drop(wcId)
    return false
  }
}
