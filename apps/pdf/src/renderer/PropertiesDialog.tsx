import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { fieldLabel } from '@genoffice/ui'
import type { MetadataInput } from '../shared/ipc'
import type { TFunc } from './i18n/locale'
import { useModalDialog } from './modal-dialog'

interface RawInfo {
  Title?: string
  Author?: string
  Subject?: string
  Keywords?: string
  Creator?: string
  Producer?: string
  CreationDate?: string
  ModDate?: string
  PDFFormatVersion?: string
}

/** PDF date string D:YYYYMMDDHHmmSS… → locally readable */
function fmtPdfDate(raw?: string): string {
  const m = /^D:(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?(\d{2})?/.exec(raw ?? '')
  if (!m) return raw ?? '—'
  const [, y, mo, d, h = '00', mi = '00'] = m
  return `${y}-${mo}-${d} ${h}:${mi}`
}

const fmtSize = (bytes: number): string =>
  bytes >= 1 << 20
    ? `${(bytes / (1 << 20)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`

/** Document properties: first four fields are editable and become unsaved changes; the rest are read-only */
export function PropertiesDialog({
  doc,
  filePath,
  fileName,
  fileSize,
  pageCount,
  pending,
  readOnly,
  t,
  onCancel,
  onApply,
}: {
  doc: PDFDocumentProxy
  /** A save reloads the same path as a new `doc`; typed text belongs to the path */
  filePath: string
  fileName: string
  fileSize: number
  pageCount: number
  /** Properties edited but not yet saved */
  pending: MetadataInput | null
  readOnly: boolean
  t: TFunc
  onCancel: () => void
  onApply: (meta: MetadataInput) => void
}): ReactElement {
  // Re-read on replacement without remounting the focused modal or its inputs.
  const [draft, setDraft] = useState<{
    doc: PDFDocumentProxy
    filePath: string
    info: RawInfo | null
    edits: MetadataInput
  }>({ doc, filePath, info: null, edits: {} })
  if (draft.doc !== doc) {
    setDraft({ doc, filePath, info: null, edits: draft.filePath === filePath ? draft.edits : {} })
  }
  const dialogRef = useModalDialog(onCancel)

  useEffect(() => {
    let cancelled = false
    void doc.getMetadata().then(({ info: raw }) => {
      if (cancelled) return
      setDraft((prev) => (prev.doc === doc ? { ...prev, info: (raw ?? {}) as RawInfo } : prev))
    })
    return () => {
      cancelled = true
    }
  }, [doc])

  const { info, edits } = draft
  const form: MetadataInput = {
    ...(info
      ? {
          title: info.Title ?? '',
          author: info.Author ?? '',
          subject: info.Subject ?? '',
          keywords: info.Keywords ?? '',
        }
      : {}),
    ...pending,
    ...edits,
  }

  const edit = (key: keyof MetadataInput, label: string): ReactElement => (
    <label className="dlg-field">
      <span className="dlg-label">{fieldLabel(label)}</span>
      <input
        value={form[key] ?? ''}
        disabled={readOnly}
        onChange={(e) => {
          const value = e.target.value
          setDraft((prev) => ({ ...prev, edits: { ...prev.edits, [key]: value } }))
        }}
      />
    </label>
  )

  const fact = (label: string, value: string): ReactElement => (
    <div className="dlg-field">
      <span className="dlg-label">{fieldLabel(label)}</span>
      <span className="pdf-props-value" data-tip={value}>
        {value || '—'}
      </span>
    </div>
  )

  return (
    <div className="modal-backdrop">
      <div
        ref={dialogRef}
        className="modal dlg pdf-props-dialog pdf-one"
        role="dialog"
        aria-modal="true"
        aria-label={t('propsTitle')}
      >
        <h2>{t('propsTitle')}</h2>
        <div className="dlg-body">
          <div className="dlg-panel">
            <div className="dlg-group">
              <div className="dlg-grid">
                {edit('title', t('propTitle'))}
                {edit('subject', t('propSubject'))}
                {edit('author', t('propAuthor'))}
                {edit('keywords', t('propKeywords'))}
              </div>
            </div>
            <div className="dlg-group">
              <div className="dlg-grid pdf-props-facts">
                {fact(t('propFileName'), fileName)}
                {fact(t('propPages'), String(pageCount))}
                {fact(t('propSize'), fmtSize(fileSize))}
                {fact(t('propVersion'), info?.PDFFormatVersion ?? '—')}
                {fact(t('propProducer'), info?.Producer ?? '')}
                {fact(t('propCreated'), fmtPdfDate(info?.CreationDate))}
                {fact(t('propModified'), fmtPdfDate(info?.ModDate))}
              </div>
            </div>
          </div>
        </div>
        <div className="modal-actions">
          {readOnly ? (
            <button className="btn-primary" onClick={onCancel}>
              {t('ok')}
            </button>
          ) : (
            <>
              <button onClick={onCancel}>{t('cancel')}</button>
              <button className="btn-primary" onClick={() => onApply(form)}>
                {t('ok')}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
