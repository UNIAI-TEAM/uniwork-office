/** The preview of a round of edits: where, what is there and what would be, before any of it. */
import { useId } from 'react'
import type { ReactElement } from 'react'
import type { MindReview } from '@genoffice/agent-core'
import type { Lang } from '@genoffice/i18n'
import { mindText } from '../strings-mind-document'

export function ReviewCard({
  review,
  lang,
  onAnswer,
}: {
  review: Extract<MindReview, { kind: 'changes' }>
  lang: Lang
  /** null = the card is locked: the turn is over */
  onAnswer: ((yes: boolean) => void) | null
}): ReactElement {
  const title = useId()
  return (
    <div className="mind-doc-card mind-doc-review" role="group" aria-labelledby={title}>
      <p className="mind-doc-card-title" id={title}>
        {mindText(lang, 'reviewTitle')}
      </p>
      {review.fileChanged ? (
        <p className="mind-doc-card-detail">{mindText(lang, 'fileChanged')}</p>
      ) : null}
      <ul className="mind-doc-review-list">
        {review.changes.map((change, i) => (
          // one card's lines never move, so the index is the identity
          <li key={i}>
            <p className="mind-doc-where">{change.where}</p>
            {change.before ? (
              <del>
                <span className="askuni-v2-sr">{mindText(lang, 'before')}: </span>
                {change.before}
              </del>
            ) : null}
            {change.after ? (
              <ins>
                <span className="askuni-v2-sr">{mindText(lang, 'after')}: </span>
                {change.after}
              </ins>
            ) : null}
          </li>
        ))}
      </ul>
      <div className="mind-doc-card-row">
        <button
          type="button"
          className="mind-doc-button is-primary"
          disabled={!onAnswer}
          onClick={() => onAnswer?.(true)}
        >
          {mindText(lang, 'apply')}
        </button>
        <button
          type="button"
          className="mind-doc-button"
          disabled={!onAnswer}
          onClick={() => onAnswer?.(false)}
        >
          {mindText(lang, 'refuse')}
        </button>
      </div>
    </div>
  )
}
