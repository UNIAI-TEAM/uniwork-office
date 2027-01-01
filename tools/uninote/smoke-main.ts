import { app, BrowserWindow } from 'electron'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createUniworkDocsClient } from '../../apps/shell/src/main/uniwork-docs/client'
import {
  noteIsDirty,
  openNativeNote,
  requestNoteClose,
  type NoteHost,
} from '../../apps/shell/src/main/uninote/view'
const ref = { documentId: 'page1', workspaceId: 'ws1' }
const run = process.env.UNINOTE_SMOKE_RUN
if (!run) throw Error('Missing test profile directory')
for (const key of [
  'home',
  'appData',
  'userData',
  'sessionData',
  'temp',
  'desktop',
  'documents',
  'downloads',
  'logs',
  'crashDumps',
] as const) {
  const dir = join(run, 'os', key)
  mkdirSync(dir, { recursive: true })
  app.setPath(key, dir)
}
app.setAppLogsPath(app.getPath('logs'))
// the shell puts a page in a tab; here each page view gets a bare window of its own
const windows = new Map<number, { win: BrowserWindow; docKey: string }>()
const noteHost: NoteHost = {
  show: (docKey) => [...windows.values()].some((w) => w.docKey === docKey),
  open: (view, { docKey }) => {
    const win = new BrowserWindow({ width: 1050, height: 780 })
    const wc = view.webContents
    const id = wc.id
    win.contentView.addChildView(view)
    const layout = () => {
      const { width, height } = win.getContentBounds()
      view.setBounds({ x: 0, y: 0, width, height })
    }
    win.on('resize', layout)
    layout()
    let allowed = false
    win.on('close', (event) => {
      if (allowed || !noteIsDirty(id)) return
      event.preventDefault()
      void requestNoteClose(wc, win, () => {}).then((yes) => {
        if (!yes) return
        allowed = true
        win.close()
      })
    })
    win.on('closed', () => {
      windows.delete(id)
      if (!wc.isDestroyed()) wc.close()
    })
    windows.set(id, { win, docKey })
  },
  drop: (id) => windows.get(id)?.win.destroy(),
  retitle: (id, title) => windows.get(id)?.win.setTitle(title),
  goToDocuments: () => {},
  canAskMind: async () => false,
  askMind: () => {},
  starred: async () => false,
  setStar: async () => true,
  holdLock: (_key, lock) => () => void lock.release().finally(() => lock.dispose()),
}
const state = {
  doc: {
    id: 'page1',
    workspace_id: 'ws1',
    kind: 'page',
    title: 'New note',
    revision: '1',
    my_level: 'edit',
    content: { type: 'doc', content: [{ type: 'paragraph' }] },
  },
  mode: 'edit',
  created: false,
  bytes: new Uint8Array(),
  mentions: 0,
  open: () => openNativeNote(ref, () => 'en', noteHost),
}
Object.assign(globalThis, { fixture: state })
globalThis.fetch = async (url, init) => {
  const u = new URL(String(url)),
    m = init?.method
  if (u.origin !== 'https://mock.invalid') throw Error('unexpected network')
  if (u.pathname === '/api/v1/workspaces/ws1/documents' && m === 'POST') {
    const body = JSON.parse(String(init.body))
    if (body.kind !== 'page' || body.title !== 'New note')
      return new Response(null, { status: 400 })
    state.created = true
    return Response.json({ document: state.doc })
  }
  if (!state.created) return new Response(null, { status: 404 })
  if (u.pathname.endsWith('/mention-candidates')) {
    state.mentions++
    return Response.json({
      candidates: [
        { user_id: '01J8X4A0000000000000000002', display_name: 'Lan Nguyen', can_view: true },
      ],
    })
  }
  if (u.pathname.endsWith('/assets') && m === 'POST') {
    const file = init.body.get('file')
    state.bytes = new Uint8Array(await file.arrayBuffer())
    return Response.json({
      id: '01J8X4A0000000000000000001',
      document_id: 'page1',
      width: 1,
      height: 1,
    })
  }
  if (u.pathname.endsWith('/assets/01J8X4A0000000000000000001') && m === 'GET')
    return new Response(state.bytes, { headers: { 'Content-Type': 'image/png' } })
  if (u.pathname.endsWith('/me')) return Response.json({ membership: { role: 'member' } })
  if (u.pathname.endsWith('/edit-lock') && m === 'POST') {
    if (state.mode === 'locked')
      return Response.json({ error: { code: 'document_locked' } }, { status: 423 })
    return Response.json({
      lock_id: 'lock1',
      document_id: 'page1',
      holder_id: 'u',
      acquired_at: 'now',
      expires_at: 'later',
      server_time: 'now',
    })
  }
  if (u.pathname.endsWith('/edit-lock/lock1') && m === 'DELETE')
    return new Response(null, { status: 204 })
  if (u.pathname === '/api/v1/documents/page1') {
    if (m === 'PATCH') {
      if (state.mode === 'offline') return new Response(null, { status: 503 })
      const b = JSON.parse(String(init?.body))
      if (state.mode === 'conflict' || b.revision !== state.doc.revision)
        return Response.json({ error: { code: 'revision_conflict' } }, { status: 409 })
      if (b.edit_lock_id !== 'lock1') return new Response(null, { status: 403 })
      state.doc = {
        ...state.doc,
        title: b.title,
        ...(typeof b.icon === 'string' ? { icon: b.icon } : {}),
        content: b.content,
        revision: String(BigInt(state.doc.revision) + 1n),
      }
    }
    return Response.json({
      document: { ...state.doc, my_level: state.mode === 'view' ? 'view' : 'edit' },
    })
  }
  return new Response(null, { status: 404 })
}
app.on('window-all-closed', () => {})
void app.whenReady().then(async () => {
  const host = new BrowserWindow({ show: false })
  await host.loadURL('about:blank')
  Object.assign(globalThis, { host })
  const api = createUniworkDocsClient({
    apiOrigin: 'https://mock.invalid',
    authorized: (fn) => fn('test'),
    isSignedIn: () => true,
  })
  const created = await api.createPage({
    workspaceId: 'ws1',
    title: 'New note',
    idempotencyKey: 'create-1',
  })
  if (
    !(await openNativeNote(
      { workspaceId: created.workspaceId, documentId: created.id },
      () => 'en',
      noteHost,
    ))
  )
    throw Error('Failed to open new page')
})
