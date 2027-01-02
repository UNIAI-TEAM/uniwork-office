import { useEffect, useState } from 'react'

import type { WorkbookQueriesResult } from '../shared/desktop-api'
import { useI18n } from './i18n/locale'
import { useErrorSlot } from './error-slot'
import { useModalDialog } from './modal-dialog'

type Query = WorkbookQueriesResult[number]

const KIND_KEY = {
  powerQuery: 'dlgQueriesKindPowerQuery',
  web: 'dlgQueriesKindWeb',
  text: 'dlgQueriesKindText',
  database: 'dlgQueriesKindDatabase',
  other: 'dlgQueriesKindOther',
} as const

/// `'My Sheet'!A1:C21`, the form Go To resolves
function qualifiedRange(destination: NonNullable<Query['destination']>): string {
  return `'${destination.sheet.replaceAll("'", "''")}'!${destination.range}`
}

/// Data › Queries & Connections (genoffice#2051): the workbook's Power Query
/// queries and data connections, and where each one's rows are loaded.
/// Clicking a loaded query selects its rows. A loaded query the app can
/// refresh (a web query, genoffice#2363) ends with a Refresh button that runs
/// the Data menu's refresh; the dialog closes on it and the status bar reports
/// the outcome. The other queries stay in the file for Excel.
export function QueriesDialog({
  load,
  onGo,
  refresh,
  onClose,
}: {
  readonly refresh?: ((query: Query) => Promise<string>) | undefined
  readonly load: () => Promise<WorkbookQueriesResult>
  /// Returns an error message, or null on success (Go To's resolver).
  readonly onGo: (ref: string) => string | null
  readonly onClose: () => void
}): React.JSX.Element {
  const { t } = useI18n()
  const [queries, setQueries] = useState<WorkbookQueriesResult | null>(null)
  const [failed, setFailed] = useState(false)
  const [goError, setGoError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')

  useEffect(() => {
    let alive = true
    setNotice('')
    setQueries(null)
    setFailed(false)
    load().then(
      (result) => alive && setQueries(result),
      () => alive && setFailed(true),
    )
    return () => {
      alive = false
    }
  }, [load])

  const go = (destination: NonNullable<Query['destination']>): void => {
    const failure = onGo(qualifiedRange(destination))
    if (failure === null) onClose()
    else setGoError(failure)
  }

  // a connection-only row has nowhere to write the refreshed rows
  const canRefresh = (query: Query): boolean =>
    Boolean(refresh && query.refreshId && query.destination)

  const runRefresh = async (query: Query): Promise<void> => {
    if (!refresh) return
    setBusy(true)
    setNotice(t('appQueryRefreshing', { name: query.name }))
    try {
      setNotice(await refresh(query))
    } catch {
      setNotice(t('appQueryRefreshFailed', { name: query.name }))
    } finally {
      setBusy(false)
    }
  }

  const rows = queries ?? []
  const message = goError ?? (failed ? t('dlgQueriesError') : null)
  const { slot } = useErrorSlot(message === null ? null : { field: null, text: message })
  const modal = useModalDialog(onClose)
  return (
    <div className="modal-backdrop dialog-backdrop">
      <div
        className="modal dlg queries-dlg"
        role="dialog"
        {...modal}
        aria-label={t('dlgQueriesTitle')}
      >
        <h2>{t('dlgQueriesTitle')}</h2>
        <div className="dlg-body">
          <div className="dlg-panel">
            <div className="dlg-table">
              <table>
                <thead>
                  <tr>
                    <th>{t('dlgFcCategory')}</th>
                    <th>{t('dlgNmName')}</th>
                    <th>{t('dlgQueriesDescription')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {queries?.length === 0 && (
                    <tr className="queries-none">
                      <td colSpan={4}>{t('dlgQueriesEmpty')}</td>
                    </tr>
                  )}
                  {rows.map((query, index) => {
                    const destination = query.destination
                    const detail = [
                      destination
                        ? t('dlgQueriesLoaded', {
                            rows: destination.rows,
                            target: `${destination.table ?? destination.sheet} (${qualifiedRange(destination)})`,
                          })
                        : t('dlgQueriesConnectionOnly'),
                      query.source,
                    ]
                      .filter(Boolean)
                      .join(' · ')
                    return (
                      <tr
                        key={`${index}:${query.name}`}
                        data-tip={destination ? t('dlgQueriesGoHint') : query.description}
                        tabIndex={destination ? 0 : undefined}
                        onClick={() => destination && go(destination)}
                        onKeyDown={(event) => {
                          if (!destination || event.target !== event.currentTarget) return
                          if (event.key !== 'Enter' && event.key !== ' ') return
                          event.preventDefault()
                          go(destination)
                        }}
                      >
                        <td>{t(KIND_KEY[query.kind])}</td>
                        <td>{query.name}</td>
                        <td>{detail}</td>
                        <td>
                          {canRefresh(query) && (
                            <button
                              type="button"
                              className="dlg-btn query-refresh"
                              disabled={busy}
                              aria-label={`${t('appRefreshQuery')}: ${query.name}`}
                              onClick={(event) => {
                                event.stopPropagation()
                                void runRefresh(query)
                              }}
                            >
                              {t('dlgQueriesRefresh')}
                            </button>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {refresh && (
              <p role="status" className="dlg-note">
                {notice}
              </p>
            )}
            {rows.some((query) => !canRefresh(query)) && (
              <p className="dlg-note">{t('dlgQueriesNote')}</p>
            )}
            {slot('end')}
          </div>
        </div>
        <div className="modal-actions">
          <span className="dlg-actions-gap" />
          <button type="button" autoFocus onClick={onClose}>
            {t('dlgClose')}
          </button>
        </div>
      </div>
    </div>
  )
}
