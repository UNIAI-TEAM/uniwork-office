import { useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent, ReactElement } from 'react'
import type { Lang } from '@genoffice/i18n'
import {
  ASKUNI_WRITE_MODES,
  asAskUniWriteMode,
  type AskUniActionsState,
  type AskUniWriteMode,
} from '@genoffice/ai-provider/askuni'
import { Icon, type IconName } from './proposals/icons'
import { proposalText } from './proposals/values'
import './ask-uni-mode-button.css'

/**
 * How Mind's changes are approved, left of the model picker, as the web's
 * ask-uni-mode-button.tsx: ask first, one plan, or (safe ones) by themselves. The mode is the
 * server's, one per person: this component draws what the capabilities say and asks to save the
 * choice; it keeps none of its own.
 */

/** one glyph per mode, which also keeps this apart from the model picker's "Tự động" */
const ICONS: Record<AskUniWriteMode, IconName> = { ask: 'ask', plan: 'listChecks', auto: 'zap' }

/**
 * The mode in force and the ones the organization's ceiling allows, or null when the person has no
 * say (actions off, ceiling off, or not read yet). The server already clamped the mode; an unknown
 * one reads as the weakest.
 */
export function writeModeState(
  actions: AskUniActionsState | null | undefined,
): { mode: AskUniWriteMode; allowed: AskUniWriteMode[] } | null {
  const ceiling = asAskUniWriteMode(actions?.ceiling)
  if (!actions?.enabled || !ceiling) return null
  const allowed = ASKUNI_WRITE_MODES.slice(0, ASKUNI_WRITE_MODES.indexOf(ceiling) + 1)
  const mode = allowed.find((m) => m === actions.mode) ?? 'ask'
  return { mode, allowed }
}

export function AskUniModeButton({
  actions,
  lang,
  failed = false,
  onSave,
  words,
}: {
  actions: AskUniActionsState | null | undefined
  lang: Lang
  /** what the menu says where the modes mean something narrower than Mind's data changes */
  words?: (Record<AskUniWriteMode, string> & { title: string }) | undefined
  /** the last save did not take; the host keeps this, as the button goes with its box */
  failed?: boolean | undefined
  /** saves the choice on the server */
  onSave: (mode: AskUniWriteMode) => Promise<void>
}): ReactElement | null {
  const t = proposalText(lang)
  const id = useId()
  const state = writeModeState(actions)
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    menu.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus()
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])

  const failure = failed ? (
    <p role="alert" className="askuni-mode-failed">
      {t('mode.save_failed')}
    </p>
  ) : null
  // a save can fail after the box it was pressed in went to one with no mode to show
  if (!state) return failure

  const close = () => {
    setOpen(false)
    trigger.current?.focus()
  }
  const choose = (mode: AskUniWriteMode) => {
    close()
    if (mode === state.mode) return
    setSaving(true)
    void onSave(mode).finally(() => setSaving(false))
  }
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [])]
    const at = items.indexOf(document.activeElement as HTMLElement)
    const next =
      e.key === 'ArrowDown'
        ? at + 1
        : e.key === 'ArrowUp'
          ? at - 1
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? items.length - 1
              : null
    if (next !== null) {
      e.preventDefault()
      items[(next + items.length) % items.length]?.focus()
    } else if (e.key === 'Escape') {
      // the menu's Escape is not the screen's
      e.preventDefault()
      e.stopPropagation()
      close()
    } else if (e.key === 'Tab') {
      setOpen(false)
    }
  }

  const current = t(`mode.${state.mode}`)
  return (
    <>
      <div ref={root} className="askuni-mode">
        <button
          ref={trigger}
          type="button"
          className="askuni-mode-trigger"
          aria-label={t('mode.label_with', { mode: current })}
          title={t('mode.label_with', { mode: current })}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? `${id}-menu` : undefined}
          disabled={saving}
          onClick={() => setOpen((o) => !o)}
        >
          <Icon name={ICONS[state.mode]} />
          <span className="askuni-mode-name">{current}</span>
          <Icon name="chevron" size={12} />
        </button>
        {open ? (
          <div
            ref={menu}
            id={`${id}-menu`}
            role="menu"
            aria-labelledby={`${id}-title`}
            className="askuni-mode-menu"
            onKeyDown={onKeyDown}
          >
            <p id={`${id}-title`} className="askuni-mode-title">
              {words?.title ?? t('mode.menu_title')}
            </p>
            {state.allowed.map((m) => (
              // the name names the item, the hint describes it: a screen reader hears both apart
              <button
                key={m}
                type="button"
                role="menuitemradio"
                aria-checked={m === state.mode}
                aria-labelledby={`${id}-${m}`}
                aria-describedby={`${id}-${m}-hint`}
                tabIndex={-1}
                className="askuni-mode-item"
                onClick={() => choose(m)}
              >
                <Icon name={ICONS[m]} size={16} />
                <span className="askuni-mode-words">
                  <span id={`${id}-${m}`}>{t(`mode.${m}`)}</span>
                  <span id={`${id}-${m}-hint`} className="askuni-mode-hint">
                    {words?.[m] ?? t(`mode.${m}_hint`)}
                  </span>
                </span>
                {m === state.mode ? <Icon name="check" /> : null}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {failure}
    </>
  )
}

/**
 * The note of a conversation that read text the asker did not write: Auto is held back there, and
 * the note says so while Auto is the mode.
 */
export function AskUniTaintedNote({
  tainted,
  actions,
  lang,
}: {
  tainted: boolean
  actions: AskUniActionsState | null | undefined
  lang: Lang
}): ReactElement | null {
  if (!tainted || writeModeState(actions)?.mode !== 'auto') return null
  return (
    <p role="status" className="askuni-mode-note">
      <Icon name="shield" />
      {proposalText(lang)('mode.tainted_note')}
    </p>
  )
}
