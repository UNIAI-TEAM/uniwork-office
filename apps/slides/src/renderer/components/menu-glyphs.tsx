/** Row icons of the ported menus, from Slides' own icons; a row without a fitting one shows none */
import type { ComponentType, ReactNode } from 'react'
import * as icons from './icons'

type Glyph = ComponentType<{ size?: number }> | null

const ROWS = {
  moreColors: icons.IconPalette,
  transparentColor: icons.IconTransparency,
  options: icons.IconGear,
  crop: icons.IconCrop,
  cropAuto: icons.IconWand,
  cropFill: icons.IconCrop,
  cropFit: icons.IconFitWindow,
  cropReset: icons.IconRefresh,
  cropToShape: icons.IconShapes,
  cropAspect: icons.IconCrop,
  pictureFile: icons.IconPicture,
  pictureClipboard: icons.IconPaste,
  pictureCompress: icons.IconReplacePicture,
  recolorPictures: icons.IconPalette,
  fxPreset: icons.IconPictureEffects,
  fxShadow: null,
  fxReflection: null,
  fxGlow: null,
  fxSoftEdges: null,
  fxBevel: null,
  fxRotation: icons.IconRotateRight,
  fxTransform: null,
  shapeAfter: icons.IconColRight,
  shapeBefore: icons.IconColLeft,
  shapeAbove: icons.IconRowAbove,
  shapeBelow: icons.IconRowBelow,
  shapeAssistant: icons.IconSmartArt,
  branchStandard: null,
  branchBoth: null,
  branchLeft: null,
  branchRight: null,
  toText: icons.IconTextBox,
  toShapes: icons.IconShapes,
} satisfies Record<string, Glyph>

export type RowGlyphName = keyof typeof ROWS

export function Mg({ name }: { name: RowGlyphName }) {
  const Icon: Glyph = ROWS[name]
  return <span className="menu-glyph">{Icon && <Icon size={16} />}</span>
}

export function MenuGlyph({ glyph }: { glyph?: ReactNode }) {
  return <span className="menu-glyph">{glyph}</span>
}

export const rowGlyph = (name: RowGlyphName): ReactNode => <Mg name={name} />

/** an outline of the aspect ratio the row crops to */
export function ratioGlyph(w: number, h: number): ReactNode {
  const scale = 14 / Math.max(w, h)
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden>
      <rect
        x={(16 - w * scale) / 2}
        y={(16 - h * scale) / 2}
        width={w * scale}
        height={h * scale}
      />
    </svg>
  )
}
