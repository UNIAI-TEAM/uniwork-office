/** The plan of a whole request, approved once before any of it is done. */
import { useId } from 'react'
import type { ReactElement } from 'react'
import type { MindReview } from '@genoffice/agent-core'
import type { Lang } from '@genoffice/i18n'
import { mindText } from '../strings-mind-document'

export function PlanCard({
  review,
  lang,
  onAnswer,
}: {
  review: Extract<MindReview, { kind: 'plan' }>
  lang: Lang
  /** null = the card is locked: the turn is over */
  onAnswer: ((yes: boolean) => void) | null
}): ReactElement {
  const title = useId()
  return (
    <div className="mind-doc-card mind-doc-review" role="group" aria-labelledby={title}>
      <p className="mind-doc-card-title" id={title}>
        {mindText(lang, 'planTitle')}
      </p>
      {review.fileChanged ? (
        <p className="mind-doc-card-detail">{mindText(lang, 'fileChanged')}</p>
      ) : null}
      <ol className="mind-doc-review-list is-plan">
        {review.steps.map((step, i) => (
          // one plan's steps never move, so the index is the identity
          <li key={i}>
            <p className="mind-doc-where">{step.where}</p>
            <p>{step.what}</p>
          </li>
        ))}
      </ol>
      <div className="mind-doc-card-row">
        <button
          type="button"
          className="mind-doc-button is-primary"
          disabled={!onAnswer}
          onClick={() => onAnswer?.(true)}
        >
          {mindText(lang, 'follow')}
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
