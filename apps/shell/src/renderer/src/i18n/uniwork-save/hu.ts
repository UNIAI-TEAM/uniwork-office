import type { zh } from './zh'

export const hu = {
  usMyFolder: 'Saját mappa',
  usPrivateTag: 'Privát',
  usDialogTitle: 'Adjon nevet a dokumentumnak',
  usHint:
    'Ez az első mentés. A későbbi mentések ugyanezt a nevet használják. A módosításhoz válassza a Mentés másként parancsot.',
  usName: 'Név',
  usLocation: 'Hely',
  usSavingIn: 'Mentés helye: {folder}',
  usMyFolderPrivate: 'Privát, csak Ön láthatja',
  usChange: 'Módosítás',
  usSave: 'Mentés',
  usFirstTitle: 'A dokumentum elnevezése',
  usFirstHint: 'Később átnevezheti vagy áthelyezheti.',
  usClose: 'Bezárás',
  usPickTitle: 'Mentési hely kiválasztása',
  usBack: 'Vissza az elnevezéshez',
  usSearchFolders: 'Keresés a mappákban',
  usChooseFolder: '„{folder}” kiválasztása',
  usSelected: 'Kiválasztva',
  usRootBlocked: 'Mappa kiválasztása',
  usErrInvalidDestination: 'Ide nem lehet menteni. Válasszon másik mappát.',
  usErrMyFolderLocked:
    'A Saját mappa egy személyes rendszermappa; nem nevezhető át, nem osztható meg, nem helyezhető át és nem tehető a kukába.',
  usErrFlushFailed:
    'A dokumentumot még nem sikerült az eszközre írni. Először mentse a dokumentumot, majd próbálja újra.',
  usErrBindFailed:
    '„{title}” létrejött ({id}), de nem sikerült ehhez a laphoz kapcsolni. A dokumentum a kukába került, ahonnan visszaállítható.',
  usErrOrphaned:
    '„{title}” létrejött a UniWorkben ({id}), de nem sikerült ehhez a laphoz kapcsolni vagy a kukába helyezni. Használja vagy törölje a dokumentumot a UniWorkben.',
  usErrMadeEarlier:
    'Egy korábbi mentés már létrehozta ezt a dokumentumot a UniWorkben. Nyissa meg a UniWorkből, vagy mentse más néven új dokumentum létrehozásához.',
  usErrAlreadyBound: 'Ez a lap már UniWork-dokumentumhoz kapcsolódik. Mentse a szokásos módon.',
  usErrNotFound:
    'A mentendő fájl vagy a kiválasztott mappa nem található. Válassza ki újra a mentési helyet, majd próbálja újra.',
  usShareToggle: 'Megosztás a munkaterülettel',
  usShareHint: 'A munkaterület minden tagja megtekintheti ezt a dokumentumot',
  usShareAlready: 'Már meg van osztva a munkaterülettel',
  usShareFailed: 'Nem sikerült megosztani. Ellenőrizze a címzettet és a jogosultsági szintet.',
} satisfies Record<keyof typeof zh, string>
