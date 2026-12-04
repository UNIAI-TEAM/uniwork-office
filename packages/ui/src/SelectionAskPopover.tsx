/** Selection-scoped Ask AI. The host owns its schema, queue and translations. */
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import { useAiPanelPrefs } from './ai-panel-prefs-store'
import { useImeEnterGuard } from './ime-enter'

type Range = { from: number; to: number }
type AnchorRect = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>

/** Only the selection, viewport geometry and notifications used by this surface. */
interface SelectionEditor {
  readonly state: {
    selection: Range & { empty: boolean }
    doc: { textBetween(from: number, to: number, separator: string, leaf: string): string }
  }
  readonly isFocused: boolean
  readonly view: { coordsAtPos(pos: number): AnchorRect }
  on(event: 'selectionUpdate' | 'focus' | 'blur', listener: () => void): unknown
  off(event: 'selectionUpdate' | 'focus' | 'blur', listener: () => void): unknown
}

export interface SelectionAskProps<E> {
  editor: E
  queueFull: boolean
  getItem(qid: string): { qid: string; instruction: string; capturedText: string } | undefined
  onSendNow(text: string): void
  onQueueAdd(text: string): void
  onQueueUpdate(qid: string, text: string): void
  onQueueRemove(qid: string): void
  imageGenerationOffered?: boolean
}

type SharedKey =
  | 'aiAskTitle'
  | 'aiAskEditTitle'
  | 'aiAskBtn'
  | 'aiAskPlaceholder'
  | 'aiAskUpdate'
  | 'aiAskQueue'
  | 'aiAskSendNow'
  | 'aiQueueFullNotice'

interface Props<
  E extends SelectionEditor,
  Kind extends string,
  Key extends string,
> extends SelectionAskProps<E> {
  adapter: {
    anchorClick: string
    anchorRange(editor: E, qid: string): Range | null
    setInactiveSelectionShown(editor: E, shown: boolean): void
    selectionKind(editor: E): Kind
    chipKeysFor(kind: Kind, offerImages: boolean): readonly Key[]
    instructionMax: number
    queueMax: number
    truncate(text: string, max: number): string
  }
  t(key: SharedKey | Key, params?: { max: number }): string
  closeLabel: string
  deleteLabel: string
}

type OpenState<Kind> = { mode: 'new'; kind: Kind } | { mode: 'edit'; qid: string }

const WIDTH = 340
const GAP = 8
const EDGE = 8
const EST_HEIGHT = 150

/** viewport rect of a PM position range */
function rangeRect(editor: SelectionEditor, from: number, to: number): AnchorRect | null {
  try {
    const a = editor.view.coordsAtPos(from)
    const b = editor.view.coordsAtPos(to)
    return {
      left: Math.min(a.left, b.left),
      top: Math.min(a.top, b.top),
      right: Math.max(a.right, b.right),
      bottom: Math.max(a.bottom, b.bottom),
    }
  } catch {
    return null // positions can be transiently unmappable mid-transaction
  }
}

export function SelectionAskPopover<
  E extends SelectionEditor,
  Kind extends string,
  Key extends string,
>({
  adapter,
  t,
  closeLabel,
  deleteLabel,
  editor,
  queueFull,
  getItem,
  onSendNow,
  onQueueAdd,
  onQueueUpdate,
  onQueueRemove,
  imageGenerationOffered = true,
}: Props<E, Kind, Key>): ReactElement | null {
  const titleId = useId()
  const showAskTrigger = useAiPanelPrefs().showAiAskTrigger
  const [trigger, setTrigger] = useState<{ left: number; top: number } | null>(null)
  const [open, setOpen] = useState<OpenState<Kind> | null>(null)
  const [text, setText] = useState('')
  const [rect, setRect] = useState<AnchorRect | null>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const ime = useImeEnterGuard()

  const openRef = useRef(open)
  openRef.current = open
  const textRef = useRef(text)
  textRef.current = text
  const queueFullRef = useRef(queueFull)
  queueFullRef.current = queueFull

  // Closing the host while its input owns focus must also release the editor's highlight.
  useEffect(
    () => () => {
      if (openRef.current?.mode === 'new') adapter.setInactiveSelectionShown(editor, false)
    },
    [adapter, editor],
  )

  const anchorRect = useCallback((): AnchorRect | null => {
    const state = openRef.current
    if (!state) return null
    if (state.mode === 'edit') {
      const range = adapter.anchorRange(editor, state.qid)
      return range ? rangeRect(editor, range.from, range.to) : null
    }
    const { from, to, empty } = editor.state.selection
    return empty ? null : rangeRect(editor, from, to)
  }, [editor, adapter])

  // floating trigger follows the live selection while the editor is focused
  useEffect(() => {
    if (!showAskTrigger) {
      setTrigger(null)
      return
    }
    const update = () => {
      if (openRef.current) {
        setTrigger(null)
        return
      }
      const { empty, to } = editor.state.selection
      if (empty || !editor.isFocused) {
        setTrigger(null)
        return
      }
      const c = rangeRect(editor, to, to)
      if (!c) {
        setTrigger(null)
        return
      }
      setTrigger({ left: c.right + 6, top: c.bottom + 4 })
    }
    const hide = () => setTrigger(null)
    editor.on('selectionUpdate', update)
    editor.on('focus', update)
    editor.on('blur', hide)
    const scroller = document.querySelector('.editor-scroll')
    scroller?.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    update()
    return () => {
      editor.off('selectionUpdate', update)
      editor.off('focus', update)
      editor.off('blur', hide)
      scroller?.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [editor, showAskTrigger])

  // clicking a queued anchor in the document re-opens the popover on that item
  useEffect(() => {
    const onAnchorClick = (e: Event) => {
      const qid = (e as CustomEvent<{ qid: string }>).detail?.qid
      const item = qid ? getItem(qid) : undefined
      if (!item) return
      setText(item.instruction)
      setOpen({ mode: 'edit', qid: item.qid })
      setTrigger(null)
    }
    window.addEventListener(adapter.anchorClick, onAnchorClick)
    return () => window.removeEventListener(adapter.anchorClick, onAnchorClick)
  }, [adapter, getItem])

  // Hide the bubble if the range is temporarily unmappable; it can return on resize/scroll.
  useLayoutEffect(() => {
    if (!open) return
    const update = () => setRect(anchorRect())
    update()
    const scroller = document.querySelector('.editor-scroll')
    scroller?.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    return () => {
      scroller?.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [open, anchorRect])

  // The first layout pass may not have mounted the input yet.
  const visible = !!rect
  useEffect(() => {
    if (open && visible) {
      inputRef.current?.focus()
      inputRef.current?.select()
    }
  }, [open, visible])

  const close = useCallback(() => {
    setOpen(null)
    setText('')
    adapter.setInactiveSelectionShown(editor, false)
  }, [editor, adapter])

  /** outside click keeps whatever was typed: a new note lands in the queue, an edit is saved */
  const commitOrClose = useCallback(() => {
    const state = openRef.current
    const value = textRef.current.trim()
    if (state && value) {
      if (state.mode === 'edit') onQueueUpdate(state.qid, value)
      else if (!queueFullRef.current) onQueueAdd(value)
    }
    close()
  }, [onQueueAdd, onQueueUpdate, close])

  // switching the chip off dismisses a popover it opened; an edit of a queued anchor stays
  useEffect(() => {
    if (!showAskTrigger && openRef.current?.mode === 'new') commitOrClose()
  }, [showAskTrigger, commitOrClose])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      if (boxRef.current?.contains(e.target as Node)) return
      commitOrClose()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [open, commitOrClose])

  // the input takes the DOM selection with it: keep the targeted range visible while the popover is open
  const openFromSelection = () => {
    setText('')
    setOpen({ mode: 'new', kind: adapter.selectionKind(editor) })
    setTrigger(null)
    adapter.setInactiveSelectionShown(editor, true)
  }

  const canSubmit = text.trim().length > 0
  const submitQueue = () => {
    if (!open || !canSubmit) return
    if (open.mode === 'edit') onQueueUpdate(open.qid, text.trim())
    else if (!queueFull) onQueueAdd(text.trim())
    else return
    close()
  }
  const editItem = open?.mode === 'edit' ? getItem(open.qid) : undefined

  const excerpt = (() => {
    if (!open) return ''
    if (open.mode === 'edit') {
      const range = adapter.anchorRange(editor, open.qid)
      return range
        ? editor.state.doc.textBetween(range.from, range.to, ' ', ' ')
        : (editItem?.capturedText ?? '')
    }
    const { from, to } = editor.state.selection
    return editor.state.doc.textBetween(from, to, ' ', ' ')
  })()
    .replace(/\s+/g, ' ')
    .trim()

  let box: ReactElement | null = null
  if (open && rect) {
    const height = boxRef.current?.offsetHeight ?? EST_HEIGHT
    const below = rect.bottom + GAP
    const above = rect.top - GAP - height
    const top =
      below + height <= window.innerHeight - EDGE
        ? below
        : above >= EDGE
          ? above
          : Math.max(EDGE, window.innerHeight - EDGE - height)
    const left = Math.min(
      Math.max(EDGE, (rect.left + rect.right) / 2 - WIDTH / 2),
      Math.max(EDGE, window.innerWidth - WIDTH - EDGE),
    )
    box = (
      <div
        ref={boxRef}
        className="ai-ask-pop"
        style={{ left, top, width: WIDTH }}
        role="dialog"
        aria-labelledby={titleId}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            close()
          }
        }}
      >
        <button
          type="button"
          className="ai-ask-pop-close"
          data-tip={closeLabel}
          aria-label={closeLabel}
          onClick={close}
        >
          <svg viewBox="0 0 24 24" width="12" height="12" fill="none" aria-hidden>
            <path
              d="M6 6l12 12M18 6L6 18"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
        </button>
        <div className="ai-ask-pop-title" id={titleId}>
          {t(open.mode === 'edit' ? 'aiAskEditTitle' : 'aiAskTitle')}
        </div>
        {excerpt && <div className="ai-ask-pop-sub">{adapter.truncate(excerpt, 60)}</div>}
        <input
          ref={inputRef}
          className="ai-ask-pop-input"
          value={text}
          maxLength={adapter.instructionMax}
          aria-label={t('aiAskPlaceholder')}
          placeholder={t('aiAskPlaceholder')}
          onChange={(e) => setText(e.target.value)}
          onCompositionStart={ime.handleCompositionStart}
          onCompositionEnd={ime.handleCompositionEnd}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !ime.isImeConfirm(e.nativeEvent)) {
              e.preventDefault()
              submitQueue()
            }
          }}
        />
        {open.mode === 'new' && (
          <div className="ai-ask-pop-chips">
            {adapter.chipKeysFor(open.kind, imageGenerationOffered).map((key) => (
              <button
                key={key}
                className="ai-ask-chip"
                // filling rather than submitting: the shorthand almost always wants a qualifier
                onClick={() => {
                  setText(t(key))
                  inputRef.current?.focus()
                }}
              >
                {t(key)}
              </button>
            ))}
          </div>
        )}
        <div className="ai-ask-pop-foot">
          {open.mode === 'edit' ? (
            <>
              <button
                className="ai-ask-cancel"
                onClick={() => {
                  onQueueRemove(open.qid)
                  close()
                }}
              >
                {deleteLabel}
              </button>
              <button className="ai-ask-confirm" disabled={!canSubmit} onClick={submitQueue}>
                {t('aiAskUpdate')}
              </button>
            </>
          ) : (
            <>
              <button
                className="ai-ask-cancel"
                disabled={!canSubmit}
                onClick={() => {
                  onSendNow(text.trim())
                  close()
                }}
              >
                {t('aiAskSendNow')}
              </button>
              <button
                className="ai-ask-confirm"
                disabled={!canSubmit || queueFull}
                data-tip={queueFull ? t('aiQueueFullNotice', { max: adapter.queueMax }) : undefined}
                onClick={submitQueue}
              >
                {t('aiAskQueue')}
              </button>
            </>
          )}
        </div>
      </div>
    )
  }

  return (
    <>
      {trigger && !open && showAskTrigger && (
        <button
          className="ai-ask-trigger"
          style={{ left: trigger.left, top: trigger.top }}
          // keep the editor focused and the selection alive
          onMouseDown={(e) => e.preventDefault()}
          onClick={openFromSelection}
        >
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" aria-hidden>
            <path
              d="M12 3l1.7 4.6L18 9.3l-4.3 1.7L12 15.6l-1.7-4.6L6 9.3l4.3-1.7L12 3zM19 15l.85 2.3L22 18.15l-2.15.85L19 21.3l-.85-2.3-2.15-.85 2.15-.85L19 15z"
              fill="currentColor"
            />
          </svg>
          {t('aiAskBtn')}
        </button>
      )}
      {box}
    </>
  )
}
