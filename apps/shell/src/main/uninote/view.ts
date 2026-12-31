import { BrowserWindow, dialog, nativeTheme, session } from 'electron'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import {
  authorizedRequest,
  onUniworkAccountStatus,
  uniworkDeploymentProfile,
  uniworkSessionIdentity,
} from '../uniwork-auth'
import { UniworkDocError } from '../uniwork-docs/errors'
import { createUniworkEditLockClient } from '../uniwork-edit-lock/client'
import { EditLockSession, asEditLockTransport, newEditorId } from '../uniwork-edit-lock/session'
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
const windows = new Map<string, BrowserWindow>()
type Draft = Pick<
  Parameters<ReturnType<typeof createNativeNoteClient>['save']>[0],
  'revision' | 'title' | 'icon' | 'content'
>
// Session revocation must hide the old account's content immediately. Keep an unsaved
// draft in memory only, recoverable by that account on that deployment for this page.
const recovery = new Map<string, Draft>()
// The renderer and its chunks come only from the checked local Office bundle.
// A private in-memory session gives each note its own origin storage and permissions.
export async function openNativeNote(ref: NoteRef, language: () => string): Promise<boolean> {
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
  const key = JSON.stringify([owner, ref.workspaceId, ref.documentId]),
    existing = windows.get(key)
  if (existing && !existing.isDestroyed()) {
    existing.show()
    existing.focus()
    return true
  }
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
  const win = new BrowserWindow({
    title: 'UniNote',
    width: 1050,
    height: 780,
    show: false,
    autoHideMenuBar: true,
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
  win.removeMenu()
  const wc = win.webContents
  wc.setWindowOpenHandler(() => ({ action: 'deny' }))
  wc.on('will-navigate', (e) => e.preventDefault())
  wc.on('will-frame-navigate', (e) => e.preventDefault())
  wc.on('will-attach-webview', (e) => e.preventDefault())
  let dirty = false,
    canWrite = false,
    allowClose = false,
    prompting = false
  let draft = recovery.get(draftKey),
    offerDraft = !!draft
  const lock = new EditLockSession({
    documentId: ref.documentId,
    path: key,
    editorId: newEditorId(),
    isSignedIn: current,
    transport: asEditLockTransport(createUniworkEditLockClient(opts)),
    onChange: (view) => {
      if (!wc.isDestroyed()) wc.send('note:lock', current() && canWrite && view.phase === 'held')
    },
  })
  const off = onUniworkAccountStatus(() => {
    if (current() || win.isDestroyed()) return
    canWrite = false
    lock.dispose()
    wc.send('note:lock', false)
    if (dirty && draft) recovery.set(draftKey, draft)
    win.destroy()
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
        if (
          affectsEditLock &&
          e instanceof UniworkDocError &&
          (e.serverCode === 'edit_lock_lost' ||
            ['edit_locked', 'forbidden', 'permission_revoked'].includes(e.code))
        ) {
          canWrite = false
          lock.markLostFromCommit(e)
          if (!wc.isDestroyed()) wc.send('note:lock', false)
        }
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
  endpoint('actions:post', actions.post, false)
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
    return {
      note,
      draft: restore,
      editable: canWrite && !!lock.lockId(),
      language: language(),
      dark: nativeTheme.shouldUseDarkColors,
    }
  })
  const requireLock = () => {
    const token = lock.lockId()
    if (!canWrite || !token) throw new UniworkDocError('edit_locked')
    return token
  }
  // Reviewing a conflict reads the current copy without acquiring a new
  // editing tenure, discarding a draft, or changing the renderer's state.
  endpoint('latest', () => client.get())
  endpoint('save', async (input: Parameters<typeof client.save>[0]) =>
    client.save(input, requireLock()),
  )
  endpoint('asset', async (input: string) => client.asset(input))
  endpoint('headerDetails', () => client.headerDetails())
  endpoint('membership', async () => client.membership())
  endpoint('mentions', async (input: { q: string; include: boolean }) =>
    client.mentions(input.q, input.include),
  )
  endpoint('upload', async (input: Parameters<typeof client.upload>[0]) => {
    requireLock()
    return client.upload(input)
  })
  wc.ipc.on('note:dirty', (e, value: unknown, body?: Draft) => {
    if (
      e.senderFrame !== wc.mainFrame ||
      e.senderFrame?.url !== entry ||
      typeof value !== 'boolean'
    )
      return
    dirty = value
    if (value && body && body.content?.type === 'doc' && typeof body.revision === 'string')
      draft = body
    if (!value) {
      draft = undefined
      recovery.delete(draftKey)
    }
  })
  win.on('close', (e) => {
    if (!dirty || allowClose) return
    e.preventDefault()
    if (prompting) return
    prompting = true
    const vi = language() === 'vi'
    void dialog
      .showMessageBox(win, {
        type: 'warning',
        message: vi ? 'Đóng và bỏ thay đổi chưa lưu?' : 'Close and discard unsaved changes?',
        buttons: vi ? ['Giữ lại', 'Bỏ thay đổi'] : ['Keep editing', 'Discard changes'],
        defaultId: 0,
        cancelId: 0,
      })
      .then(({ response }) => {
        if (response === 1 && !win.isDestroyed()) {
          recovery.delete(draftKey)
          allowClose = true
          win.close()
        }
      })
      .finally(() => {
        prompting = false
      })
  })
  win.on('focus', () => {
    if (current()) void lock.wake()
  })
  win.on('closed', () => {
    off()
    windows.delete(key)
    void lock.release().finally(() => lock.dispose())
  })
  windows.set(key, win)
  try {
    await win.loadURL(entry)
    check()
    win.show()
    return true
  } catch {
    if (!win.isDestroyed()) win.destroy()
    return false
  }
}
