/** Insert › Object…: a new, empty object of one of the listed kinds, or one made from a file */
import { useState } from 'react'
import { fieldLabel } from '@genoffice/ui'
import { useI18n } from '../i18n/locale'
import { useModalDialog } from './modal-dialog'
import { onEnter, PickList } from './PickList'

export type NewObjectExt = 'docx' | 'xlsx' | 'pptx'

/** The kinds the dialog makes from nothing, under the names PowerPoint lists them by */
export const NEW_OBJECT_TYPES: ReadonlyArray<{ ext: NewObjectExt; label: string }> = [
  { ext: 'xlsx', label: 'Microsoft Excel Worksheet' },
  { ext: 'pptx', label: 'Microsoft PowerPoint Presentation' },
  { ext: 'docx', label: 'Microsoft Word Document' },
]

/** what the list shows; `label` above is the object's name in the file */
const TYPE_KEYS = {
  xlsx: 'ribbonObjectTypeXlsx',
  pptx: 'ribbonObjectTypePptx',
  docx: 'ribbonObjectTypeDocx',
} as const

export function InsertObjectDialog({
  onCreate,
  onFromFile,
  onClose,
}: {
  onCreate: (type: { ext: NewObjectExt; label: string }, displayAsIcon: boolean) => void
  onFromFile: (displayAsIcon: boolean) => void
  onClose: () => void
}) {
  const { t } = useI18n()
  const { titleId, dialogProps } = useModalDialog(onClose)
  const [picked, setPicked] = useState(0)
  // always an icon: this app has no renderer for an embedded document's first page
  const create = (index: number) => onCreate(NEW_OBJECT_TYPES[index]!, true)
  return (
    <div className="modal-backdrop">
      <div className="modal dlg ins insert-object-dlg" {...dialogProps}>
        <h2 id={titleId}>{t('ribbonObjectDlgTitle')}</h2>
        <div className="dlg-body" onKeyDown={onEnter(() => create(picked))}>
          <span className="dlg-label ins-above">{fieldLabel(t('ribbonObjectType'))}</span>
          <div className="insert-object-row">
            <PickList
              label={fieldLabel(t('ribbonObjectType'))}
              items={NEW_OBJECT_TYPES.map((type) => t(TYPE_KEYS[type.ext]))}
              picked={picked}
              onPick={setPicked}
              onSubmit={create}
            />
          </div>
        </div>
        <div className="modal-actions">
          <button onClick={() => onFromFile(true)}>{t('ribbonObjectFromFile')}</button>
          <span className="dlg-actions-gap" />
          <button onClick={onClose}>{t('ribbonCancel')}</button>
          <button className="primary" autoFocus onClick={() => create(picked)}>
            {t('ribbonOk')}
          </button>
        </div>
      </div>
    </div>
  )
}
