import { useEffect, useMemo, useRef, useState } from 'react'

import { dialogTitle } from '@genoffice/ui'

import { useI18n } from './i18n/locale'
import { applySpellReplacement, type SpellWorkbookLike } from './spell-apply'
import {
  collectWorkbookTextCells,
  indexOfWordOf,
  runSheetSpellCheck,
  spellEngineHasDictionary,
  type SpellFinding,
  type SpellSnapshot,
  type SpellCellRef,
} from './spell-check'
import { loadLearnedWords, saveLearnedWords } from './spellcheck-pref'
import { keepImeKeys } from './modal-dialog'
import { PanelGlyph } from './panel-glyphs'

/** Stable identity for one finding row: the flagged word in one cell. */
const findingKey = (finding: SpellFinding): string =>
  `${finding.cell.sheetId}:${finding.cell.address}:${finding.word}`

/** Long cell texts are clipped for the table; the detail row shows more. */
const excerpt = (text: string, at: number, keep = 90): string => {
  if (text.length <= keep) return text
  const start = Math.max(0, Math.min(at - Math.floor(keep / 3), text.length - keep))
  return `${start > 0 ? '…' : ''}${text.slice(start, start + keep)}${start + keep < text.length ? '…' : ''}`
}

/** The live snapshot cell, as the replacement's starting point. */
function liveCell(
  snapshot: SpellSnapshot,
  sheetId: string,
  row: number,
  column: number,
): SpellCellRef | null {
  const cell = snapshot.sheets[sheetId]?.cellData?.[String(row)]?.[String(column)]
  if (!cell || typeof cell.v !== 'string') return null
  return { sheetId, sheetName: '', address: '', row, column, text: cell.v }
}

/**
 * Review ▸ Spelling / F7 (Excel's Spelling dialog, list form). The whole
 * workbook's string cells are collected locally and checked against the
 * frame's own dictionary — the same engine docs' squiggles run on; nothing
 * leaves the machine. Findings land in a clickable list that jumps to the
 * cell. Ignore (one cell), Ignore All (word, this workbook session), Add to
 * Dictionary (word, persisted) and Replace All mirror the docs spelling
 * menu's semantics — see spellcheck-pref.ts.
 */
export function SpellingDialog({
  onClose,
  getWorkbook,
  isWithheld,
  onJumpTo,
  lazyNote,
  sessionIgnoredRef,
  setMessage,
}: {
  readonly onClose: () => void
  /** active workbook getter, refreshed per run so a reopened file is picked up */
  readonly getWorkbook: () => SpellWorkbookLike | null
  /** a redacted cell, or one whose formula is not in the grid: never checked, never changed */
  readonly isWithheld: (sheetId: string, row: number, column: number) => boolean
  readonly onJumpTo: (sheetId: string, row: number, column: number) => void
  /** '' or the loaded-region-only note for streamed (lazy) workbooks */
  readonly lazyNote: string
  /** words dismissed with Ignore All this workbook session (lower-cased) */
  readonly sessionIgnoredRef: { readonly current: Set<string> }
  readonly setMessage: (message: string) => void
}): React.JSX.Element {
  const { t } = useI18n()
  const [phase, setPhase] = useState<'done' | 'unavailable'>('done')
  const [findings, setFindings] = useState<readonly SpellFinding[]>([])
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  // the pick belongs to the finding it was made on: the next finding starts from its first suggestion
  const [picked, setPicked] = useState<{ key: string; suggestion: string } | null>(null)
  const [truncated, setTruncated] = useState(false)
  const learnedRef = useRef<Set<string>>(new Set())
  // the dictionary probe is answered once per dialog open; Recheck reuses it
  const hasDictionaryRef = useRef<boolean | null>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  // read during render, before effects: whatever owned focus when F7 was hit
  const [opener] = useState(() => document.activeElement as HTMLElement | null)

  /** One synchronous pass over the workbook; bumped by Recheck and re-open. */
  const startRun = () => {
    setSelectedKey(null)
    setTruncated(false)
    setFindings([])
    const engine = window.nativeSpell
    const workbook = getWorkbook()
    const sheets = workbook?.getSheets()
    if (!engine || !workbook || !sheets || sheets.length === 0) {
      setPhase('unavailable')
      return
    }
    hasDictionaryRef.current ??= spellEngineHasDictionary(engine)
    if (!hasDictionaryRef.current) {
      setPhase('unavailable')
      return
    }
    setPhase('done')
    learnedRef.current = new Set(loadLearnedWords().map((word) => word.toLowerCase()))
    // the runtime snapshot is a structural superset of SpellSnapshot; the
    // cast only erases Univer's branded matrix types, the shape is the same
    const { cells, truncated: capped } = collectWorkbookTextCells(
      workbook.getSnapshot() as SpellSnapshot,
      sheets.map((sheet) => ({
        sheetId: sheet.getSheetId(),
        sheetName: sheet.getSheetName(),
      })),
      isWithheld,
    )
    setTruncated(capped)
    setFindings(runSheetSpellCheck(cells, engine, learnedRef.current, sessionIgnoredRef.current))
  }

  useEffect(() => {
    startRun()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Take focus on open so Escape works at once; give it back on close.
  useEffect(() => {
    panelRef.current?.focus()
    return () => {
      if (opener && opener !== document.body && opener.isConnected) opener.focus()
    }
  }, [opener])

  // Replace All / Ignore / Ignore All remove the focused row or button; the
  // browser then drops focus to <body> and Escape stops working. Take it back.
  useEffect(() => {
    const active = document.activeElement
    if (!active || active === document.body) panelRef.current?.focus()
  }, [findings, selectedKey])

  const selectFinding = (finding: SpellFinding): void => {
    setSelectedKey(findingKey(finding))
    onJumpTo(finding.cell.sheetId, finding.cell.row, finding.cell.column)
  }

  /// Takes findings off the list and goes on to the one after them, in the list and in the grid.
  const dropFindings = (gone: (finding: SpellFinding) => boolean): void => {
    const rest = findings.filter((finding) => !gone(finding))
    const from = selected ? findings.indexOf(selected) : 0
    const next = findings.slice(from).find((finding) => !gone(finding)) ?? rest[0]
    setFindings(rest)
    setSelectedKey(next ? findingKey(next) : null)
    if (next) onJumpTo(next.cell.sheetId, next.cell.row, next.cell.column)
  }

  const ignoreAll = (word: string): void => {
    sessionIgnoredRef.current.add(word.toLowerCase())
    dropFindings((finding) => finding.word === word)
    setMessage(t('appSpellIgnoredAll', { word }))
  }

  const learnWord = (word: string): void => {
    const lowered = word.toLowerCase()
    learnedRef.current.add(lowered)
    saveLearnedWords([...learnedRef.current])
    dropFindings((finding) => finding.word === word)
    setMessage(t('appSpellLearned', { word }))
  }

  const applyTo = (finding: SpellFinding, suggestion: string): boolean =>
    // the workbook may have changed or finished loading since the scan
    !isWithheld(finding.cell.sheetId, finding.cell.row, finding.cell.column) &&
    applySpellReplacement(getWorkbook(), finding, suggestion)

  const applySuggestion = (finding: SpellFinding, suggestion: string): void => {
    if (applyTo(finding, suggestion)) {
      dropFindings((entry) => entry === finding)
      setMessage(t('appSpellChanged', { address: finding.cell.address }))
    } else {
      setMessage(t('appSpellChangeFailed', { address: finding.cell.address }))
    }
  }

  const replaceAll = (finding: SpellFinding, suggestion: string): void => {
    const changed = new Set<SpellFinding>()
    for (const entry of findings) {
      if (entry.word === finding.word && applyTo(entry, suggestion)) changed.add(entry)
    }
    if (changed.size > 0) {
      dropFindings((entry) => changed.has(entry))
      setMessage(t('appSpellChangedAll', { word: finding.word, count: String(changed.size) }))
    } else {
      setMessage(t('appSpellChangeFailed', { address: finding.cell.address }))
    }
  }

  const selected = useMemo(
    () => findings.find((finding) => findingKey(finding) === selectedKey) ?? findings[0] ?? null,
    [findings, selectedKey],
  )

  /// the suggestion Change writes: the one picked in the list, else the first
  const change =
    (selected && picked?.key === findingKey(selected)
      ? selected.suggestions.find((suggestion) => suggestion === picked.suggestion)
      : undefined) ??
    selected?.suggestions[0] ??
    null

  const statusLine = () => {
    if (phase === 'unavailable') return t('appSpellUnavailable')
    if (findings.length === 0) return t('appSpellNone')
    return t('appSpellFindings', { count: String(findings.length) })
  }

  return (
    <div
      ref={panelRef}
      tabIndex={-1}
      className="modal dlg find-replace-panel spelling-dlg spell-panel"
      role="dialog"
      aria-label={t('appSpellTitle')}
      onKeyDownCapture={keepImeKeys}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          onClose()
        }
      }}
    >
      <button type="button" className="fr-close" aria-label={t('dlgClose')} onClick={onClose}>
        <PanelGlyph name="close" />
      </button>
      <h2>{dialogTitle(t('appSpellTitle'))}</h2>
      <div className="dlg-body">
        <div className="dlg-panel">
          <section className="dlg-group">
            <div className="dlg-note fr-status" role="status">
              {statusLine()}
              {lazyNote ? ` ${lazyNote}` : ''}
              {truncated ? ` ${t('appSpellTruncated')}` : ''}
            </div>
            {findings.length > 0 && (
              <div className="fr-results">
                <div className="dlg-table">
                  <table>
                    <thead>
                      <tr>
                        <th>{t('dlgFrResultCell')}</th>
                        <th>{t('dlgFrResultValue')}</th>
                        <th>{t('appSpellColWord')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {findings.map((finding) => {
                        const key = findingKey(finding)
                        return (
                          <tr
                            key={key}
                            className={finding === selected ? 'selected' : undefined}
                            aria-current={finding === selected || undefined}
                            tabIndex={0}
                            onClick={() => selectFinding(finding)}
                            onKeyDown={(event) => {
                              if (event.key !== 'Enter' && event.key !== ' ') return
                              event.preventDefault()
                              selectFinding(finding)
                            }}
                          >
                            <td>{`${finding.cell.sheetName}!${finding.cell.address}`}</td>
                            <td className="fr-content">
                              {excerpt(
                                finding.cell.text,
                                indexOfWordOf(finding.cell.text, finding.word),
                              )}
                            </td>
                            <td>{finding.word}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
          {selected && (
            <section className="dlg-group">
              <div className="spell-columns">
                <div className="spell-word">
                  <p>
                    {t('appSpellColWord')}: <strong>{selected.word}</strong>
                  </p>
                  <p className="spell-context">
                    {excerpt(
                      selected.cell.text,
                      indexOfWordOf(selected.cell.text, selected.word),
                      160,
                    )}
                  </p>
                  <label className="dlg-above">
                    <span className="dlg-label">{t('appSpellChangeTo')}</span>
                    <input className="dlg-input" readOnly value={change ?? ''} />
                  </label>
                  <div className="dlg-above">
                    <span className="dlg-label">{t('appSpellSuggestions')}</span>
                    <div className="dlg-list" role="listbox" aria-label={t('appSpellSuggestions')}>
                      {change === null && <p className="dlg-note">{t('appSpellNoSuggestions')}</p>}
                      {selected.suggestions.map((suggestion) => (
                        <button
                          key={suggestion}
                          type="button"
                          role="option"
                          aria-selected={suggestion === change}
                          className={suggestion === change ? 'active' : undefined}
                          onClick={() => setPicked({ key: findingKey(selected), suggestion })}
                          onDoubleClick={() => applySuggestion(selected, suggestion)}
                        >
                          {suggestion}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
                <div className="spell-actions">
                  <button
                    type="button"
                    className="dlg-btn"
                    onClick={() => dropFindings((finding) => finding === selected)}
                  >
                    {t('appSpellIgnore')}
                  </button>
                  <button
                    type="button"
                    className="dlg-btn"
                    onClick={() => ignoreAll(selected.word)}
                  >
                    {t('appSpellIgnoreAll')}
                  </button>
                  <button
                    type="button"
                    className="dlg-btn"
                    onClick={() => learnWord(selected.word)}
                  >
                    {t('appSpellLearn')}
                  </button>
                  <button
                    type="button"
                    className="dlg-btn"
                    disabled={change === null}
                    onClick={() => change !== null && applySuggestion(selected, change)}
                  >
                    {t('appSpellChange')}
                  </button>
                  <button
                    type="button"
                    className="dlg-btn"
                    disabled={change === null}
                    onClick={() => change !== null && replaceAll(selected, change)}
                  >
                    {t('appSpellReplaceAll')}
                  </button>
                </div>
              </div>
            </section>
          )}
        </div>
      </div>
      <div className="modal-actions">
        <button type="button" onClick={startRun}>
          {t('appSpellRecheck')}
        </button>
        <span className="dlg-actions-gap" />
        <button type="button" onClick={onClose}>
          {t('dlgClose')}
        </button>
      </div>
    </div>
  )
}
