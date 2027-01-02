/**
 * Where the format pane sits beside the document, and what its controls reach
 * in the window. Kept out of App, which hands over what it already has.
 */
import type { ComponentProps } from 'react'
import type { SectionSettings } from '@genoffice/docx-engine'
import { runPaneCommand, type PaneHost } from '../commands/pane-commands'
import { getActiveSubEditor } from '../editor/active-editor'
import { arrangeEditor } from '../editor/arrange-target'
import { pictureReplacement } from '../editor/picture-bytes'
import { pickStorablePicture } from '../editor/pick-picture'
import { readClipboardPayload } from '../editor/paste-actions'
import { readImageDataUrl } from '../editor/persistable-image'
import { FormatPane } from './FormatPane'

type PaneProps = ComponentProps<typeof FormatPane>

export function FormatPaneSlot({
  floating,
  section,
  pictureEditAllowed,
  setReplaceIcon,
  openPictureDialog,
  nothingToCrop,
  ...pane
}: Omit<PaneProps, 'onCommand'> & {
  /** the document would be too narrow beside the pane, which lies over it instead */
  floating: boolean
  section: SectionSettings | null | undefined
  pictureEditAllowed: () => boolean
  setReplaceIcon: (replace: (src: string) => Promise<void>) => void
  openPictureDialog: PaneHost['openPictureDialog']
  nothingToCrop: () => void
}) {
  const { editor } = pane
  const changePicture: PaneHost['changePicture'] = (source) => {
    const target = arrangeEditor(editor, getActiveSubEditor())
    const replace = pictureReplacement(editor, target, pictureEditAllowed)
    if (!replace) return
    if (source === 'icon') return setReplaceIcon(replace)
    const data =
      source === 'file'
        ? pickStorablePicture().then((p) => p?.dataUrl)
        : readClipboardPayload().then((p) => p.image && readImageDataUrl(p.image))
    void data.then((src) => (src ? replace(src) : undefined)).catch(() => undefined)
  }
  const host: PaneHost = {
    editor,
    section,
    changePicture,
    openPictureDialog,
    nothingToCrop,
  }
  return (
    <div className={`picture-pane-slot${floating ? ' floating' : ''}`}>
      <FormatPane {...pane} onCommand={(id, payload) => runPaneCommand(host, id, payload)} />
    </div>
  )
}
