import { useEffect, useRef, useState } from 'react'
import {
  listStylesXml,
  readDocxStylesXml,
  styleCopyUpserts,
  STYLE_SET_IDS,
  styleSetUpserts,
  styleRestoreUpserts,
  styleSetXmlOf,
  customStyleSetUpserts,
  type OrganizerStyle,
  type StyleSetId,
  type StyleUpsert,
} from '@genoffice/docx-engine'
import { cap } from '../capabilities'
import { customStyleSets, deleteCustomStyleSet, saveCustomStyleSet } from '../custom-style-sets'
import { useI18n, type StringKey } from '../i18n/locale'
import { useModalKeys } from './modal-keys'

const SET_LABELS: Record<StyleSetId, StringKey> = {
  distinctive: 'ribbonStyleSetDistinctive',
  elegant: 'ribbonStyleSetElegant',
  fancy: 'ribbonStyleSetFancy',
  formal: 'ribbonStyleSetFormal',
  manuscript: 'ribbonStyleSetManuscript',
  modern: 'ribbonStyleSetModern',
  newsprint: 'ribbonStyleSetNewsprint',
  perspective: 'ribbonStyleSetPerspective',
  simple: 'ribbonStyleSetSimple',
  thatch: 'ribbonStyleSetThatch',
  traditional: 'ribbonStyleSetTraditional',
  word2010: 'ribbonStyleSetWord2010',
}

/** Copy styles into the current document; the selected source file is never overwritten. */
export function StyleOrganizerDialog({
  docName,
  docBytes,
  pending,
  onUpsert,
  onDelete,
  onNotice,
  onClose,
}: {
  docName: string
  docBytes: Uint8Array
  pending: Readonly<Record<string, StyleUpsert>>
  onUpsert: (up: StyleUpsert) => string | null
  onDelete: (styleId: string, type: 'paragraph' | 'character') => void
  onNotice: (message: string) => void
  onClose: () => void
}) {
  const { t } = useI18n()
  const callbacks = useRef({ onNotice, t })
  callbacks.current = { onNotice, t }
  const [setNameDraft, setSetNameDraft] = useState<string | null>(null)
  const restoreSaveFocus = useRef(false)
  const endNaming = () => {
    restoreSaveFocus.current = true
    setSetNameDraft(null)
  }
  const keys = useModalKeys(setNameDraft === null ? onClose : endNaming)
  const picker = useRef<HTMLInputElement>(null)
  const generation = useRef(0)
  const documentBytes = useRef(docBytes)
  documentBytes.current = docBytes
  const [docXml, setDocXml] = useState('')
  const [source, setSource] = useState<{ name: string; xml: string } | null>(null)
  const [sourceId, setSourceId] = useState('')
  const [docId, setDocId] = useState('')
  const [name, setName] = useState('')
  const [setId, setSetId] = useState<string>('')
  const [sets, setSets] = useState(customStyleSets)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true
    void readDocxStylesXml(docBytes, Object.values(pending))
      .then((xml) => {
        if (live) setDocXml(xml)
      })
      .catch((error) => {
        if (live)
          callbacks.current.onNotice(callbacks.current.t('appOpenFailed', { error: String(error) }))
      })
    return () => {
      live = false
    }
  }, [docBytes, pending])
  useEffect(
    () => () => {
      generation.current++
    },
    [docBytes],
  )
  const styles = listStylesXml(docXml).filter((s) => s.type !== 'numbering')
  const otherStyles = listStylesXml(source?.xml ?? '').filter((s) => s.type !== 'numbering')
  const chosen = styles.find((s) => s.styleId === docId)
  const editable = !!chosen?.custom && !chosen.isDefault
  const apply = (upserts: StyleUpsert[]) => {
    for (const upsert of upserts) {
      const error = onUpsert(upsert)
      if (error) {
        onNotice(error)
        break
      }
    }
  }
  const open = async (file: File) => {
    if (!cap('open')) return
    const ticket = ++generation.current
    setBusy(true)
    try {
      const xml = await readDocxStylesXml(new Uint8Array(await file.arrayBuffer()))
      if (ticket !== generation.current) return
      setSource({ name: file.name, xml })
      setSourceId('')
    } catch (error) {
      if (ticket === generation.current) onNotice(t('appOpenFailed', { error: String(error) }))
    } finally {
      if (ticket === generation.current) setBusy(false)
    }
  }
  const copy = () => {
    if (!source) return
    const style = otherStyles.find((s) => s.styleId === sourceId)
    if (!style) return
    if (
      styles.some(
        (s) => s.type === style.type && s.name.toLowerCase() === style.name.toLowerCase(),
      ) &&
      !window.confirm(t('appOrganizerOverwrite', { name: style.name }))
    )
      return
    apply(styleCopyUpserts(source.xml, style.styleId, docXml))
  }
  const rename = () => {
    const next = name.trim()
    if (!chosen || !editable || !next) return
    if (
      styles.some(
        (s) => s.styleId !== chosen.styleId && s.name.toLowerCase() === next.toLowerCase(),
      )
    ) {
      onNotice(t('appOrganizerNameTaken', { name: next }))
      return
    }
    apply([{ styleId: chosen.styleId, name: next }])
  }
  const applySet = () => {
    const custom = sets.find((s) => `custom:${s.id}` === setId)
    apply(
      custom
        ? customStyleSetUpserts(custom.xml, docXml)
        : styleSetUpserts(setId as StyleSetId, docXml),
    )
  }
  const list = (
    items: OrganizerStyle[],
    value: string,
    change: (id: string) => void,
    label: string,
  ) => (
    <label>
      {label}
      <select size={12} value={value} onChange={(event) => change(event.target.value)}>
        {items.map((style) => (
          <option key={style.styleId} value={style.styleId}>
            {style.name}
          </option>
        ))}
      </select>
    </label>
  )
  if (setNameDraft !== null) {
    const title = t('ribbonStyleSetSave')
    return (
      <div className="modal-backdrop" {...keys}>
        <form
          className="modal"
          role="dialog"
          aria-modal="true"
          aria-label={title}
          onSubmit={(e) => {
            e.preventDefault()
            const next = setNameDraft.trim()
            if (next && saveCustomStyleSet(next, styleSetXmlOf(docXml))) {
              setSets(customStyleSets())
              onNotice(t('appStyleSetSaved', { name: next }))
              endNaming()
            }
          }}
        >
          <h2>{title}</h2>
          <input
            autoFocus
            aria-label={title}
            value={setNameDraft}
            onChange={(e) => setSetNameDraft(e.target.value)}
          />
          <div className="modal-actions">
            <button type="button" onClick={endNaming}>
              {t('appCancel')}
            </button>
            <button type="submit" className="btn-primary" disabled={!setNameDraft.trim()}>
              {t('appOk')}
            </button>
          </div>
        </form>
      </div>
    )
  }
  return (
    <div className="modal-backdrop" ref={keys.ref} onKeyDown={keys.onKeyDown}>
      <div
        className="modal tco-dialog style-organizer-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t('ribbonStyleOrganizer')}
      >
        <h2>{t('ribbonStyleOrganizer')}</h2>
        <div className="style-organizer-columns">
          {list(
            styles,
            docId,
            (id) => {
              setDocId(id)
              setName(styles.find((s) => s.styleId === id)?.name ?? '')
            },
            t('appOrganizerIn', { name: docName }),
          )}
          <button disabled={!sourceId || !docXml || busy} onClick={copy}>
            ← {t('appCopy')}
          </button>
          {list(
            otherStyles,
            sourceId,
            setSourceId,
            source ? t('appOrganizerIn', { name: source.name }) : t('appOrganizerNoFile'),
          )}
        </div>
        <div className="style-organizer-actions">
          <input
            aria-label={t('ribbonRenameTitle')}
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={!editable}
          />
          <button disabled={!editable || !name.trim()} onClick={rename}>
            {t('ribbonRenameTitle')}
          </button>
          <button
            disabled={!editable || chosen?.type === 'table'}
            onClick={() => {
              if (chosen && window.confirm(t('appStyleDeleteConfirm', { name: chosen.name })))
                onDelete(chosen.styleId, chosen.type === 'character' ? 'character' : 'paragraph')
            }}
          >
            {t('ribbonGroupDelete')}
          </button>
          <button disabled={!cap('open') || busy} onClick={() => picker.current?.click()}>
            {t('appOrganizerOpenFile')}
          </button>
          <input
            ref={picker}
            hidden
            type="file"
            accept=".docx,.dotx"
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) void open(file)
            }}
          />
        </div>
        <fieldset>
          <legend>{t('ribbonStyleSets')}</legend>
          <div className="style-organizer-actions">
            <select
              aria-label={t('ribbonStyleSets')}
              value={setId}
              onChange={(e) => setSetId(e.target.value)}
            >
              <option value="">{t('ribbonStyleSetThisDoc')}</option>
              {STYLE_SET_IDS.map((id) => (
                <option key={id} value={id}>
                  {t(SET_LABELS[id])}
                </option>
              ))}
              {sets.map((s) => (
                <option key={s.id} value={`custom:${s.id}`}>
                  {s.name}
                </option>
              ))}
            </select>
            <button disabled={!setId || !docXml} onClick={applySet}>
              {t('ribbonOk')}
            </button>
            <button
              disabled={!setId.startsWith('custom:')}
              onClick={() => {
                deleteCustomStyleSet(setId.slice(7))
                setSets(customStyleSets())
                setSetId('')
              }}
            >
              {t('ribbonGroupDelete')}
            </button>
            <button
              disabled={!docXml}
              onClick={() => {
                const ticket = generation.current
                const original = docBytes
                void readDocxStylesXml(original)
                  .then((xml) => {
                    if (ticket === generation.current && documentBytes.current === original)
                      apply(styleRestoreUpserts(xml))
                  })
                  .catch((error) => onNotice(String(error)))
              }}
            >
              {t('ribbonStyleSetReset')}
            </button>
            <button
              disabled={!docXml}
              autoFocus={restoreSaveFocus.current}
              onClick={() => setSetNameDraft('')}
            >
              {t('ribbonStyleSetSave')}
            </button>
          </div>
        </fieldset>
        <div className="modal-actions">
          <button className="btn-primary" onClick={onClose}>
            {t('appClose')}
          </button>
        </div>
      </div>
    </div>
  )
}
