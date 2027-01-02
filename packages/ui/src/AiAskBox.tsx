/**
 * The box over selected text every editor opens to ask Mind: GenOffice's anchored popover (a field,
 * a menu of quick actions, the queue, the edit of a queued request) in Mind's frame. The editor
 * supplies the anchor and what each choice does; it keeps the draft, so that it can drop it when
 * another document opens. The box sends nothing itself: every choice is one of the editor's calls.
 */
import './ai-ask-popover.css'
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { AiAskIcon, type AiAskIconName } from './ai-ask-icons'
import { useImeEnterGuard } from './ime-enter'
import { MindBox } from './mind-box/MindBox'
import { trapTab } from './modal-keys'
import { UniAiMark } from './UniAiMark'

/** Viewport rect of what the request is about */
export interface AiAskAnchor {
  left: number
  top: number
  right: number
  bottom: number
}

export interface AiAskAction {
  icon: AiAskIconName
  label: string
  /** the instruction Mind gets */
  prompt: string
  /**
   * the prompt goes into the field, where it can be qualified before it is sent; only `false`
   * sends it at once
   */
  fill?: boolean | undefined
}

export interface AiAskBoxProps {
  /** null hides the box while its anchor is out of view; the text stays */
  anchor: AiAskAnchor | null
  /** the anchor starts on its right edge */
  rtl?: boolean | undefined
  /** vertical range to stay inside, where that is less than the window */
  band?: { top: number; bottom: number } | undefined
  /** the title, beside Mind's mark */
  label: string
  /** the text the request is about, on one line under the title */
  excerpt?: string | undefined
  closeLabel: string
  placeholder: string
  sendLabel: string
  maxLength: number
  initialText?: string | undefined
  actions: readonly AiAskAction[]
  onSend: (text: string) => void
  /** what is typed but not used, reported as it changes; empty once it is used */
  onDraft?: ((text: string) => void) | undefined
  /**
   * only for editors that have a queue; `fullTip` says why it takes no more, and
   * `enterSendsWhenFull` has Enter send then instead of doing nothing
   */
  queue?:
    | {
        label: string
        fullTip?: string | undefined
        enterSendsWhenFull?: boolean | undefined
        onAdd: (text: string) => void
      }
    | undefined
  /** a queued request being edited: Delete and Update in place of sending */
  edit?:
    | {
        deleteLabel: string
        updateLabel: string
        onDelete: () => void
        onUpdate: (text: string) => void
      }
    | undefined
  /** closed without a choice: Escape, the close button, or a press outside */
  onClose: () => void
  /** a press inside a frame reaches this document only as a blur */
  closeOnBlur?: boolean | undefined
}

const WIDTH = 340
const GAP = 8
const EDGE = 8
/** assumed before the first measurement */
const EST_HEIGHT = 190
const EXCERPT_MAX = 60

const FIRST_LETTER = /\p{L}/u
const RTL_LETTER = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/

/** Whether the text runs from right to left; without letters the interface decides. */
export function aiAskStartsRtl(text: string | undefined): boolean {
  const letter = text?.match(FIRST_LETTER)?.[0]
  return letter ? RTL_LETTER.test(letter) : document.documentElement.dir === 'rtl'
}

/** Below the anchor, else above, else over its lower end (its top end inside a band). */
export function aiAskPosition(
  anchor: AiAskAnchor,
  height: number,
  view: { width: number; height: number },
  rtl = false,
  band?: { top: number; bottom: number },
): { left: number; top: number } {
  const minTop = Math.max(band?.top ?? 0, EDGE)
  const maxBottom = Math.min(band?.bottom ?? Infinity, view.height - EDGE)
  const lowest = Math.max(minTop, maxBottom - height)
  const below = anchor.bottom + GAP
  const above = anchor.top - GAP - height
  const top =
    below + height <= maxBottom
      ? below
      : above >= minTop
        ? above
        : band
          ? Math.min(Math.max(anchor.top + GAP, minTop), lowest)
          : lowest
  const start = rtl ? anchor.right - WIDTH : anchor.left
  return { left: Math.max(EDGE, Math.min(start, view.width - WIDTH - EDGE)), top }
}

export function AiAskBox({
  anchor,
  rtl,
  band,
  label,
  excerpt,
  closeLabel,
  placeholder,
  sendLabel,
  maxLength,
  initialText = '',
  actions,
  onSend,
  onDraft,
  queue,
  edit,
  onClose,
  closeOnBlur,
}: AiAskBoxProps) {
  const titleId = useId()
  const [text, setTextState] = useState(initialText)
  // the tallest it has been: rows that come and go while typing never move the field
  const [height, setHeight] = useState(0)
  const boxRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const openedRef = useRef(false)
  const ime = useImeEnterGuard()

  const value = text.trim()
  const queueFull = queue?.fullTip !== undefined
  const setText = (next: string) => {
    setTextState(next)
    if (!edit) onDraft?.(next.trim())
  }

  // the field is only there once the box has its place
  const placed = anchor !== null
  useLayoutEffect(() => {
    const shown = boxRef.current?.offsetHeight ?? 0
    if (shown > height) setHeight(shown)
  }, [height, placed, value])

  useEffect(() => {
    if (!placed) return
    inputRef.current?.focus({ preventScroll: true })
    if (!openedRef.current) inputRef.current?.select()
    openedRef.current = true
  }, [placed])

  const send = (instruction: string) => {
    onDraft?.('')
    onSend(instruction)
  }
  const addToQueue = () => {
    if (!queue || !value || queueFull) return
    onDraft?.('')
    queue.onAdd(value)
  }
  /** Enter: the queue where the editor has one, else send */
  const submit = () => {
    if (!value) return
    if (edit) edit.onUpdate(value)
    else if (queue && !(queueFull && queue.enterSendsWhenFull)) addToQueue()
    else send(value)
  }

  /** a press outside keeps what was typed: a new note lands in the queue, an edit is saved */
  const leaveRef = useRef(() => {})
  leaveRef.current = () => {
    if (edit && value) edit.onUpdate(value)
    else if (!edit && queue && value && !queueFull) addToQueue()
    else onClose()
  }
  const leave = useCallback(() => leaveRef.current(), [])
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) leave()
    }
    // capture phase: canvases swallow pointer events
    document.addEventListener('pointerdown', onPointerDown, true)
    if (closeOnBlur) window.addEventListener('blur', leave)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('blur', leave)
    }
  }, [closeOnBlur, leave])

  if (!anchor) return null

  const view = { width: window.innerWidth, height: window.innerHeight }
  const { left, top } = aiAskPosition(anchor, height || EST_HEIGHT, view, rtl, band)
  const line = excerpt?.replace(/\s+/g, ' ').trim() ?? ''

  return (
    <MindBox
      ref={boxRef}
      className="ai-ask-pop"
      style={{ left, top, width: WIDTH }}
      role="dialog"
      aria-labelledby={titleId}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          onClose()
        } else if (e.key === 'Tab') trapTab(boxRef.current, e)
      }}
    >
      <button
        type="button"
        className="ai-ask-pop-close"
        data-tip={closeLabel}
        aria-label={closeLabel}
        onClick={onClose}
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
      <div className="ai-ask-pop-title ai-ask-pop-head">
        <UniAiMark size={16} />
        <span id={titleId}>{label}</span>
      </div>
      {line && (
        <div className="ai-ask-pop-sub">
          {line.length > EXCERPT_MAX ? `${line.slice(0, EXCERPT_MAX)}…` : line}
        </div>
      )}
      <input
        ref={inputRef}
        className="mind-box-field ai-ask-pop-input"
        value={text}
        maxLength={maxLength}
        placeholder={placeholder}
        aria-label={placeholder}
        onChange={(e) => setText(e.target.value)}
        onCompositionStart={ime.handleCompositionStart}
        onCompositionEnd={ime.handleCompositionEnd}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !ime.isImeConfirm(e.nativeEvent)) {
            e.preventDefault()
            submit()
          }
        }}
      />
      {!edit && actions.length > 0 && (
        <div className="ai-ask-menu">
          {actions.map((action) => (
            <button
              key={action.prompt}
              type="button"
              className="ai-ask-item"
              onClick={() => {
                if (action.fill === false) return send(action.prompt)
                setText(action.prompt)
                inputRef.current?.focus()
              }}
            >
              <AiAskIcon name={action.icon} />
              {action.label}
            </button>
          ))}
        </div>
      )}
      <div className="ai-ask-pop-foot">
        {edit ? (
          <>
            <button type="button" className="mind-pill ai-ask-cancel" onClick={edit.onDelete}>
              {edit.deleteLabel}
            </button>
            <button
              type="button"
              className="mind-cta ai-ask-confirm"
              disabled={!value}
              onClick={submit}
            >
              {edit.updateLabel}
            </button>
          </>
        ) : queue ? (
          <>
            <button
              type="button"
              className="mind-pill ai-ask-cancel"
              disabled={!value}
              onClick={() => value && send(value)}
            >
              {sendLabel}
            </button>
            <button
              type="button"
              className="mind-cta ai-ask-confirm"
              disabled={!value || queueFull}
              data-tip={queue.fullTip}
              onClick={addToQueue}
            >
              {queue.label}
            </button>
          </>
        ) : (
          <button
            type="button"
            className="mind-cta ai-ask-confirm"
            disabled={!value}
            onClick={submit}
          >
            {sendLabel}
          </button>
        )}
      </div>
    </MindBox>
  )
}
