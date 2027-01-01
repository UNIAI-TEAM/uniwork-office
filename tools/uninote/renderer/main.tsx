import React, { useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { initI18n, setLocale } from '@uniwork/core/i18n'
import { DocumentEditor } from '@uniwork/views/documents/document-editor'
import { NoteConflict } from './note-conflict'
import { NativePageHeader } from './page-header'
import { NoteDocumentActions } from './document-actions'
import { PageActionsContext } from './header-actions'
import { HeaderActionsSlotProvider } from '@uniwork/views/layout/header-actions-slot'
import { DocumentBar } from '@uniwork/views/documents/document-bar'
import { DocumentEditLockBanner } from '@uniwork/views/documents/document-edit-lock-banner'
import { readonlyKeys } from '@uniwork/views/documents/document-readonly-copy'
import { lostCopyKey } from '@uniwork/views/documents/edit-lock-copy'
import { Notice } from '@uniwork/views/common/notice'
import { Eye, TriangleAlert } from 'lucide-react'
import { useDocumentFullscreen } from '@uniwork/views/documents/document-fullscreen'
import { DocumentSaveIndicator } from '@uniwork/views/documents/document-save-indicator'
import { PageOutline } from '@uniwork/views/documents/page-outline'
import { FloatingPageToolbarHost } from '@uniwork/views/documents/page-toolbar/floating-page-toolbar'
import { usePageSaveRequest } from '@uniwork/views/documents/page-toolbar/use-page-save-request'
import { NavigationProvider } from '@uniwork/views/navigation'
import { useMediaQuery } from '@uniwork/ui/hooks/use-media-query'
import { Button } from '@uniwork/ui/components/ui/button'
import { useTranslation } from 'react-i18next'
import { pageState } from './page-state'
import '@uniwork/views/editor/styles/index.css'
import './style.css'

const bridge = window.uniNote
// The page is a tab: the back arrow keeps it open, unsaved words and all, and the shell
// brings Documents forward.
const libraryHref = '/documents'
const backToLibrary = (path = libraryHref) => {
  if (path === libraryHref) bridge.back()
  // a folder of the page's path
  else if (path.startsWith(libraryHref + '/')) bridge.back(path.slice(libraryHref.length + 1))
}
const navigation = {
  push: backToLibrary,
  replace: backToLibrary,
  back: backToLibrary,
  pathname: '/documents/note',
  searchParams: new URLSearchParams(),
  getShareableUrl: (path: string) => path,
}
const en = {
  title: 'Note title',
  discuss: 'Discussion',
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
}
const vi = {
  title: 'Tiêu đề ghi chú',
  discuss: 'Thảo luận',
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
}
initI18n()
const qc = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
})

// web's lock strip, from what the shell knows: the app cannot ask for the lock or take it over
function lockView(holder) {
  if (holder.kind === 'self') return { kind: 'selfElsewhere' }
  if (holder.kind === 'free') return { kind: 'unheld', lost: holder.lost }
  return {
    kind: 'other',
    holderName: holder.name ?? '',
    since: holder.since ?? '',
    offlineHoldUntil: null,
    canTakeOver: false,
    canRequest: false,
    request: null,
    rateLimitedMinutes: null,
    lost: null,
  }
}
function Note({
  initial,
  draft,
  editable: initialEditable,
  holder: initialHolder,
  mind,
  language,
  reload,
}) {
  const { t } = useTranslation()
  const [panel, setPanel] = useState(null)
  const [holder, setHolder] = useState(initialHolder ?? null)
  const editor = useRef(null)
  const titleInput = useRef(null)
  const [confirmedNote, setConfirmedNote] = useState(initial)
  const [grants, setGrants] = useState(0)
  const [icon, setIcon] = useState(draft && 'icon' in draft ? draft.icon : initial.header.icon)
  const [pageBody, setPageBody] = useState(null)
  const [reviewConflict, setReviewConflict] = useState(
    !!draft && draft.revision !== initial.revision,
  )
  const [serverRevision, setServerRevision] = useState(null)
  const fullscreen = useDocumentFullscreen()
  const inBar = useMediaQuery('(min-width: 1024px)')
  const floats = useMediaQuery('(max-width: 639px)')
  const labels = language === 'vi' ? vi : en
  const stale = !!draft && draft.revision !== initial.revision
  const [title, setTitle] = useState(draft?.title ?? initial.title),
    [toolbar, setToolbar] = useState(null),
    [message, setMessage] = useState('')
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  const local = useRef({
    title,
    icon,
    content: draft?.content ?? initial.content,
    revision: draft?.revision ?? initial.revision,
    sequence: draft ? 1 : 0,
    saved: 0,
    // the name, icon and words the server has, as this page last knew them
    savedTitle: initial.title,
    savedIcon: initial.header.icon,
    savedContent: initial.content,
    attempt: null as null | { sequence: number; key: string },
    // the facts page-state.ts reads
    held: initialEditable,
    closed: false,
    conflict: stale,
    reading: false,
    dropped: false,
    writing: false,
    failed: false,
    // pictures going up (saving waits), and those plus failed ones (still unsaved work)
    uploading: 0,
    unlanded: 0,
  })
  const now = () => {
    const s = local.current
    return pageState({ ...s, unsaved: s.sequence !== s.saved })
  }
  const set = (facts: Partial<typeof local.current>) => {
    Object.assign(local.current, facts)
    redraw()
  }
  const { mayType: editable, status } = now()
  const dirty = local.current.sequence !== local.current.saved
  const uploads = local.current.unlanded
  const timer = useRef(0)
  const saveHost = usePageSaveRequest(() => void flush())
  const enqueue = () => {
    clearTimeout(timer.current)
    // the web's pause after typing stops
    timer.current = window.setTimeout(() => void flush(), 2000)
  }
  function edit(patch) {
    const s = local.current
    set({ ...patch, sequence: s.sequence + 1, failed: false })
    bridge.dirty(true, { title: s.title, icon: s.icon, content: s.content, revision: s.revision })
    if (!s.conflict) enqueue()
  }
  async function flush() {
    const s = local.current
    if (!now().mayWrite) return
    const seq = s.sequence,
      sentTitle = s.title,
      sentIcon = s.icon
    if (s.attempt?.sequence !== seq) s.attempt = { sequence: seq, key: crypto.randomUUID() }
    set({ writing: true, failed: false })
    try {
      const result = await bridge.save({
        // The server refuses an empty title, which would stop the body from saving too.
        title: s.title.trim() || t('documents.detail.untitled'),
        icon: s.icon,
        content: s.content,
        revision: s.revision,
        key: s.attempt.key,
      })
      if (!result.ok) {
        // a lock that is gone ends writing only until it is back; the rest until the page says so
        if (result.error === 'conflict') {
          setServerRevision(result.currentRevision ?? null)
          setReviewConflict(true)
          set({ conflict: true })
        } else if (result.error === 'edit_lock_stale') {
          // the lock it was sent under was replaced: nothing is lost, the words go again
          s.attempt = null
          enqueue()
        } else if (['edit_lock_lost', 'edit_locked'].includes(result.error)) set({ held: false })
        else if (['forbidden', 'permission_revoked', 'session_expired'].includes(result.error))
          set({ closed: true })
        else set({ failed: true })
        return
      }
      s.revision = result.note.revision
      s.savedTitle = sentTitle
      s.savedIcon = sentIcon
      s.savedContent = result.note.content
      setConfirmedNote(result.note)
      s.saved = seq
      s.attempt = null
      const held = { title: s.title, icon: s.icon, content: s.content, revision: s.revision }
      if (s.sequence === seq) {
        // still unsaved work while a picture is not in: what is kept is on the new revision
        if (s.unlanded) bridge.dirty(true, held)
        else bridge.dirty(false)
      } else {
        bridge.dirty(true, held)
        enqueue()
      }
    } catch {
      set({ failed: true })
    } finally {
      set({ writing: false })
    }
  }
  // "save and leave": waits out the write and the pictures in flight, as the web does
  async function saveForLeaving() {
    const s = local.current
    s.dropped = false
    for (;;) {
      // a picture that failed is only on this page (with its own try again and drop): stay
      if (s.sequence === s.saved && !s.uploading) return !s.unlanded
      if (!now().mayType) return false
      if (s.writing || s.uploading) await new Promise((r) => setTimeout(r, 100))
      else {
        const before = s.saved
        await flush()
        if (s.saved === before) return false
      }
    }
  }
  const leaving = useRef(saveForLeaving)
  leaving.current = saveForLeaving
  useEffect(() => bridge.onFlush?.(() => leaving.current()), [])
  // renamed in Documents: the page takes the name and the revision that came with it
  async function takeRename(fresh) {
    const s = local.current
    // a write on its way first: its answer is what this read is compared with
    while (s.writing) await new Promise((r) => setTimeout(r, 100))
    const older = BigInt(fresh.revision) - BigInt(s.revision)
    const theirIcon = fresh.header.icon
    const iconMoved = theirIcon !== s.savedIcon
    if (s.conflict || s.reading || older < 0n) return
    if (!older && fresh.title === s.savedTitle && !iconMoved) return
    // nothing of its own: the page is read again, whole
    if (s.sequence === s.saved && !s.unlanded) return readAgain()
    const typed = s.title !== s.savedTitle && s.title !== fresh.title
    const iconTouched = s.icon !== s.savedIcon
    const picked = iconTouched && iconMoved && s.icon !== theirIcon
    // a name or icon chosen here, or words that moved too, are somebody's: the reader chooses
    if (typed || picked || JSON.stringify(fresh.content) !== JSON.stringify(s.savedContent)) {
      setServerRevision(fresh.revision)
      setReviewConflict(true)
      return set({ conflict: true })
    }
    const nextIcon = iconTouched ? s.icon : theirIcon
    setTitle(fresh.title)
    setIcon(nextIcon)
    setConfirmedNote(fresh)
    set({
      title: fresh.title,
      savedTitle: fresh.title,
      icon: nextIcon,
      savedIcon: theirIcon,
      revision: fresh.revision,
      attempt: null,
    })
    bridge.dirty(true, { title: s.title, icon: s.icon, content: s.content, revision: s.revision })
    enqueue()
  }
  const renamed = useRef(takeRename)
  renamed.current = takeRename
  useEffect(() => bridge.onRenamed?.((fresh) => void renamed.current(fresh)), [])
  // a draft put back is work nobody saved: it does not wait for the next key
  useEffect(() => {
    if (now().mayWrite) enqueue()
  }, [])
  useEffect(() => {
    // a picture landing is not the person going on: only what they do themselves is
    const goOn = () => (local.current.dropped = false)
    const acts = ['keydown', 'pointerdown', 'beforeinput', 'paste', 'drop']
    for (const act of acts) window.addEventListener(act, goOn, true)
    const off = bridge.onHold?.((hold: boolean) => {
      const s = local.current
      s.dropped = hold
      if (hold) clearTimeout(timer.current)
      else if (s.sequence !== s.saved) enqueue()
    })
    return () => {
      off?.()
      for (const act of acts) window.removeEventListener(act, goOn, true)
    }
  }, [])
  useEffect(() => {
    const off = bridge.onLock((held: boolean, next) => {
      setHolder(next ?? null)
      set(held ? { held, failed: false } : { held })
      // the right is back, however it came: the words waiting here are written
      if (held && local.current.sequence !== local.current.saved) enqueue()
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
  useEffect(() => {
    document.title = title || t('documents.detail.untitled')
  }, [title, t])
  const phase = {
    pending: 'debouncing',
    saving: 'saving',
    failure: 'error',
    saved: local.current.saved ? 'saved' : 'idle',
    conflict: 'conflict',
    lock: 'error',
  }[status]
  // what web's bar draws beside the title's row: "Hỏi Mind", comments, star
  const pageActions = useMemo(
    () => ({
      askMind: mind ? () => bridge.askMind() : undefined,
      discussLabel: labels.discuss,
      discuss: () => setPanel('discussion'),
      starred: () => bridge.star(),
      setStar: (on: boolean) => bridge.setStar(on),
    }),
    [mind, labels],
  )
  // a conflict without the lock says both: the conflict in the bar, the lock here
  const recovery = status === 'lock' || (status === 'conflict' && !local.current.held)
  const indicator = (
    <DocumentSaveIndicator
      state={{ phase, dirty, acked: { updated_at: confirmedNote.header.updatedAt } }}
      readonly={!editable && !dirty}
      pendingUploads={uploads}
      compact
      onResolveConflict={() => setReviewConflict(true)}
      canComment={confirmedNote.actions?.level === 'comment'}
      onRetry={editable ? () => void flush() : undefined}
    />
  )
  // What a read brings replaces this editor, so nothing is taken in or written while one is on
  // its way. Only a read that failed gives the editor back its right.
  const readAgain = async () => {
    clearTimeout(timer.current)
    set({ reading: true })
    if (await reload()) return
    set({ reading: false })
    if (local.current.sequence !== local.current.saved) enqueue()
  }
  // may not edit at all, or may but somebody (or my other window) holds the page
  const mayNotEdit = initial.editable === false
  const takeBack = async () => {
    try {
      if (!(await bridge.editHere())) return
      const s = local.current
      // only a page with nothing of its own is read again
      if (s.sequence === s.saved && !s.unlanded) return await readAgain()
      // Work nobody saved stays in this editor. The save carries the revision it was written
      // on, so a page that moved meanwhile answers with the conflict flow.
      setHolder(null)
      set({ held: true, closed: false, failed: false })
      await flush()
    } catch {
      set({ held: false })
    }
  }
  return (
    <PageActionsContext.Provider value={pageActions}>
      <HeaderActionsSlotProvider drawn={!fullscreen.on}>
        <article className="flex h-dvh min-w-0 flex-col overflow-hidden bg-background text-foreground">
          <DocumentBar
            wsId={initial.workspaceId}
            doc={{ ...initial, kind: 'page' }}
            title={title}
            libraryHref={libraryHref}
            documentHref={(id) => libraryHref + '/' + id}
            detailsOpen={panel === 'details'}
            onDetails={() => setPanel('details')}
            saveState={indicator}
            canEdit={editable}
            fullscreen={fullscreen}
            menu={
              <NoteDocumentActions
                key={initial.id}
                host={bridge.actions}
                initialDetails={confirmedNote.actions}
                language={language}
                onGranted={() => setGrants((n) => n + 1)}
                panel={panel}
                onPanel={setPanel}
              />
            }
            center={
              editable && inBar && !fullscreen.on ? (
                <div ref={setToolbar} className="flex min-w-0 flex-1 justify-center" />
              ) : null
            }
          />
          {mayNotEdit && !fullscreen.on && (
            <Notice tone="info" icon={Eye} className="hidden sm:flex">
              {t(readonlyKeys(confirmedNote.actions?.level === 'comment').description)}
            </Notice>
          )}
          {/* who has it could not be read: web's strip has no words for that, only the loss */}
          {!mayNotEdit && holder?.kind === 'unknown' && (
            <Notice tone="warning" icon={TriangleAlert}>
              {t(lostCopyKey(holder.lost.reason), {
                name: holder.lost.byName || t('documents.editLock.lostSomeone'),
              })}
            </Notice>
          )}
          {!mayNotEdit && holder && holder.kind !== 'unknown' && (
            <DocumentEditLockBanner
              view={lockView(holder)}
              onTakeOver={() => {}}
              onRequest={() => {}}
              onCancelRequest={() => {}}
              onEditHere={() => void takeBack()}
              onEditNow={() => void takeBack()}
            />
          )}
          {recovery && (
            <div role="alert" className="flex items-center gap-2 px-4 py-2 text-body text-warning">
              {labels.lock}
              <button
                onClick={() => {
                  if (!(dirty || uploads) || window.confirm(labels.discard)) void readAgain()
                }}
              >
                {labels.reload}
              </button>
            </div>
          )}
          {editable &&
            !fullscreen.on &&
            !inBar &&
            (floats ? (
              <FloatingPageToolbarHost hostRef={setToolbar} editorRoot={pageBody} />
            ) : (
              <div ref={setToolbar} className="sticky top-0 z-10 shrink-0 empty:hidden" />
            ))}
          <div
            role="region"
            tabIndex={0}
            aria-label={t('documents.page_ui.scroll_region')}
            className="@container/page min-h-0 min-w-0 flex-1 overflow-y-auto bg-background px-4 pt-12 pb-32 md:pt-16"
          >
            <div className="sticky top-0 hidden h-0 xl:@min-[76rem]/page:block">
              <div className="absolute top-24 left-0 w-48">
                <PageOutline editorRoot={pageBody} />
              </div>
            </div>
            <section ref={saveHost} className="mx-auto w-full min-w-0 max-w-3xl">
              <NativePageHeader
                note={confirmedNote}
                titleRef={titleInput}
                title={title}
                icon={icon}
                editable={editable}
                accessEpoch={grants}
                onRequestSave={() => void flush()}
                onFocusBody={() => editor.current?.focus('start')}
                onChange={(patch) => {
                  if (patch.title !== undefined) setTitle(patch.title)
                  if (patch.icon !== undefined) setIcon(patch.icon)
                  edit(patch)
                }}
              />
              {message && <p role="alert">{message}</p>}
              <div ref={setPageBody}>
                <DocumentEditor
                  ref={editor}
                  key={initial.id}
                  wsId={initial.workspaceId}
                  documentId={initial.id}
                  initialContent={draft?.content ?? initial.content}
                  content={initial.content}
                  contentRevision={initial.revision}
                  dirty={dirty}
                  editable={editable}
                  toolbarHost={toolbar}
                  onFocusTitle={() => {
                    const el = titleInput.current
                    if (el) {
                      el.focus()
                      el.setSelectionRange(el.value.length, el.value.length)
                    }
                  }}
                  onChange={(content) => edit({ content })}
                  onContentError={() => {
                    set({ closed: true })
                    setMessage(labels.loadFail)
                  }}
                  onPendingUploadsChange={({ uploading, failed }) => {
                    set({ uploading, unlanded: uploading + failed })
                    const s = local.current
                    bridge.dirty(s.unlanded > 0 || s.sequence !== s.saved)
                    if (!uploading) enqueue()
                  }}
                  onUploadAsset={async (file, id) =>
                    bridge.upload({
                      bytes: await file.arrayBuffer(),
                      name: file.name,
                      mime: file.type,
                      id,
                    })
                  }
                />
              </div>
              {editable && (
                <Button
                  type="button"
                  variant="ghost"
                  tabIndex={-1}
                  className="mt-4 h-32 w-full cursor-text hover:bg-transparent"
                  aria-label={t('documents.page_ui.focus_end')}
                  onClick={() => editor.current?.focus('end')}
                />
              )}
            </section>
          </div>
          {reviewConflict && status === 'conflict' && (
            <NoteConflict
              mine={local.current.revision}
              theirs={serverRevision}
              close={() => setReviewConflict(false)}
              reload={readAgain}
              reading={local.current.reading}
              keep={(revision) => {
                // the read on its way replaces this editor, and what is kept here with it
                if (local.current.reading) return
                setReviewConflict(false)
                // the choice stands even while the lock is away: it is written when that is back
                Object.assign(local.current, { revision, attempt: null, conflict: false })
                edit({})
                void flush()
              }}
            />
          )}
        </article>
      </HeaderActionsSlotProvider>
    </PageActionsContext.Provider>
  )
}
function App() {
  const [opened, setOpened] = useState(null),
    [failed, setFailed] = useState(false),
    [epoch, setEpoch] = useState(0)
  const loading = useRef<Promise<boolean> | null>(null)
  async function read() {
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
      return true
    } catch {
      setFailed(true)
      return false
    }
  }
  // one read at a time: a call while one runs gets the same answer
  const load = () => (loading.current ??= read().finally(() => (loading.current = null)))
  useEffect(() => {
    void load()
  }, [])
  // a tab outlives a change of the app language
  useEffect(
    () =>
      bridge.onLanguage?.((language) => {
        document.documentElement.lang = language
        void setLocale(language === 'vi' ? 'vi' : 'en').then(() =>
          setOpened((o) => o && { ...o, language }),
        )
      }),
    [],
  )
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
        holder={opened.holder}
        mind={opened.mind}
        language={opened.language}
        reload={load}
      />
    </>
  )
}
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={qc}>
    <NavigationProvider value={navigation}>
      <App />
    </NavigationProvider>
  </QueryClientProvider>,
)
