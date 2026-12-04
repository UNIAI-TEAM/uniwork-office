import type { zh } from './zh'

export const hu = {
  algMenu: 'Hozzáférési napló',
  algTitle: 'Hozzáférési napló',
  algDescription:
    'Megmutatja, ki tekintette meg, töltötte le vagy nyitotta meg hivatkozással a dokumentumot. Csak a kezelők láthatják.',
  algManageOnly: 'A hozzáférési napló olvasásához kezelési jogosultság szükséges.',
  algLoading: 'Napló betöltése…',
  algError: 'Nem sikerült betölteni a hozzáférési naplót.',
  algEmpty: 'Még nincs rögzített hozzáférés.',
  algFilterLabel: 'Művelet',
  algFilterAll: 'Összes művelet',
  algActionView: 'Megtekintés',
  algActionDownload: 'Letöltés',
  algActionExport: 'Exportálás',
  algActionLinkView: 'Hivatkozással nyitotta meg',
  algActionUnknown: 'Egyéb',
  algActorAnonymous: 'Névtelen',
  algActorSystem: 'Rendszer',
  algActorUnknown: 'Ismeretlen',
  algVersion: '{no}. verzió',
} satisfies Record<keyof typeof zh, string>
