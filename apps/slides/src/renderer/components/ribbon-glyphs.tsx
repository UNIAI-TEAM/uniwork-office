/**
 * The glyph names the ported panels and menus use, drawn with Slides' own icons.
 * GenOffice draws them in the language of its new ribbon, which is not ported.
 */
import type { ComponentType } from 'react'
import * as icons from './icons'

type Glyph = ComponentType<{ size?: number }>

const GLYPHS = {
  reorderObjects: icons.IconArrange,
  arrangeToFront: icons.IconBringToFront,
  arrangeToBack: icons.IconSendToBack,
  arrangeForward: icons.IconBringForward,
  arrangeBackward: icons.IconSendBackward,
  arrangeGroup: icons.IconObjGroup,
  arrangeUngroup: icons.IconObjGroup,
  arrangeRegroup: icons.IconObjGroup,
  objAlignLeft: icons.IconObjAlignLeft,
  objAlignCenter: icons.IconObjAlignCenterH,
  objAlignRight: icons.IconObjAlignRight,
  objAlignTop: icons.IconObjAlignTop,
  objAlignMiddle: icons.IconObjAlignMiddle,
  objAlignBottom: icons.IconObjAlignBottom,
  distributeH: icons.IconObjDistributeH,
  distributeV: icons.IconObjDistributeV,
  arrangeRotate: icons.IconRotateRight,
  arrangeRotateLeft: icons.IconRotateLeft,
  flipHorizontal: icons.IconObjFlipH,
  flipVertical: icons.IconObjFlipV,
  formatPane: icons.IconShapeStyle,
  arrangeSelectionPane: icons.IconSelectionPane,
  paneFill: icons.IconFillColor,
  paneEffects: icons.IconPictureEffects,
  paneLayout: icons.IconPageSize,
  panePicture: icons.IconPicture,
  paneTextFill: icons.IconTextFill,
  paneTextEffects: icons.IconTextEffects,
  paneTextBox: icons.IconTextBox,
  slideMaster: icons.IconSlideMaster,
  handoutMaster: icons.IconHandoutMaster,
  notesMaster: icons.IconNotesMaster,
  smartArtAddShape: icons.IconSmartArt,
  smartArtAddBullet: icons.IconBullets,
  smartArtTextPane: icons.IconOutlineView,
  indentDec: icons.IconIndentDec,
  indentInc: icons.IconIndentInc,
  smartArtRightToLeft: icons.IconDirRtl,
  smartArtMoveBefore: icons.IconSendBackward,
  smartArtMoveAfter: icons.IconBringForward,
  smartArtLayout: icons.IconSmartArt,
  changeColors: icons.IconPalette,
  smartArtReset: icons.IconRefresh,
  smartArtToText: icons.IconConvertSmartArt,
} satisfies Record<string, Glyph>

export type SlidesGlyphName = keyof typeof GLYPHS

/** stacked rows and menus */
export const FL_STACK = 16
/** rows of the ribbon's small buttons */
export const GLYPH_ROW = 18

function Named({ name, size = FL_STACK }: { name: SlidesGlyphName; size?: number }) {
  const Icon = GLYPHS[name]
  return <Icon size={size} />
}

export { Named as Fl, Named as Og, Named as Sg }
