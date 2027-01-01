import React, { useEffect, useRef, useState } from 'react'
import {
  IconBroom,
  IconChevronDown,
  IconGrip,
  IconPause,
  IconPlay,
  IconQueued,
  IconSendNow,
  IconTrash,
} from './ai-queue-icons'
import type { ChatQueueHold } from './chat-run-queue'
import type { AiQueueStripLabels } from './strings-ai-queue'
import { useImeEnterGuard } from './ime-enter'

/** how long a press has to hold before it turns into a drag */
const DRAG_HOLD_MS = 220
/** movement below this is a press, not a drag */
const DRAG_SLOP_PX = 4

/** the list as it would look with `from` moved to `to` — the drag preview */
export function moveWithin<T>(items: readonly T[], from: number, to: number): T[] {
  if (from < 0 || from >= items.length) return [...items]
  const target = Math.max(0, Math.min(items.length - 1, to))
  if (target === from) return [...items]
  const next = [...items]
  next.splice(target, 0, ...next.splice(from, 1))
  return next
}

/**
 * The queued messages of an AI composer: a quiet panel that stands on the box's top edge, as wide
 * as it, so the host renders it just before the box. A head that folds, then one line for each
 * message; its chevron opens the whole text under the line, to edit it there. Remove and move stay
 * out of the way until the row is pointed at or focused; pause and clear appear with a second
 * message or a hold. It looks as the web's does (packages/views/ai/ask-uni-queue-strip.tsx).
 *
 * Pausing holds the queue: the run in flight still finishes, but nothing after
 * it starts until the gate is opened again, so a message can be edited without
 * the next one slipping out. Rows reorder by press-and-drag, by the handle's
 * arrows (or Alt+arrows), which only changes the order — nothing starts because of it.
 */
export function AiQueueStrip({
  items,
  labels,
  held = null,
  onTogglePause,
  onUpdate,
  onMove,
  onRemove,
  onClear,
  onSendNow,
  onEditing,
  maxLength,
}: {
  readonly items: ReadonlyArray<{ readonly id: string; readonly text: string }>
  readonly labels: AiQueueStripLabels
  /** why the queue waits (nothing after the current run starts on its own); null while it runs */
  readonly held?: ChatQueueHold | null
  readonly onTogglePause?: () => void
  readonly onUpdate: (id: string, text: string) => void
  /** put a queued message at another position in the queue */
  readonly onMove?: (id: string, toIndex: number) => void
  readonly onRemove: (id: string) => void
  readonly onClear: () => void
  /** left out where a run cannot be cut short for a message: no button then */
  readonly onSendNow?: (id: string) => void
  /**
   * the message open for editing (null: none), so the queue does not send it meanwhile;
   * `unfinished`: the strip went away with its words still being changed
   */
  readonly onEditing?: (id: string | null, unfinished?: boolean) => void
  /** the host's cap on a message, held while one is edited */
  readonly maxLength?: number
}): React.JSX.Element | null {
  const [open, setOpen] = useState(true)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const editRef = useRef<HTMLTextAreaElement | null>(null)
  const ime = useImeEnterGuard()
  const listRef = useRef<HTMLUListElement | null>(null)
  const [drag, setDrag] = useState<{ id: string; overIndex: number } | null>(null)
  // the drag lives in a ref too: the pointer handlers run outside React's render
  const dragRef = useRef<{ id: string; overIndex: number } | null>(null)
  const endPointerRef = useRef<(() => void) | null>(null)

  const onEditingRef = useRef(onEditing)
  onEditingRef.current = onEditing
  /** the open edit differs from its row */
  const unfinishedRef = useRef(false)
  unfinishedRef.current = items.some((i) => i.id === editingId && i.text !== draft)
  /** the strip itself is going, as when its panel collapses */
  const removedRef = useRef(false)
  // declared before the edit's own effect, so that it runs first as the strip unmounts
  useEffect(() => {
    removedRef.current = false
    return () => {
      removedRef.current = true
    }
  }, [])
  useEffect(() => {
    if (!editingId) return
    editRef.current?.focus()
    onEditingRef.current?.(editingId)
    return () => {
      if (removedRef.current && unfinishedRef.current) onEditingRef.current?.(null, true)
      else onEditingRef.current?.(null)
    }
  }, [editingId])

  useEffect(() => () => endPointerRef.current?.(), [])

  // the row being edited left the list (removed, cleared, another conversation): let go of it
  const gone = editingId !== null && !items.some((i) => i.id === editingId)
  useEffect(() => {
    if (gone) setEditingId(null)
  }, [gone])

  if (items.length === 0) return null

  // erased words are neither the message nor its removal: the row stays open, and unsent
  const blank = editingId !== null && !gone && !draft.trim()

  const setDragBoth = (next: { id: string; overIndex: number } | null) => {
    dragRef.current = next
    setDrag(next)
  }

  /** the slot row `id` takes at pointer Y: after every other row whose middle is above it */
  const indexAt = (id: string, clientY: number) => {
    const rows = Array.from(
      listRef.current?.querySelectorAll<HTMLElement>('li.ai-queue-item') ?? [],
    )
    return rows.filter((row) => {
      const r = row.getBoundingClientRect()
      return row.dataset.queueId !== id && r.top + r.height / 2 < clientY
    }).length
  }

  /** a press on a row: hold it to pick the row up, then move it up or down */
  const beginPress = (id: string, clientY: number) => {
    if (!onMove) return
    const start = items.findIndex((i) => i.id === id)
    const timer = window.setTimeout(() => setDragBoth({ id, overIndex: start }), DRAG_HOLD_MS)
    const move = (e: PointerEvent) => {
      if (dragRef.current) setDragBoth({ id, overIndex: indexAt(id, e.clientY) })
      // moving before the hold completes is a scroll or a stray press, not a drag
      else if (Math.abs(e.clientY - clientY) > DRAG_SLOP_PX) end()
    }
    // only a release moves the row: a cancelled pointer or a closing panel leaves the order
    const end = (e?: Event) => {
      const held = dragRef.current
      window.clearTimeout(timer)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      endPointerRef.current = null
      if (held) {
        setDragBoth(null)
        if (e?.type === 'pointerup' && held.overIndex !== start) onMove(held.id, held.overIndex)
      }
    }
    endPointerRef.current = end
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
  }

  const commitEdit = () => {
    if (!editingId || blank) return
    const text = draft.trim()
    if (text && !gone) onUpdate(editingId, text)
    setEditingId(null)
  }

  // The box under an open row closes as it loses the focus, and everything above it drops before
  // the button comes up: these presses keep the focus, then save the edit themselves.
  const press = (run: () => void) => ({
    onMouseDown: (e: React.MouseEvent) => e.preventDefault(),
    onClick: () => {
      commitEdit()
      run()
    },
  })

  const from = drag ? items.findIndex((i) => i.id === drag.id) : -1
  const shown = drag && from >= 0 ? moveWithin(items, from, drag.overIndex) : items

  const onHandleKeyDown = (e: React.KeyboardEvent, id: string, index: number) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      onMove?.(id, index + (e.key === 'ArrowUp' ? -1 : 1))
    }
  }

  const movable = !!onMove && items.length > 1
  const startEdit = (id: string, text: string) => {
    if (blank) return
    // another row was open: what was written there is kept
    commitEdit()
    setDraft(text)
    setEditingId(id)
  }

  return (
    <div className="ai-queue-strip" data-paused={held ? 'true' : undefined}>
      <div className="ai-queue-head">
        <button
          type="button"
          className="ai-queue-toggle"
          {...press(() => setOpen((v) => !v))}
          aria-expanded={open}
        >
          {items.length > 1 ? labels.queuedCount(items.length) : labels.queuedTitle}
          <IconChevronDown />
        </button>
        <span className="ai-queue-hint" role="status">
          {held ? labels.held[held] : ''}
        </span>
        {(items.length > 1 || held) && (
          <span className="ai-queue-tools">
            {onTogglePause && (
              <button
                type="button"
                className="ai-queue-pause"
                {...press(onTogglePause)}
                aria-pressed={!!held}
                data-tip={held ? labels.resumeTitle : labels.pauseTitle}
                aria-label={held ? labels.resumeTitle : labels.pauseTitle}
              >
                {held ? <IconPlay /> : <IconPause />}
              </button>
            )}
            <button
              type="button"
              className="ai-queue-clear"
              {...press(onClear)}
              data-tip={labels.clearTitle}
              aria-label={labels.clearTitle}
            >
              <IconBroom />
            </button>
          </span>
        )}
      </div>
      {open && (
        <ul className={`ai-queue-items${drag ? ' ai-queue-dragging' : ''}`} ref={listRef}>
          {shown.map((item) => {
            const index = shown.indexOf(item)
            const editing = editingId === item.id
            return (
              <li
                key={item.id}
                className="ai-queue-item"
                data-queue-id={item.id}
                data-dragging={drag?.id === item.id ? 'true' : undefined}
                onPointerDown={(e) => {
                  // buttons and the edit box keep their own click meaning
                  if ((e.target as HTMLElement).closest('button:not(.ai-queue-handle), textarea'))
                    return
                  beginPress(item.id, e.clientY)
                }}
              >
                <div className="ai-queue-line">
                  {movable ? (
                    <button
                      type="button"
                      className="ai-queue-handle"
                      data-tip={labels.moveTitle}
                      aria-label={labels.moveTitle}
                      onKeyDown={(e) => onHandleKeyDown(e, item.id, index)}
                    >
                      <span className="ai-queue-mark">
                        <IconQueued />
                      </span>
                      <span className="ai-queue-grip">
                        <IconGrip />
                      </span>
                    </button>
                  ) : (
                    <span className="ai-queue-handle">
                      <IconQueued size={14} />
                    </span>
                  )}
                  <span className="ai-queue-text" dir="auto">
                    {item.text}
                  </span>
                  <button
                    type="button"
                    className="ai-queue-action ai-queue-open"
                    // the press must not blur the edit box first: the click would then open it again
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => (editing ? commitEdit() : startEdit(item.id, item.text))}
                    aria-expanded={editing}
                    data-tip={labels.editTitle}
                    aria-label={labels.editTitle}
                  >
                    <IconChevronDown />
                  </button>
                  <button
                    type="button"
                    className="ai-queue-action ai-queue-quiet"
                    {...press(() => onRemove(item.id))}
                    data-tip={labels.removeTitle}
                    aria-label={labels.removeTitle}
                  >
                    <IconTrash />
                  </button>
                  {onSendNow && (
                    <button
                      type="button"
                      className="ai-queue-send-now"
                      {...press(() => {
                        if (!(blank && editing)) onSendNow(item.id)
                      })}
                    >
                      <IconSendNow />
                      {labels.sendNow}
                    </button>
                  )}
                </div>
                {editing && (
                  <textarea
                    ref={editRef}
                    className="ai-queue-edit"
                    value={draft}
                    rows={1}
                    dir="auto"
                    maxLength={maxLength}
                    aria-label={labels.editTitle}
                    onChange={(e) => setDraft(e.target.value)}
                    onBlur={commitEdit}
                    onCompositionStart={ime.handleCompositionStart}
                    onCompositionEnd={ime.handleCompositionEnd}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        if (ime.isImeConfirm(e.nativeEvent)) return
                        e.preventDefault()
                        commitEdit()
                      } else if (e.key === 'Escape') {
                        // the host's Escape stops the run: this one only closes the edit
                        e.preventDefault()
                        e.stopPropagation()
                        setEditingId(null)
                      }
                    }}
                  />
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
