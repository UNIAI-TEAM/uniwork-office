import type { zh } from './zh'

export const hu = {
  webConflictTitle: 'A bemutatót máshol módosították',
  webConflictBody:
    'A módosítások még nincsenek a UniWorkben. Kijelentkezésig ebben a böngészőben maradnak.',
  webConflictOverwrite: 'Felülírás…',
  webConflictReload: 'A legújabb verzió betöltése',
  webConflictNotSaved: 'a bemutatót máshol módosították',
  webDiscardTitle: 'Elveti a nem mentett módosításokat?',
  webDiscardBody:
    'A bemutató nem mentett módosításokat tartalmaz. Ha másik fájlt nyit meg, a módosítások elvesznek.',
  webDiscard: 'Elvetés és megnyitás',
  webCancel: 'Mégse',
  webOk: 'OK',
  webFatalTitle: 'Nem sikerült megnyitni a bemutatót',
  webFatalBody:
    'Nem sikerült betölteni a fájlt a UniWorkből. Zárja be ezt a lapot, és próbálja újra.',
  webRefusedTooLarge: 'Ez a bemutató túl nagy vagy túl összetett ahhoz, hogy a böngésző megnyissa.',
  webRefusedTooComplex:
    'A bemutató túl összetett a böngészőben való megnyitáshoz. Összetevők száma: {parts}, a megengedett maximum: {limit}.',
  webRefusedOutOfMemory: 'A bemutató túl nagy: megnyitás közben elfogyott a böngésző memóriája.',
  webNoHost: 'Ez a szerkesztő a UniWorkben fut. Nyissa meg a bemutatót a UniWorkből.',
  webLegacyPpt:
    'Ez egy régi .ppt fájl, amelyet a böngésző nem tud megnyitni. Először mentse .pptx formátumban a PowerPointban.',
  webEncryptedPptx: 'Ez a bemutató jelszóval védett, ezért nem nyitható meg a böngészőben.',
  webCommentAuthor: 'Felhasználó',
  webExternalMedia: 'A hivatkozott külső médiafájlok csak az asztali alkalmazásban játszhatók le.',
  webReadOnly: 'Ez a bemutató csak olvasható.',
  webSaveNetwork: 'A UniWork nem érhető el. Ellenőrizze a kapcsolatot, és próbálja újra.',
  webSaveTimeout: 'A mentés túl sokáig tartott. Ellenőrizze a kapcsolatot, és próbálja újra.',
  webFullscreenHint: 'A teljes képernyőhöz kattintson, vagy nyomjon meg egy billentyűt.',
} satisfies Record<keyof typeof zh, string>
