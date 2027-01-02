// the names GenOffice gives a picture's place and wrap distances, as Format Picture shows them
import type { FrameH, FrameV, WrapDistSide } from '../editor/picture-layout'
import type { PicturePreset } from '../editor/picture-props'
import type { StringKey } from '../i18n/locale'

export const OFFSET_TWIPS_MAX = 31680
export const PRESET_H: Array<{ value: PicturePreset['h']; label: StringKey }> = [
  { value: 'left', label: 'appAlignLeft' },
  { value: 'center', label: 'appAlignCenter' },
  { value: 'right', label: 'appAlignRight' },
]
export const PRESET_V: Array<{ value: PicturePreset['v']; label: StringKey }> = [
  { value: 'top', label: 'ribbonMarginTop' },
  { value: 'center', label: 'ribbonPgCentered' },
  { value: 'bottom', label: 'ribbonMarginBottom' },
]
export const WRAP_DIST_TWIPS_MAX = 31680
export const WRAP_DIST_SIDES: Array<{ side: WrapDistSide; label: StringKey }> = [
  { side: 'top', label: 'ribbonMarginTop' },
  { side: 'left', label: 'ribbonMarginLeft' },
  { side: 'bottom', label: 'ribbonMarginBottom' },
  { side: 'right', label: 'ribbonMarginRight' },
]
export type OfferedFrame = FrameH | Exclude<FrameV, 'line'>
export const FRAME_LABELS: Record<OfferedFrame, StringKey> = {
  column: 'ribbonSizePosColumn',
  margin: 'ribbonSizePosMargin',
  page: 'ribbonDocPage',
  paragraph: 'ribbonSpParagraph',
}
