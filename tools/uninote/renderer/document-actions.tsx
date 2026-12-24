import React, { useEffect, useId, useRef, useState } from 'react'
import { Ellipsis, History, MessageSquare, PanelRight, Users } from 'lucide-react'
import { Button } from '@uniwork/ui/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@uniwork/ui/components/ui/dropdown-menu'
import { HeaderActionsMenuItems } from '@uniwork/views/layout/header-actions-slot'
import { useTranslation } from 'react-i18next'
import type { createNoteActions } from '../../../apps/shell/src/main/uninote/document-actions'
import './document-actions.css'

type Actions = ReturnType<typeof createNoteActions>
export type NoteActionsHost = Omit<Actions, 'invite'> & {
  invite(query: string, person: string): Promise<string>
}
type Result<K extends keyof Actions> = Awaited<ReturnType<Actions[K]>>
type Panel = 'details' | 'access' | 'discussion' | 'history'
const en = {
  details: 'Details',
  access: 'Share',
  discussion: 'Discussion',
  history: 'Version history',
  close: 'Close',
  wait: 'Loading…',
  error: 'Could not complete this action. Check your connection and access.',
  retry: 'Refresh',
  revision: 'Revision',
  folder: 'Folder',
  created: 'Created',
  version: 'Version',
  level: 'Your access',
  scope: 'Visibility',
  restricted: 'Restricted',
  empty: 'Nothing to show yet.',
  post: 'Post',
  body: 'Write a discussion post',
  more: 'Show more',
  person: 'Find a person by name or email',
  search: 'Find people',
  invite: 'Grant view access',
  granted: 'Access confirmed.',
  posted: 'Post confirmed.',
  workspace: 'Workspace',
  grants: 'Direct grants',
  reply: 'Reply',
  choose: 'Choose a person',
  view: 'View',
  comment: 'Comment',
  edit: 'Edit',
  manage: 'Manage',
}
const vi: typeof en = {
  details: 'Chi tiết',
  access: 'Chia sẻ',
  discussion: 'Thảo luận',
  history: 'Lịch sử phiên bản',
  close: 'Đóng',
  wait: 'Đang tải…',
  error: 'Không thể hoàn tất. Hãy kiểm tra kết nối và quyền truy cập.',
  retry: 'Làm mới',
  revision: 'Lần sửa',
  folder: 'Thư mục',
  created: 'Ngày tạo',
  version: 'Phiên bản',
  level: 'Quyền của bạn',
  scope: 'Phạm vi',
  restricted: 'Hạn chế',
  empty: 'Chưa có mục nào.',
  post: 'Đăng',
  body: 'Viết bài thảo luận',
  more: 'Xem thêm',
  person: 'Tìm người theo tên hoặc email',
  search: 'Tìm người',
  invite: 'Cấp quyền xem',
  granted: 'Đã xác nhận quyền truy cập.',
  posted: 'Đã xác nhận bài đăng.',
  workspace: 'Không gian làm việc',
  grants: 'Quyền cấp trực tiếp',
  reply: 'Trả lời',
  choose: 'Chọn người',
  view: 'Xem',
  comment: 'Bình luận',
  edit: 'Chỉnh sửa',
  manage: 'Quản lý',
}

export function NoteDocumentActions({
  host,
  language,
  initialDetails,
  onGranted,
}: {
  host: NoteActionsHost
  language: string
  initialDetails?: Result<'details'>
  onGranted?: () => void
}) {
  const l = language === 'vi' ? vi : en
  const { t } = useTranslation()
  const [d, setD] = useState(initialDetails),
    [p, panel] = useState<Panel | null>(null)
  const [capsError, capFail] = useState(false),
    [attempt, retry] = useState(0)
  const dlg = useRef<HTMLDialogElement>(null),
    heading = useId()
  useEffect(() => {
    if (initialDetails) {
      setD(initialDetails)
      return
    }
    let live = true
    capFail(false)
    host.details().then(
      (x) => {
        if (live) setD(x)
      },
      () => {
        if (live) capFail(true)
      },
    )
    return () => {
      live = false
    }
  }, [host, initialDetails, attempt])
  useEffect(() => {
    if (p && !dlg.current?.open) dlg.current?.showModal()
  }, [p])
  if (!d)
    return capsError ? (
      <button type="button" onClick={() => retry((n) => n + 1)}>
        {l.details} · {l.retry}
      </button>
    ) : null
  return (
    <div className="note-document-actions">
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={l.discussion}
        title={l.discussion}
        aria-haspopup="dialog"
        onClick={() => panel('discussion')}
      >
        <MessageSquare aria-hidden />
      </Button>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={l.details}
        title={l.details}
        className="hidden lg:inline-flex"
        aria-haspopup="dialog"
        onClick={() => panel('details')}
      >
        <PanelRight aria-hidden />
      </Button>
      {d.share && (
        <Button
          size="sm"
          aria-label={l.access}
          title={l.access}
          className="max-sm:size-8 max-sm:px-0"
          aria-haspopup="dialog"
          onClick={() => panel('access')}
        >
          <Users aria-hidden />
          <span className="max-sm:sr-only">{l.access}</span>
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button size="icon-sm" variant="ghost" aria-label={t('documents.actions.menu_label')} />
          }
        >
          <Ellipsis aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem className="lg:hidden" onClick={() => panel('details')}>
            <PanelRight aria-hidden />
            {l.details}
          </DropdownMenuItem>
          <HeaderActionsMenuItems />
          <DropdownMenuItem onClick={() => panel('history')}>
            <History aria-hidden />
            {l.history}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <dialog ref={dlg} aria-labelledby={heading} onClose={() => panel(null)}>
        {p && (
          <>
            <header>
              <h2 id={heading}>{l[p]}</h2>
              <form method="dialog">
                <button autoFocus>{l.close}</button>
              </form>
            </header>
            <ActionPanel key={p} p={p} host={host} l={l} onDetails={setD} onGranted={onGranted} />
          </>
        )}
      </dialog>
    </div>
  )
}

function ActionPanel({
  p,
  host,
  l,
  onDetails,
  onGranted,
}: {
  p: Panel
  host: NoteActionsHost
  l: typeof en
  onDetails: (d: Result<'details'>) => void
  onGranted?: () => void
}) {
  const { t, i18n } = useTranslation()
  const [details, detail] = useState<Result<'details'>>(),
    [access, acl] = useState<Result<'access'>>()
  const [posts, discussion] = useState<Result<'discussion'>['items']>(),
    [versions, history] = useState<Result<'history'>>()
  const [people, found] = useState<Result<'people'>>(),
    [person, select] = useState(''),
    [q, query] = useState(''),
    [body, draft] = useState('')
  const [busy, wait] = useState(false),
    [error, fail] = useState(false),
    [notice, tell] = useState('')
  const live = useRef(true),
    flight = useRef(false)
  const level = (v: string | null) =>
    v && ['view', 'comment', 'edit', 'manage'].includes(v)
      ? l[v as 'view' | 'comment' | 'edit' | 'manage']
      : v
  const date = (v: string | null) => {
    const d = v ? new Date(v) : null
    return d && !Number.isNaN(d.getTime()) ? d.toLocaleString(i18n.language) : v
  }
  const scope = (v: string | null) =>
    v === 'restricted'
      ? l.restricted
      : v === 'workspace'
        ? t('documents.share.visibility_workspace')
        : v
  async function run(fn: () => Promise<void>) {
    if (flight.current) return
    flight.current = true
    wait(true)
    fail(false)
    tell('')
    try {
      await fn()
    } catch {
      if (live.current) fail(true)
    } finally {
      flight.current = false
      if (live.current) wait(false)
    }
  }
  async function load() {
    if (p === 'history') {
      history(await host.history())
      return
    }
    let d: Result<'details'>
    if (p === 'access') {
      const a = await host.access()
      acl(a)
      d = a.details
    } else if (p === 'discussion') {
      const r = await host.discussion()
      discussion(r.items)
      d = r.details
    } else d = await host.details()
    if (live.current) {
      detail(d)
      onDetails(d)
    }
  }
  useEffect(() => {
    live.current = true
    void run(load)
    return () => {
      live.current = false
    }
  }, [host, p])
  const rows = details && [
    [l.revision, details.revision],
    [l.level, level(details.level)],
    [l.scope, scope(details.visibility)],
    [l.folder, details.folder],
    [l.created, date(details.created)],
    [l.version, details.version],
  ]
  return (
    <section aria-busy={busy}>
      {busy && <p role="status">{l.wait}</p>}
      {error && <p role="alert">{l.error}</p>}
      {notice && <p role="status">{notice}</p>}
      {p === 'details' && details && (
        <>
          <strong>{details.title}</strong>
          <dl>
            {rows
              ?.filter(([, v]) => v != null)
              .map(([k, v]) => (
                <React.Fragment key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </React.Fragment>
              ))}
          </dl>
        </>
      )}
      {p === 'history' && versions && (
        <>
          {versions.items.length ? (
            <ol>
              {versions.items.map((v) => (
                <li key={v.number}>
                  {l.version} {v.number}
                  {v.label && ' · ' + v.label} <time dateTime={v.created}>{date(v.created)}</time>
                </li>
              ))}
            </ol>
          ) : (
            <p>{l.empty}</p>
          )}
          {versions.next && (
            <button
              disabled={busy}
              type="button"
              onClick={() =>
                void run(async () => {
                  const n = await host.history(versions.next!)
                  history({ ...n, items: [...versions.items, ...n.items] })
                })
              }
            >
              {l.more}
            </button>
          )}
        </>
      )}
      {p === 'discussion' && posts && (
        <>
          {posts.length ? (
            <ul>
              {posts.map((c) => (
                <li key={c.id}>
                  {c.parent && <small>{l.reply} · </small>}
                  {c.author && <strong>{c.author}: </strong>}
                  {c.body}
                </li>
              ))}
            </ul>
          ) : (
            <p>{l.empty}</p>
          )}
          {details?.post && (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void run(async () => {
                  await host.post(body)
                  draft('')
                  tell(l.posted)
                  discussion((await host.discussion()).items)
                })
              }}
            >
              <label>
                {l.body}
                <textarea
                  maxLength={4000}
                  disabled={busy}
                  value={body}
                  onChange={(e) => draft(e.target.value)}
                />
              </label>
              <button disabled={busy || !body.trim()}>{l.post}</button>
            </form>
          )}
        </>
      )}
      {p === 'access' && access && details?.share && (
        <>
          <p>
            {l.level}: {level(access.level)}
          </p>
          {access.workspace && (
            <p>
              {l.workspace}: {access.workspace} {level(access.workspaceLevel)}
            </p>
          )}
          {access.grants && (
            <>
              <h3>{l.grants}</h3>
              {access.grants.length ? (
                <ul>
                  {access.grants.map((g) => (
                    <li key={g.id}>
                      {g.principal} · {level(g.level)}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>{l.empty}</p>
              )}
            </>
          )}
          {details.invite && access.level === 'manage' && (
            <>
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  void run(async () => {
                    select('')
                    found(await host.people(q))
                  })
                }}
              >
                <label>
                  {l.person}
                  <input
                    maxLength={128}
                    value={q}
                    disabled={busy}
                    onChange={(e) => {
                      query(e.target.value)
                      found(undefined)
                      select('')
                      tell('')
                    }}
                  />
                </label>
                <button disabled={busy || !q.trim()}>{l.search}</button>
              </form>
              {people &&
                (people.length ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault()
                      void run(async () => {
                        await host.invite(q, person)
                        onGranted?.()
                        select('')
                        found(undefined)
                        tell(l.granted)
                        acl(await host.access())
                      })
                    }}
                  >
                    <label>
                      {l.choose}
                      <select
                        disabled={busy}
                        value={person}
                        onChange={(e) => select(e.target.value)}
                      >
                        <option value="">—</option>
                        {people.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name} {c.secondary}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button disabled={busy || !person}>{l.invite}</button>
                  </form>
                ) : (
                  <p>{l.empty}</p>
                ))}
            </>
          )}
        </>
      )}
      {error && (
        <button type="button" disabled={busy} onClick={() => void run(load)}>
          {l.retry}
        </button>
      )}
    </section>
  )
}
