import { useEffect, useLayoutEffect, useRef } from 'react'
import type {
  ClipboardEvent,
  MutableRefObject,
  ReactElement,
  ReactNode,
  RefObject,
  TextareaHTMLAttributes,
} from 'react'
import { MindBox, MindQueueGlyph, MindSend } from '../mind-box/MindBox'
import { AI_QUEUE_LABELS } from '../strings-ai-queue'
import { useAskUniAdapter } from './adapter'
import '../ai-queue-strip.css'
import './ask-uni.css'

/** the question cap of the server, enforced here so a paste cannot exceed it either */
export const ASKUNI_MAX_QUESTION = 2000
/** the counter only shows near the cap, so a short question stays uncluttered */
export const ASKUNI_COUNTER_FROM = 1800
/** a key press that lands on Stop this soon after a send is the tail of the Enter that sent */
const STOP_GUARD_MS = 300

export interface AskUniComposerBoxProps {
  /** the host owns the text (it also owns pickers, chips and what a send hands over) */
  value: string
  /** the box's text changed (typing or paste); `caret` is where the cursor now is */
  onValueChange: (value: string, caret: number) => void
  onCaretChange?: (caret: number) => void
  /** files pasted into the box; without it only text is pasted */
  onPasteFiles?: ((files: File[]) => void) | undefined
  /** Enter or the Send button on a non-blank box while no turn runs; the host reads its own value */
  onSend: () => void
  onStop: () => void
  /**
   * A turn streams. Without `queue` the box is disabled then (only Stop works) and focus follows
   * that.
   */
  streaming: boolean
  /**
   * Messages written while a turn runs wait in a queue: the box stays open, Enter adds to it and
   * Escape stops. `on` = what is written now joins the queue.
   */
  queue?: { on: boolean; add: () => void }
  /** stands on the box's top edge: the queue's strip */
  over?: ReactNode
  /** defaults to the shared composer label / placeholder */
  label?: string
  placeholder?: string
  inputRef?: RefObject<HTMLTextAreaElement | null>
  /** a host that sets the caret after its own edit (a mention pick) writes it here */
  nextCaretRef?: MutableRefObject<number | null>
  /** role / aria-* of a combobox, or anything else the host's picker needs on the textarea */
  textareaProps?: TextareaHTMLAttributes<HTMLTextAreaElement>
  /** inside the box, above the text: pickers, chips, notices */
  above?: ReactNode
  /** left of the row under the text (a scope button) */
  rowStart?: ReactNode
  /** one more control of the host's, right of the row before the model picker (the mode button) */
  extraControl?: ReactNode
  /** right side of the row, before Send (a model picker) */
  rowEnd?: ReactNode
  /** data-slot of the footer, for the host's tests and styles */
  slot?: string
}

/**
 * The plain Ask UNI composer: Enter sends, Shift+Enter breaks the line, an IME's Enter never sends,
 * paste is plain text at the caret, 2000 characters with a counter near the cap, Send and Stop.
 * It holds no text of its own and knows nothing of workspaces, models or mentions: Home plugs those
 * in through the slots, an editor uses it bare.
 */
export function AskUniComposerBox(props: AskUniComposerBoxProps): ReactElement {
  const { t, lang } = useAskUniAdapter()
  const { value, onValueChange, onCaretChange, onSend, onStop, streaming, queue } = props
  const words = AI_QUEUE_LABELS[lang]
  // without a queue nothing can be written while a turn runs
  const locked = streaming && !queue
  const ownBox = useRef<HTMLTextAreaElement>(null)
  const box = props.inputRef ?? ownBox
  const stopRef = useRef<HTMLButtonElement>(null)
  const ownCaret = useRef<number | null>(null)
  const nextCaret = props.nextCaretRef ?? ownCaret
  const wasStreaming = useRef(streaming)
  const stopFocusedAt = useRef(0)

  // the box is disabled while a turn streams: focus moves to Stop, and comes back when it ends unless
  // the reader has put it somewhere else meanwhile
  const queues = queue !== undefined
  useEffect(() => {
    const active = document.activeElement
    const adrift = !active || active === document.body || active === stopRef.current
    if (streaming && !wasStreaming.current) {
      stopFocusedAt.current = Date.now()
      // with a queue the box stays the place to type; a Send button that gave way to Stop hands back
      if (!queues) stopRef.current?.focus()
      else if (adrift) box.current?.focus()
    } else if (!streaming && wasStreaming.current && adrift) box.current?.focus()
    wasStreaming.current = streaming
  }, [streaming, box, queues])

  // after an edit the host (or a paste) made, the caret belongs where it says
  useLayoutEffect(() => {
    if (nextCaret.current === null || !box.current) return
    box.current.setSelectionRange(nextCaret.current, nextCaret.current)
    nextCaret.current = null
  })

  const canSend = value.trim() !== ''
  const send = () => {
    if (!canSend) return
    if (queue && (queue.on || streaming)) queue.add()
    else if (!streaming) onSend()
  }

  // plain text only, at the caret, within the cap
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    e.preventDefault()
    const files = Array.from(e.clipboardData.files ?? [])
    if (files.length > 0 && props.onPasteFiles) return props.onPasteFiles(files)
    const text = e.clipboardData.getData('text/plain')
    if (!text) return
    const el = e.currentTarget
    const from = el.selectionStart
    const to = el.selectionEnd
    const room = ASKUNI_MAX_QUESTION - (value.length - (to - from))
    if (room <= 0) return
    const piece = text.slice(0, room)
    nextCaret.current = from + piece.length
    onValueChange(value.slice(0, from) + piece + value.slice(to), nextCaret.current)
  }

  const action = streaming ? (
    <MindSend
      // distinct keys: the Send button must not reuse the focused Stop node
      key="stop"
      ref={stopRef}
      stop
      onKeyDown={(e) => {
        // a held Enter repeats keydown; each repeat would click Stop again once the 300 ms are over
        if (e.repeat) e.preventDefault()
      }}
      onClick={(e) => {
        // a key repeat or a second Enter right after the send must not stop the new turn
        // (a pointer click has detail >= 1 and is never held back)
        if (e.detail === 0 && Date.now() - stopFocusedAt.current < STOP_GUARD_MS) return
        onStop()
      }}
      title={t('askUniStop')}
      aria-label={t('askUniStop')}
    />
  ) : (
    <MindSend
      key="send"
      disabled={!canSend}
      onClick={send}
      title={t('askUniSend')}
      aria-label={t('askUniSend')}
    />
  )

  return (
    <footer className="askuni2-composer" data-slot={props.slot}>
      {props.over}
      <MindBox
        className="askuni2-composer-box"
        rowClassName="askuni2-composer-row"
        above={props.above}
        plus={props.rowStart}
        end={
          <>
            {value.length >= ASKUNI_COUNTER_FROM ? (
              <span className="askuni-counter">
                {t('askUniCounter', {
                  used: String(value.length),
                  max: String(ASKUNI_MAX_QUESTION),
                })}
              </span>
            ) : null}
            {props.extraControl}
            {props.rowEnd}
            {queue && streaming && canSend ? (
              <button
                type="button"
                className="mind-icon-btn"
                title={words.queueAdd}
                aria-label={words.queueAdd}
                onClick={() => {
                  queue.add()
                  box.current?.focus()
                }}
              >
                <MindQueueGlyph />
              </button>
            ) : null}
          </>
        }
        send={action}
      >
        <textarea
          ref={box}
          className="mind-box-field"
          rows={1}
          value={value}
          maxLength={ASKUNI_MAX_QUESTION}
          disabled={locked}
          aria-label={props.label ?? t('askUniV2ComposerLabel')}
          placeholder={
            queue && streaming
              ? words.queuePlaceholder
              : (props.placeholder ?? t('askUniPlaceholder'))
          }
          {...props.textareaProps}
          onChange={(e) => onValueChange(e.target.value, e.target.selectionStart)}
          onSelect={(e) => onCaretChange?.(e.currentTarget.selectionStart)}
          onPaste={onPaste}
          onKeyDown={(e) => {
            // Escape stops a running turn, unless a picker of the host's is open and takes it
            if (e.key === 'Escape' && queue && streaming && !e.defaultPrevented) {
              if (e.currentTarget.getAttribute('aria-expanded') === 'true') return
              e.preventDefault()
              e.stopPropagation()
              onStop()
              return
            }
            // an IME commits its syllable on Enter; that keydown must not send
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229)
              return
            e.preventDefault()
            send()
          }}
        />
      </MindBox>
    </footer>
  )
}
