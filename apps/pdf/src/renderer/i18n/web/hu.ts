import type { zh } from './zh'
import { en } from './en'

export const hu = {
  ...en,
  webCancel: 'Mégse',
  webConflictTitle: 'A dokumentumot máshol módosították',
  webConflictBody:
    'A módosítások még nincsenek a UniWorkben. Kijelentkezésig ebben a böngészőben maradnak.',
  webConflictOverwrite: 'Felülírás…',
  webConflictReload: 'A legújabb verzió betöltése',
  webConflictNotSaved: 'a dokumentumot máshol módosították',
  webFatalTitle: 'Nem sikerült megnyitni a dokumentumot',
  webFatalBody:
    'A szerkesztés és a mentés le van tiltva. Töltse újra az oldalt, vagy nyissa meg újra a dokumentumot a UniWorkből.',
  webNoHost: 'Ez a szerkesztő a UniWorkben fut. Nyissa meg a dokumentumot a UniWorkből.',
  webViewOnly: 'Csak megtekintés',
  webAppOnlyHint:
    'A funkció használatához nyissa meg a dokumentumot a UniWork Office alkalmazásban',
  webAppOnlyOpen: 'Megnyitás az alkalmazásban',
} satisfies Record<keyof typeof zh, string>
