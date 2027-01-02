/**
 * The one box that writes to Mind (UNI-3062 point 13), drawn as the web's composer
 * (dev-uniwork packages/views/ai/ask-uni-composer.tsx and ask-uni-send-row.tsx): the field, then one
 * row with "+" at its left and the model picker and the round Send at its right. An editor's panel,
 * the Ask composer and the boxes over selected text all draw this one; what only one of them needs
 * goes into a slot. It holds no text and no behaviour of its own.
 */
import './mind-box.css'
import { forwardRef } from 'react'
import type { ButtonHTMLAttributes, HTMLAttributes, ReactElement, ReactNode } from 'react'

const join = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(' ')

export interface MindBoxProps extends HTMLAttributes<HTMLDivElement> {
  /** inside the frame, above the field: queued messages, chips, attached files */
  above?: ReactNode
  /** left of the row: "+" */
  plus?: ReactNode
  /** beside "+": what only an editor has (Track changes, the session's usage) */
  tools?: ReactNode
  /** right of the row, before Send: the model picker; the mode button joins it there */
  end?: ReactNode
  send?: ReactNode
  rowClassName?: string
  /** the field itself (a textarea or an input with the class `mind-box-field`) and what goes under it */
  children?: ReactNode
}

export const MindBox = forwardRef<HTMLDivElement, MindBoxProps>(function MindBox(
  { above, plus, tools, end, send, rowClassName, className, children, ...rest },
  ref,
) {
  return (
    <div ref={ref} className={join('mind-box', className)} {...rest}>
      {above}
      {children}
      {plus || tools || end || send ? (
        <div className={join('mind-box-row', rowClassName)}>
          <div className="mind-box-start">
            {plus}
            {tools}
          </div>
          <div className="mind-box-end">
            {end}
            {send}
          </div>
        </div>
      ) : null}
    </div>
  )
})

function Glyph({ name, children }: { name: string; children: ReactNode }): ReactElement {
  return (
    <svg
      data-glyph={name}
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  )
}

/** The "+" of the box's left side, for a host whose button has no menu of its own. */
export function MindPlusGlyph(): ReactElement {
  return (
    <Glyph name="plus">
      <path d="M5 12h14M12 5v14" />
    </Glyph>
  )
}

/**
 * For an editor's Track changes control: where the panel is too narrow for its words, this mark
 * stands for them (lucide `file-pen-line`, ISC).
 */
export function MindTrackGlyph(): ReactElement {
  return (
    <span className="mind-control-icon">
      <Glyph name="track">
        <path d="m18 5-2.414-2.414A2 2 0 0 0 14.172 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2" />
        <path d="M21.378 12.626a1 1 0 0 0-3.004-3.004l-4.01 4.012a2 2 0 0 0-.506.854l-.837 2.87a.5.5 0 0 0 .62.62l2.87-.837a2 2 0 0 0 .854-.506z" />
        <path d="M8 18h1" />
      </Glyph>
    </span>
  )
}

/** Lines and a plus: what is typed joins the queue. */
export function MindQueueGlyph(): ReactElement {
  return (
    <Glyph name="queue">
      <path d="M11 12H3M16 6H3M16 18H3M18 9v6M21 12h-6" />
    </Glyph>
  )
}

export interface MindSendProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Mind is answering: the same button stops it */
  stop?: boolean
}

/** Send, a round arrow up; while Mind answers, the Stop square with a ring turning round it. */
export const MindSend = forwardRef<HTMLButtonElement, MindSendProps>(function MindSend(
  { stop = false, className, children, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type="button"
      className={join('mind-send', stop && 'is-stop', className)}
      {...rest}
    >
      {stop ? (
        <Glyph name="stop">
          <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" />
        </Glyph>
      ) : (
        <Glyph name="send">
          <path d="m5 12 7-7 7 7M12 19V5" />
        </Glyph>
      )}
      {children}
    </button>
  )
})
