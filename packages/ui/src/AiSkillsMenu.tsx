import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Lang } from '@genoffice/i18n'
import { AI_SKILLS_LABELS } from './strings-ai-skills'
import { useDismissablePopover } from './popover-dismiss'
import './ai-skills.css'

/** maximum skills attached to one message (Q6) */
export const MAX_ATTACHED_SKILLS = 3

/** one installed skill as the menu shows it */
export interface AiSkillsMenuEntry {
  name: string
  description: string
}

/**
 * The composer "+" menu: add a file, or attach one or more installed skills
 * to the next message. Two levels, drilled in place rather than flown out —
 * the AI panel is a narrow sidebar with no room beside the menu.
 *
 * Nothing here loads a skill into the conversation on its own. A skill's text
 * only reaches the model when the user picks it here and sends.
 */
export function AiSkillsMenu({
  lang,
  listSkills,
  selected,
  onToggle,
  maxSkills = MAX_ATTACHED_SKILLS,
  onAddFile,
  onManage,
}: {
  readonly lang: Lang
  /** called when the skills page opens, so a fresh install shows up without a reload */
  readonly listSkills: () => Promise<readonly AiSkillsMenuEntry[]>
  readonly selected: readonly string[]
  readonly onToggle: (name: string) => void
  /** maximum selectable skills per message (default MAX_ATTACHED_SKILLS = 3) */
  readonly maxSkills?: number | undefined
  /** absent in apps that take no attachments: the menu then opens on the skills page */
  readonly onAddFile?: (() => void) | undefined
  /** absent when there is no settings page to jump to */
  readonly onManage?: (() => void) | undefined
}): React.JSX.Element {
  const strings = AI_SKILLS_LABELS[lang]
  const [open, setOpen] = useState(false)
  const [page, setPage] = useState<'root' | 'skills'>('root')
  const [skills, setSkills] = useState<readonly AiSkillsMenuEntry[] | null>(null)
  const [query, setQuery] = useState('')
  const [popStyle, setPopStyle] = useState<React.CSSProperties>({})
  const btnRef = useRef<HTMLButtonElement | null>(null)
  const popRef = useRef<HTMLDivElement | null>(null)
  const searchRef = useRef<HTMLInputElement | null>(null)
  const listRequest = useRef(0)
  const atLimit = selected.length >= maxSkills

  const close = useCallback(() => setOpen(false), [])
  useDismissablePopover(open, close, { inside: () => [btnRef.current, popRef.current] })

  const showSkills = useCallback(() => {
    setPage('skills')
    setQuery('')
    setSkills(null)
    // Reopening refreshes the installed list; an earlier read may finish last.
    const request = ++listRequest.current
    const finish = (list: readonly AiSkillsMenuEntry[]) => {
      if (request === listRequest.current) setSkills(list)
    }
    listSkills().then(finish, () => finish([]))
  }, [listSkills])

  const toggle = () => {
    if (!open) {
      const rect = btnRef.current?.getBoundingClientRect()
      // the composer sits at the panel bottom: open upwards, pinned to the button
      if (rect) {
        const bounds = btnRef.current!.closest('[data-popover-bounds]')?.getBoundingClientRect()
        setPopStyle({
          ...insideBounds(rect, bounds),
          bottom: window.innerHeight - rect.top + POP_GAP,
        })
      }
      if (onAddFile) setPage('root')
      else showSkills()
    }
    setOpen((v) => !v)
  }

  useEffect(() => {
    if (open && page === 'skills') searchRef.current?.focus()
  }, [open, page])

  // a menu held inside a panel is placed for the window as it was: another size closes it
  useEffect(() => {
    if (!open || !btnRef.current?.closest('[data-popover-bounds]')) return
    window.addEventListener('resize', close)
    return () => window.removeEventListener('resize', close)
  }, [open, close])

  const shown = useMemo(() => {
    if (!skills) return null
    const q = query.trim().toLowerCase()
    if (!q) return skills
    return skills.filter(
      (s) => s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q),
    )
  }, [skills, query])

  return (
    <div className="ai-plus">
      <button
        ref={btnRef}
        type="button"
        className={`ai-plus-btn${open ? ' open' : ''}${selected.length > 0 ? ' has-skills' : ''}`}
        onClick={toggle}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={strings.addTitle}
        data-tip={strings.addTitle}
      >
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden>
          <path
            d="M7 1.5v11M1.5 7h11"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </svg>
      </button>
      {open && (
        <div
          ref={popRef}
          className="ai-plus-pop"
          role="menu"
          style={popStyle}
          onKeyDown={(e) => {
            // Escape from the search field or any row closes the menu and hands focus back to `+`
            if (e.key === 'Escape') {
              e.stopPropagation()
              setOpen(false)
              btnRef.current?.focus()
              return
            }
            if (page === 'skills' && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
              const rows = [
                ...e.currentTarget.querySelectorAll<HTMLButtonElement>(
                  '.ai-plus-skill:not(:disabled)',
                ),
              ]
              if (e.target === searchRef.current) {
                if (e.key === 'ArrowDown' && rows[0]) {
                  e.preventDefault()
                  rows[0].focus()
                }
                return
              }
              const idx = rows.indexOf(e.target as HTMLButtonElement)
              if (idx >= 0) {
                e.preventDefault()
                if (e.key === 'ArrowDown') {
                  rows[idx + 1]?.focus()
                } else if (idx === 0) {
                  searchRef.current?.focus()
                } else {
                  rows[idx - 1]?.focus()
                }
              }
            }
          }}
        >
          {page === 'root' ? (
            <>
              <button
                type="button"
                className="ai-plus-item"
                role="menuitem"
                onClick={() => {
                  setOpen(false)
                  onAddFile?.()
                }}
              >
                <ClipIcon />
                <span className="ai-plus-item-text">{strings.addFile}</span>
              </button>
              <div className="ai-plus-sep" />
              <button type="button" className="ai-plus-item" role="menuitem" onClick={showSkills}>
                <PenIcon />
                <span className="ai-plus-item-text">{strings.skills}</span>
                <Chevron />
              </button>
            </>
          ) : (
            <>
              <div className="ai-plus-search-row">
                {onAddFile && (
                  <button
                    type="button"
                    className="ai-plus-back"
                    onClick={() => setPage('root')}
                    aria-label={strings.back}
                    data-tip={strings.back}
                  >
                    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
                      <path
                        d="M7.5 2L3.5 6l4 4"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </button>
                )}
                <input
                  ref={searchRef}
                  className="ai-plus-search"
                  value={query}
                  placeholder={strings.searchPlaceholder}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
              {atLimit && (
                <div className="ai-plus-limit-hint" role="status">
                  {strings.maxSkillsHint}
                </div>
              )}
              <div className="ai-plus-list" role="group" aria-label={strings.skills}>
                {shown && shown.length === 0 && (
                  <div className="ai-plus-empty">
                    {skills?.length ? strings.noMatch : strings.noSkills}
                  </div>
                )}
                {shown?.map((s) => {
                  const on = selected.includes(s.name)
                  const disabled = !on && atLimit
                  return (
                    <button
                      key={s.name}
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={on}
                      disabled={disabled}
                      className={`ai-plus-skill${on ? ' on' : ''}`}
                      onClick={() => {
                        if (!disabled) onToggle(s.name)
                      }}
                      title={disabled ? strings.maxSkillsHint : s.description}
                    >
                      <span className="ai-plus-avatar" aria-hidden>
                        {s.name.slice(0, 1).toUpperCase()}
                      </span>
                      <span className="ai-plus-skill-text">
                        <span className="ai-plus-skill-name">{s.name}</span>
                        <span className="ai-plus-skill-desc">{s.description}</span>
                      </span>
                      {on && (
                        <svg
                          className="ai-plus-check"
                          width="14"
                          height="14"
                          viewBox="0 0 14 14"
                          aria-hidden
                        >
                          <path
                            d="M2.5 7.5l3 3 6-6.5"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.8"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      )}
                    </button>
                  )
                })}
              </div>
              {onManage && (
                <button
                  type="button"
                  className="ai-plus-item ai-plus-manage"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false)
                    onManage()
                  }}
                >
                  <GearIcon />
                  <span className="ai-plus-item-text">{strings.manage}</span>
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}

/** the menu's own size in ai-skills.css, which a panel can only make smaller */
const POP_WIDTH = 280
const POP_HEIGHT = 420
const POP_HEIGHT_OF_VIEW = 0.7
const POP_GAP = 6
const POP_MARGIN = 8

/** the menu above its button, and never past the edges of the panel that holds it */
function insideBounds(button: DOMRect, bounds: DOMRect | undefined): React.CSSProperties {
  const { left, top } = button
  if (!bounds?.width) return { left }
  const width = Math.min(POP_WIDTH, bounds.width - 2 * POP_MARGIN)
  const furthest = bounds.right - POP_MARGIN - width
  const above = top - POP_GAP - Math.max(bounds.top, 0) - POP_MARGIN
  return {
    left: Math.max(bounds.left + POP_MARGIN, Math.min(left, furthest)),
    width,
    maxHeight: Math.min(POP_HEIGHT, window.innerHeight * POP_HEIGHT_OF_VIEW, above),
  }
}

/** Names of the files a sent question went with. */
export function AiFileChips({
  lang,
  names,
}: {
  readonly lang: Lang
  readonly names: readonly string[]
}): React.JSX.Element | null {
  if (names.length === 0) return null
  return (
    <div
      className="ai-skill-chips ai-skill-chips-sent"
      aria-label={AI_SKILLS_LABELS[lang].filesTitle}
    >
      {names.map((name, i) => (
        <span key={`${i}:${name}`} className="ai-skill-chip ai-file-chip" title={name}>
          <ClipIcon />
          <span className="ai-skill-chip-name">{name}</span>
        </span>
      ))}
    </div>
  )
}

/** Chips for the skills attached to the draft (removable) or echoed on a sent bubble. */
export function AiSkillChips({
  lang,
  names,
  onRemove,
}: {
  readonly lang: Lang
  readonly names: readonly string[]
  readonly onRemove?: ((name: string) => void) | undefined
}): React.JSX.Element | null {
  const strings = AI_SKILLS_LABELS[lang]
  if (names.length === 0) return null
  return (
    <div
      className={`ai-skill-chips${onRemove ? '' : ' ai-skill-chips-sent'}`}
      aria-label={strings.attachedTitle}
    >
      {names.map((name) => (
        <span key={name} className="ai-skill-chip" title={name}>
          <PenIcon />
          <span className="ai-skill-chip-name">{name}</span>
          {onRemove && (
            <button
              type="button"
              className="ai-skill-chip-remove"
              onClick={() => onRemove(name)}
              aria-label={strings.removeTitle}
              data-tip={strings.removeTitle}
            >
              <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
                <path
                  d="M2 2l6 6M8 2l-6 6"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          )}
        </span>
      ))}
    </div>
  )
}

function ClipIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M21.4 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
    </svg>
  )
}

function PenIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
    </svg>
  )
}

function GearIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </svg>
  )
}

function Chevron() {
  return (
    <svg className="ai-plus-chevron" width="10" height="10" viewBox="0 0 10 10" aria-hidden>
      <path
        d="M3.5 2l3 3-3 3"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
