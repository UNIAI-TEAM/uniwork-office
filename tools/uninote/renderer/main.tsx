import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { initI18n, setLocale } from '@uniwork/core/i18n'
import { DocumentEditor } from '@uniwork/views/documents/document-editor'
import './style.css'

const bridge = window.uniNote
const en = {
  title: 'Note title',
  loading: 'Opening note…',
  loadFail: 'Could not open this note.',
  retry: 'Try again',
  save: 'Save',
  saved: 'Saved',
  pending: 'Unsaved changes',
  saving: 'Saving…',
  view: 'Read only',
  conflict: 'A newer version exists. Your changes are still here.',
  failure: 'Could not save. Your changes are still here.',
  lock: 'Editing is no longer available. Your changes are still here.',
  reload: 'Load server version',
  discard: 'Discard your local changes and load the server version?',
  image: 'Could not insert the image.',
}
const vi = {
  title: 'Tiêu đề ghi chú',
  loading: 'Đang mở ghi chú…',
  loadFail: 'Không mở được ghi chú.',
  retry: 'Thử lại',
  save: 'Lưu',
  saved: 'Đã lưu',
  pending: 'Chưa lưu',
  saving: 'Đang lưu…',
  view: 'Chỉ xem',
  conflict: 'Đã có bản mới hơn. Thay đổi của bạn vẫn còn ở đây.',
  failure: 'Chưa lưu được. Thay đổi của bạn vẫn còn ở đây.',
  lock: 'Bạn không còn quyền sửa lúc này. Thay đổi của bạn vẫn còn ở đây.',
  reload: 'Tải bản trên máy chủ',
  discard: 'Bỏ thay đổi đang có ở đây và tải bản trên máy chủ?',
  image: 'Không chèn được ảnh.',
}
initI18n()
const qc = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
})

function Note({ initial, draft, editable: initialEditable, language, reload }) {
  const labels = language === 'vi' ? vi : en
  const stale = !!draft && draft.revision !== initial.revision
  const [title, setTitle] = useState(draft?.title ?? initial.title),
    [editable, setEditable] = useState(initialEditable && !stale)
  const [status, setStatus] = useState(
      stale ? 'conflict' : draft ? (initialEditable ? 'pending' : 'lock') : 'saved',
    ),
    [toolbar, setToolbar] = useState(null),
    [uploads, setUploads] = useState(0)
  const [message, setMessage] = useState(''),
    [dirty, setDirty] = useState(!!draft)
  const local = useRef({
    title,
    content: draft?.content ?? initial.content,
    revision: draft?.revision ?? initial.revision,
    sequence: draft ? 1 : 0,
    saved: 0,
    writing: false,
    attempt: null as null | { sequence: number; key: string },
    allowed: initialEditable && !stale,
    uploads: 0,
    blocked: stale,
  })
  const timer = useRef(0)
  const enqueue = () => {
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void flush(), 650)
  }
  function edit(patch) {
    const s = local.current
    Object.assign(s, patch)
    s.sequence++
    setDirty(true)
    bridge.dirty(true, { title: s.title, content: s.content, revision: s.revision })
    if (!s.blocked) {
      setStatus('pending')
      enqueue()
    }
  }
  async function flush() {
    const s = local.current
    if (s.writing || !s.allowed || s.blocked || s.uploads || s.sequence === s.saved) return
    const seq = s.sequence
    if (s.attempt?.sequence !== seq) s.attempt = { sequence: seq, key: crypto.randomUUID() }
    s.writing = true
    setStatus('saving')
    try {
      const result = await bridge.save({
        title: s.title,
        content: s.content,
        revision: s.revision,
        key: s.attempt.key,
      })
      if (!result.ok) {
        s.blocked = [
          'conflict',
          'edit_lock_lost',
          'edit_locked',
          'forbidden',
          'permission_revoked',
          'session_expired',
        ].includes(result.error)
        if (s.blocked) {
          s.allowed = false
          setEditable(false)
        }
        setStatus(result.error === 'conflict' ? 'conflict' : s.blocked ? 'lock' : 'failure')
        return
      }
      s.revision = result.note.revision
      s.saved = seq
      s.attempt = null
      if (s.sequence === seq) {
        setStatus('saved')
        setDirty(false)
        bridge.dirty(s.uploads > 0)
      } else {
        bridge.dirty(true, { title: s.title, content: s.content, revision: s.revision })
        setStatus('pending')
        enqueue()
      }
    } catch {
      setStatus('failure')
    } finally {
      s.writing = false
    }
  }
  useEffect(() => {
    const off = bridge.onLock((held: boolean) => {
      const allowed = held && !local.current.blocked
      local.current.allowed = allowed
      setEditable(allowed)
      if (!allowed && local.current.sequence !== local.current.saved) setStatus('lock')
    })
    const keys = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        void flush()
      }
    }
    window.addEventListener('keydown', keys)
    return () => {
      off()
      clearTimeout(timer.current)
      window.removeEventListener('keydown', keys)
    }
  }, [])
  return (
    <article className="native-note">
      <header>
        <h1>UniNote</h1>
        <span role="status">{!editable && !dirty ? labels.view : labels[status]}</span>
        {status === 'conflict' || status === 'lock' ? (
          <button
            onClick={() => {
              if (!dirty || window.confirm(labels.discard)) reload()
            }}
          >
            {labels.reload}
          </button>
        ) : (
          <button
            onClick={() => void flush()}
            disabled={!dirty || !editable || !!uploads || status === 'saving'}
          >
            {labels.save}
          </button>
        )}
      </header>
      <div className="note-toolbar" ref={setToolbar} />
      <section>
        <input
          className="note-title"
          aria-label={labels.title}
          value={title}
          readOnly={!editable}
          onChange={(e) => {
            setTitle(e.target.value)
            edit({ title: e.target.value })
          }}
        />
        {message && <p role="alert">{message}</p>}
        <DocumentEditor
          key={initial.id}
          wsId={initial.workspaceId}
          documentId={initial.id}
          initialContent={draft?.content ?? initial.content}
          content={initial.content}
          contentRevision={initial.revision}
          dirty={dirty}
          editable={editable}
          toolbarHost={toolbar}
          onChange={(content) => edit({ content })}
          onAssetError={() => setMessage(labels.image)}
          onContentError={() => {
            local.current.allowed = false
            setEditable(false)
            setMessage(labels.loadFail)
          }}
          onPendingUploadsChange={(count) => {
            const s = local.current
            s.uploads = count
            setUploads(count)
            bridge.dirty(count > 0 || s.sequence !== s.saved)
            if (!count) enqueue()
          }}
          onUploadAsset={async (file, id) =>
            bridge.upload({ bytes: await file.arrayBuffer(), name: file.name, mime: file.type, id })
          }
        />
      </section>
    </article>
  )
}
function App() {
  const [opened, setOpened] = useState(null),
    [failed, setFailed] = useState(false),
    [epoch, setEpoch] = useState(0)
  async function load() {
    setFailed(false)
    try {
      const r = await bridge.load()
      if (!r.ok) throw Error(r.error)
      document.documentElement.lang = r.language === 'vi' ? 'vi' : 'en'
      document.documentElement.classList.toggle('dark', r.dark)
      await setLocale(document.documentElement.lang === 'vi' ? 'vi' : 'en')
      setOpened(r)
      setEpoch((n) => n + 1)
      bridge.dirty(!!r.draft, r.draft)
    } catch {
      setFailed(true)
    }
  }
  useEffect(() => {
    void load()
  }, [])
  if (failed && !opened)
    return (
      <div role="alert">
        {vi.loadFail} <button onClick={() => void load()}>{vi.retry}</button>
      </div>
    )
  if (!opened) return <div role="status">{vi.loading}</div>
  return (
    <>
      {failed && <div role="alert">{opened.language === 'vi' ? vi.loadFail : en.loadFail}</div>}
      <Note
        key={epoch}
        initial={opened.note}
        draft={opened.draft}
        editable={opened.editable}
        language={opened.language}
        reload={load}
      />
    </>
  )
}
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={qc}>
    <App />
  </QueryClientProvider>,
)
