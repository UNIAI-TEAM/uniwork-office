/** What the panel says besides the chat: its states, the chat elsewhere, and what Mind changed. */
import type { ReactElement, ReactNode } from 'react'
import { IS_MAC_PLATFORM } from '../command-key'
import { mindText } from '../strings-mind-document'
import type { MindSession } from './use-mind-session'
import type { MindWork } from './use-mind-stream'

export function MindState({
  title,
  body,
  action,
}: {
  title: string
  body?: string | undefined
  action?: ReactNode
}): ReactElement {
  return (
    <div className="askuni-doc-state" tabIndex={-1} data-mind-focus>
      <p className="askuni-doc-state-title">{title}</p>
      {body ? <p className="askuni-doc-state-body">{body}</p> : null}
      {action}
    </div>
  )
}

export function MindCard({
  text,
  detail,
  children,
}: {
  text: string
  detail?: string | undefined
  children?: ReactNode
}): ReactElement {
  return (
    <div className="mind-doc-card">
      <p>{text}</p>
      {detail ? <p className="mind-doc-card-detail">{detail}</p> : null}
      {children ? <div className="mind-doc-card-row">{children}</div> : null}
    </div>
  )
}

export function MindButton({
  primary = false,
  onClick,
  children,
}: {
  primary?: boolean
  onClick(): void
  children: ReactNode
}): ReactElement {
  return (
    <button
      type="button"
      className={primary ? 'mind-doc-button is-primary' : 'mind-doc-button'}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

/** changes whenever the work line may have another height; '' when there is no line */
export function workLineKey({ work, joined, stream }: MindSession): string {
  if (!joined && !work.running && !undoShown(work) && work.changes.length + work.left.length === 0)
    return ''
  return `${joined}:${stream.state.status}:${work.running}:${work.changes.length}:${work.left.length}:${work.undone}:${work.undoFailed}:${!!work.undo}:${work.noUndo}:${work.undoKeys?.place ?? ''}:${!!work.undoKeys?.laterFirst}:${work.undoKeys?.presses ?? ''}:${!!work.byButtonOnly}:${work.undoNote ?? ''}`
}

/** the line has something to say of an undo, also where no change is listed: one of an earlier
 * turn, or a turn that was stopped before its tool said what it did */
function undoShown(work: MindWork): boolean {
  return work.undone || work.undoFailed || work.noUndo || work.undo !== null
}

/**
 * What the turn is doing to the file, and what it did, with the one undo of the whole turn.
 * `quiet`: a card waits for the person, so nothing is said to be running.
 */
export function MindWorkLine({
  session,
  quiet = false,
}: {
  session: MindSession
  quiet?: boolean
}): ReactElement | null {
  const { work, lang, joined } = session
  const running = session.stream.state.status === 'streaming'
  if (joined) return <Working text={mindText(lang, 'answering')} />
  if (work.changes.length + work.left.length === 0 && !undoShown(work)) {
    return work.running && !quiet ? <Working text={mindText(lang, 'working')} /> : null
  }
  return (
    <div className="mind-doc-work">
      <Places places={work.changes} />
      {running ? (
        quiet ? null : (
          <Working text={mindText(lang, 'working')} />
        )
      ) : work.changes.length === 0 && !undoShown(work) ? null : (
        <div className="mind-doc-work-row">
          {work.undone || work.changes.length > 0 ? (
            <span role="status">{mindText(lang, work.undone ? 'undone' : 'changed')}</span>
          ) : null}
          {work.undo ? (
            <MindButton onClick={() => void work.undo!()}>{mindText(lang, 'undo')}</MindButton>
          ) : null}
          {work.byButtonOnly ? (
            <span role="status">{mindText(lang, 'undoByButton', { keys: UNDO_KEYS })}</span>
          ) : null}
          {work.noUndo && !work.undone && !work.undoFailed ? (
            <span role="status">{noUndoText(lang, work.undoKeys)}</span>
          ) : null}
          {work.undoFailed ? <span role="alert">{mindText(lang, 'undoFailed')}</span> : null}
          {work.undoNote ? <span role="status">{work.undoNote}</span> : null}
        </div>
      )}
      {/* after what was done and its undo, so that neither reads as the other's */}
      {work.left.length > 0 ? (
        <>
          <span role="status">{mindText(lang, 'notChanged')}</span>
          <Places places={work.left} />
        </>
      ) : null}
    </div>
  )
}

/** the editor's undo key, as this computer names it */
export const UNDO_KEYS = IS_MAC_PLATFORM ? '⌘Z' : 'Ctrl+Z'

function noUndoText(lang: MindSession['lang'], keys: MindWork['undoKeys']): string {
  if (!keys) return mindText(lang, 'noUndo')
  const line = keys.place === 'sheet' ? 'undoKeysSheet' : 'undoKeysDocument'
  const undo = mindText(lang, keys.presses > 1 ? `${line}Times` : line, {
    keys: UNDO_KEYS,
    count: String(keys.presses),
  })
  return keys.laterFirst ? mindText(lang, 'undoKeysLater', { undo }) : undo
}

function Places({ places }: { places: string[] }): ReactElement | null {
  if (places.length === 0) return null
  return (
    <ul className="mind-doc-changes">
      {places.map((place, i) => (
        // places only append and can repeat, so the index is the identity
        <li key={i}>{place}</li>
      ))}
    </ul>
  )
}

function Working({ text }: { text: string }): ReactElement {
  return (
    <p className="askuni-v2-working mind-doc-working">
      <span className="askuni-v2-dots" aria-hidden="true">
        <span />
        <span />
        <span />
      </span>
      {text}
    </p>
  )
}
