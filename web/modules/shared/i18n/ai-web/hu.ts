import type { zh } from './zh'
import { en } from './en'

export const hu = {
  ...en,
  aiWebClose: 'Bezárás',
  aiWebStateSessionTitle: 'Lejárt munkamenet',
  aiErrWorkbookTooLarge:
    'Ez a munkafüzet túl nagy a webes AI használatához. Nyissa meg a UniWork Office alkalmazásban.',
} satisfies Record<keyof typeof zh, string>
