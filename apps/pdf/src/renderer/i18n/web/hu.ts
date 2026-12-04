import type { zh } from './zh'

export const hu = {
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
  webReloaded: 'az alkalmazás betöltötte a legújabb verziót, és elvetette a módosításait',
  webViewOnlyNoSave: 'ez a dokumentum csak olvasható',
  webMergeTitle: 'PDF-ek egyesítése',
  webMergeBody:
    'Kiválasztott PDF-ek száma: {count}. Hozzáad még egy PDF-et, vagy most egyesíti a fájlokat?',
  webMergeAdd: 'Újabb PDF hozzáadása',
  webMergeNow: 'Egyesítés most',
  webSaveNetwork: 'A UniWork nem érhető el. Ellenőrizze a kapcsolatot, és próbálja újra.',
  webSaveTimeout: 'A mentés túl sokáig tartott. Ellenőrizze a kapcsolatot, és próbálja újra.',
  webAppOnlyHint:
    'A funkció használatához nyissa meg a dokumentumot a UniWork Office alkalmazásban',
  webAppOnlyOpen: 'Megnyitás az alkalmazásban',
  webAppOnlyOcr:
    'Ez a PDF beszkennelt oldalakat tartalmaz. A szövegfelismerés (OCR) itt nem érhető el.',
  webAppOnlyConvert: 'Itt nem alakíthat át PDF-et Word-, Excel- vagy PowerPoint-fájllá.',
  webAppOnlyRedact:
    'A kitakarás, vagyis a megjelölt tartalom végleges eltávolítása itt nem érhető el.',
} satisfies Record<keyof typeof zh, string>
