/** One slot in the Draw tab pen gallery. */
export interface InkPreset {
  id: string
  kind: 'pen' | 'highlighter' | 'pencil'
  /** hex without '#' */
  color: string
  width: number
}

const PEN_WIDTHS = [1, 2, 3.5, 5, 8]
const HIGHLIGHTER_WIDTHS = [6, 10, 16, 22, 30]

const PEN_COLORS = [
  '000000',
  '7F7F7F',
  'C00000',
  'FF0000',
  'FFC000',
  'FFFF00',
  '92D050',
  '00B050',
  '00B0F0',
  '0070C0',
  '002060',
  '7030A0',
  'FF66CC',
  '00CC99',
  'FF6600',
  'FFFFFF',
]

/** Bright hues that stay readable under 45% alpha */
const HIGHLIGHTER_COLORS = [
  'FFFF00',
  '00FF00',
  '00FFFF',
  'FF00FF',
  'FF8000',
  '92D050',
  '99D9FF',
  'FFB3D9',
  'E6004C',
  '00B050',
  '0070C0',
  'DDAAFF',
  'FF3300',
  'E6E6E6',
  '999999',
  '000000',
]

export const widthsFor = (kind: InkPreset['kind']): readonly number[] =>
  kind === 'highlighter' ? HIGHLIGHTER_WIDTHS : PEN_WIDTHS
export const colorsFor = (kind: InkPreset['kind']): readonly string[] =>
  kind === 'highlighter' ? HIGHLIGHTER_COLORS : PEN_COLORS

export const defaultInkPresets = (): InkPreset[] => [
  { id: 'p1', kind: 'pen', color: '000000', width: 2 },
  { id: 'p2', kind: 'pen', color: 'C00000', width: 2 },
  { id: 'p3', kind: 'pen', color: '0070C0', width: 3.5 },
  { id: 'p4', kind: 'pencil', color: '000000', width: 3.5 },
  { id: 'p5', kind: 'highlighter', color: 'FFFF00', width: 10 },
]
