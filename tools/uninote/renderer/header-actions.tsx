// The build hands this to web's document bar as its './document-header-actions': the same place,
// the same order ("Hỏi Mind", comments, star), with the calls a desktop page can make.
import React, { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { MessageSquare, Star } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { MindMark } from '@uniwork/ui/brand/mind-mark'
import { Button } from '@uniwork/ui/components/ui/button'

export interface PageActions {
  /** left out where Mind cannot be asked about a document */
  askMind?: () => void
  discussLabel: string
  discuss: () => void
  starred: () => Promise<boolean | null>
  setStar: (on: boolean) => Promise<boolean>
}

export const PageActionsContext = createContext<PageActions | null>(null)

/** web's star: nothing is claimed until the server answered, and a click asks again */
function PageStar({ starred, setStar }: Pick<PageActions, 'starred' | 'setStar'>) {
  const { t } = useTranslation()
  const [state, setState] = useState<boolean | 'unknown' | 'unavailable'>('unknown')
  const [busy, setBusy] = useState(false)
  const read = useCallback(() => {
    void starred().then(
      (on) => setState(on ?? 'unavailable'),
      () => setState('unavailable'),
    )
  }, [starred])
  useEffect(read, [read])
  const on = state === true
  const label =
    state === 'unavailable'
      ? t('documents.comments.favorite_unavailable')
      : on
        ? t('documents.comments.favorite_remove')
        : t('documents.comments.favorite_add')
  const toggle = async () => {
    if (state === 'unavailable') return read()
    if (busy || state === 'unknown') return
    setBusy(true)
    try {
      if (await setStar(!on)) setState(!on)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      disabled={busy || state === 'unknown'}
      aria-pressed={state === 'unavailable' ? undefined : on}
      aria-label={label}
      title={label}
      onClick={() => void toggle()}
    >
      <Star className={on ? 'size-4 fill-current text-brand' : 'size-4'} aria-hidden />
    </Button>
  )
}

export function DocumentHeaderActions() {
  const actions = useContext(PageActionsContext)
  const { t } = useTranslation()
  if (!actions) return null
  return (
    <>
      {actions.askMind ? (
        <Button
          type="button"
          variant="toolbar"
          size="sm"
          className="font-semibold text-mind hover:text-mind"
          onClick={actions.askMind}
        >
          <MindMark size={16} />
          <span className="max-sm:sr-only">{t('documents.quickView.askMind.button')}</span>
        </Button>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={actions.discussLabel}
        title={actions.discussLabel}
        aria-haspopup="dialog"
        onClick={actions.discuss}
      >
        <MessageSquare className="size-4" aria-hidden />
      </Button>
      <PageStar starred={actions.starred} setStar={actions.setStar} />
    </>
  )
}
