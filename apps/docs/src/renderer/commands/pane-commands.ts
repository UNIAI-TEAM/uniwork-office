// The commands Format Picture and Format Text Effects run: GenOffice's handlers
// of its menu command layer (commands/menu-commands.ts), only those the panes use.
import { NodeSelection } from '@tiptap/pm/state'
import type { Editor } from '@tiptap/core'
import type { SectionSettings } from '@genoffice/docx-engine'
import { getActiveSubEditor } from '../editor/active-editor'
import {
  POSITIONS_H,
  POSITIONS_V,
  arrangeEditor,
  arrangeStateOf,
  flipSelectedObject,
  positionSelectedPicture,
  rotateSelectedObject,
  wrapOnItsSide,
} from '../editor/arrange-target'
import { setFloatingWrap } from '../editor/floating-z-order'
import { setSelectedGraphicFill } from '../editor/graphics-fill'
import {
  autoCropSelectedPicture,
  patchPictureGeometry,
  selectedPictureGeometry,
  setSelectedPictureAlt,
  type PictureGeometryPatch,
} from '../editor/picture-props'
import { resetPictureSizeOf } from '../editor/picture-size'
import { twipsToPx } from '../units'
import { withStepName } from './undo-names'

/** the value that clears a wrap style or a fill */
export const NONE = 'none'

export type PaneCommandId =
  | 'undo'
  | 'redo'
  | 'picture-wrap'
  | 'picture-graphics-fill'
  | 'picture-replace'
  | 'picture-replace-icon'
  | 'picture-replace-clipboard'
  | 'picture-edit'
  | 'picture-geometry'
  | 'picture-reset-size'
  | 'picture-set-alt'
  | 'picture-auto-crop'
  | 'picture-rotate'
  | 'picture-flip'
  | 'picture-position'

export interface PaneHost {
  editor: Editor
  section: SectionSettings | null | undefined
  /** Change Picture, as the right-click menu runs it */
  changePicture(source: 'file' | 'icon' | 'clipboard'): void
  openPictureDialog(kind: 'crop' | 'cutout'): void
  nothingToCrop(): void
}

const selectedNodeOf = (editor: Editor) => {
  const sel = editor.state.selection
  return sel instanceof NodeSelection ? sel.node : null
}

/** the patch a Format Picture field sends; null for one that names nothing the picture has */
function pictureGeometryPatchOf(payload: string | undefined): PictureGeometryPatch | null {
  if (!payload) return null
  try {
    const patch = JSON.parse(payload) as PictureGeometryPatch | null
    return patch && typeof patch === 'object' ? patch : null
  } catch {
    return null
  }
}

export function runPaneCommand(host: PaneHost, id: PaneCommandId, payload?: string): void {
  const { editor } = host
  if (!editor.isEditable) return
  switch (id) {
    case 'undo':
      editor.chain().focus().undo().run()
      return
    case 'redo':
      editor.chain().focus().redo().run()
      return
    // the picture may sit in a header, footer or text box, whose editor then holds the selection
    case 'picture-wrap': {
      if (!payload) return
      const sub = getActiveSubEditor()
      setFloatingWrap(
        arrangeEditor(editor, sub),
        payload === NONE ? null : wrapOnItsSide(payload, arrangeStateOf(editor, sub)),
      )
      return
    }
    case 'picture-graphics-fill':
      if (payload === NONE) void setSelectedGraphicFill(editor, null)
      else if (payload && /^[0-9A-Fa-f]{6}$/.test(payload))
        void setSelectedGraphicFill(editor, payload.toUpperCase())
      return
    case 'picture-replace':
      host.changePicture('file')
      return
    case 'picture-replace-icon':
      host.changePicture('icon')
      return
    case 'picture-replace-clipboard':
      host.changePicture('clipboard')
      return
    case 'picture-edit':
      if (payload === 'crop' || payload === 'cutout') host.openPictureDialog(payload)
      return
    case 'picture-geometry': {
      const patch = pictureGeometryPatchOf(payload)
      if (patch) patchPictureGeometry(arrangeEditor(editor, getActiveSubEditor()), patch)
      return
    }
    case 'picture-reset-size': {
      const { section } = host
      const target = arrangeEditor(editor, getActiveSubEditor())
      const node = selectedNodeOf(target)
      const url = selectedPictureGeometry(target)?.dataUrl
      if (!node || !url) return
      const columnPx = section
        ? Math.max(1, twipsToPx(section.pageWidth - section.marginLeft - section.marginRight))
        : 624
      void resetPictureSizeOf(target, url, columnPx).then((size) => {
        // the bytes took a moment to read: only the picture that was asked about is resized
        if (!size || target.isDestroyed || selectedNodeOf(target) !== node) return
        withStepName('picture-reset-size', () =>
          patchPictureGeometry(target, { widthPx: size.w, heightPx: size.h }),
        )
      })
      return
    }
    case 'picture-set-alt':
      if (payload !== undefined) setSelectedPictureAlt(editor, payload, false)
      return
    case 'picture-auto-crop':
      void autoCropSelectedPicture(editor).then((cropped) => {
        if (!cropped) host.nothingToCrop()
      })
      return
    case 'picture-rotate':
      if (payload) rotateSelectedObject(editor, getActiveSubEditor(), Number(payload))
      return
    case 'picture-flip':
      if (payload === 'h' || payload === 'v')
        flipSelectedObject(editor, getActiveSubEditor(), payload)
      return
    case 'picture-position': {
      const [h, v] = (payload ?? '').split(',')
      const posH = POSITIONS_H.find((k) => k === h)
      const posV = POSITIONS_V.find((k) => k === v)
      if (posH && posV) positionSelectedPicture(editor, getActiveSubEditor(), posH, posV)
    }
  }
}
