/** The panel's head: the chat's name over the file's, recent chats, a new one, the host's controls. */
import { useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent, ReactElement, ReactNode } from 'react'
import { UniAiMark } from '../UniAiMark'
import { mindText } from '../strings-mind-document'
import type { MindConversation } from './types'
import type { MindSession } from './use-mind-session'

function Glyph({ children }: { children: ReactNode }): ReactElement {
  return (
    <svg
      viewBox="0 0 16 16"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  )
}

function RecentMenu({ session }: { session: MindSession }): ReactElement {
  const { lang, host, conversationId } = session
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<MindConversation[] | 'failed' | null>(null)
  const id = useId()
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    let current = true
    setItems(null)
    host!.recent().then(
      (recent) => current && setItems(recent),
      () => current && setItems('failed'),
    )
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => {
      current = false
      document.removeEventListener('pointerdown', outside)
    }
  }, [open, host])

  const shown = Array.isArray(items) ? items.filter((c) => c.id !== conversationId) : []
  const count = shown.length
  // the keyboard starts in the menu, and stays on a row once the rows are there
  useEffect(() => {
    if (!open) return
    const first = menu.current?.querySelector<HTMLElement>('[role="menuitem"]')
    ;(first ?? menu.current)?.focus()
  }, [open, count])

  const close = () => {
    setOpen(false)
    trigger.current?.focus()
  }
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const rows = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
    const at = rows.indexOf(document.activeElement as HTMLElement)
    if (e.key === 'Escape') {
      // the menu's Escape is not the editor's
      e.preventDefault()
      e.stopPropagation()
      close()
    } else if (e.key === 'Tab') {
      setOpen(false)
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && rows.length > 0) {
      e.preventDefault()
      const step = e.key === 'ArrowDown' ? 1 : -1
      rows[(at + step + rows.length) % rows.length]?.focus()
    }
  }
  const note =
    items === null
      ? mindText(lang, 'loading')
      : items === 'failed'
        ? mindText(lang, 'recentFailed')
        : count === 0
          ? mindText(lang, 'recentEmpty')
          : null

  return (
    <div ref={root} className="mind-doc-recent">
      <button
        ref={trigger}
        type="button"
        className="mind-doc-icon"
        aria-label={mindText(lang, 'recent')}
        data-tip={mindText(lang, 'recent')}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        <Glyph>
          <path d="M2.5 8a5.5 5.5 0 1 0 1.6-3.9M2.5 2.5v2.8h2.8M8 5v3.2l2.2 1.3" />
        </Glyph>
      </button>
      {open ? (
        <div
          ref={menu}
          id={id}
          role="menu"
          tabIndex={-1}
          aria-label={mindText(lang, 'recent')}
          className="mind-doc-menu"
          onKeyDown={onKeyDown}
        >
          {note ? <p className="mind-doc-menu-note">{note}</p> : null}
          {shown.map((c) => (
            <button
              key={c.id}
              type="button"
              role="menuitem"
              tabIndex={-1}
              className="mind-doc-menu-item"
              onClick={() => {
                close()
                void session.pick(c)
              }}
            >
              {c.title || mindText(lang, 'untitled')}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

export function MindHeader({
  session,
  documentName,
  extra,
}: {
  session: MindSession
  documentName: string
  extra?: ReactNode
}): ReactElement {
  const { lang } = session
  const ready = session.phase === 'ready'
  const workspace = ready ? session.host?.workspace : undefined
  const readsIn = workspace ? mindText(lang, 'readsIn', { name: workspace }) : ''
  // a panel that shows no chat names none
  const title = ready ? session.title || mindText(lang, 'untitled') : mindText(lang, 'region')
  return (
    <header className="mind-doc-head">
      <UniAiMark size={20} />
      <div className="mind-doc-names">
        <h2 className="mind-doc-title" title={title}>
          {title}
        </h2>
        {documentName ? (
          <p className="mind-doc-file" title={documentName}>
            {documentName}
          </p>
        ) : null}
        {readsIn ? (
          <p className="mind-doc-file" title={readsIn}>
            {readsIn}
          </p>
        ) : null}
      </div>
      {ready ? (
        <>
          <RecentMenu session={session} />
          <button
            type="button"
            className="mind-doc-icon"
            aria-label={mindText(lang, 'newChat')}
            data-tip={mindText(lang, 'newChat')}
            onClick={session.newChat}
          >
            <Glyph>
              <path d="M8 3v10M3 8h10" />
            </Glyph>
          </button>
        </>
      ) : null}
      {extra}
    </header>
  )
}
