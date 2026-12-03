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
  webViewOnlyNotSaved: 'Ez a dokumentum csak olvasható, ezért nem menthető',
  webNotUtf8:
    'Ez a fájl nem UTF-8 kódolású szöveg. Csak olvasásra nyílik meg, így a mentés nem módosíthatja a fájl bájtjait',
  webDraftTitle: 'Visszaállítja a nem mentett módosításokat?',
  webDraftBody:
    'A böngésző megőrizte a dokumentum nem mentett módosításait. Visszaállítja vagy elveti őket?',
  webDraftOlder:
    'A másolat a dokumentum egy korábbi verzióján alapul. A másolat mentése felülírja az újabb verziót.',
  webDraftSavedAt: 'A másolat mentésének ideje',
  webDraftKept: 'A böngésző a kijelentkezésig megőrzi a másolatot.',
  webDraftRestore: 'Visszaállítás',
  webDraftDiscard: 'Elvetés',
  webSaveNetwork: 'A UniWork nem érhető el. Ellenőrizze a kapcsolatot, és próbálja újra.',
  webSaveTimeout: 'A mentés túl sokáig tartott. Ellenőrizze a kapcsolatot, és próbálja újra.',
  webClose: 'Bezárás',
  webSaveUnauthorized:
    'Lejárt a UniWork-munkamenete. Jelentkezzen be újra, majd próbálja ismét menteni a dokumentumot.',
  webSaveForbidden: 'Nincs jogosultsága a dokumentum mentéséhez.',
  webSaveNotFound: 'A dokumentum már nem létezik, vagy áthelyezték.',
  webSaveTooLarge: 'A dokumentum túl nagy a mentéshez.',
  webSaveRateLimited: 'Túl sok kérés érkezett. Várjon egy kicsit, és próbálja újra.',
  webSaveServer: 'A UniWork nem tudta menteni a dokumentumot. Próbálja újra egy kis idő múlva.',
  webSaveFailedGeneric: 'Nem sikerült menteni a dokumentumot. Próbálja újra.',

  // S5 conflict dialog and S6 new-version bar (U-02 closed catalogue; same text as the desktop sync shard)
  // S5 conflict dialog (web only)
  webConflictBodySafe:
    'A módosítások még nincsenek a UniWorkben. Kijelentkezésig ebben a böngészőben maradnak.',
  uwConflictReloadWebBody:
    'A böngésző ütközés esetén nem őrzi meg a piszkozatot. Töltse le a saját verzióját, hogy később másolhasson belőle, vagy vesse el a módosításait.',
  uwConflictDownloadThenReload: 'Saját verzió letöltése, majd újratöltés',
  uwConflictDiscardThenReload: 'Módosítások elvetése és újratöltés',
  uwConflictMineFileSuffix: '(saját verzió)',
  uwConflictDownloadCheck:
    'A böngésző megkapta a fájlt. Ellenőrizze, hogy a fájl mentése sikerült-e, majd válassza az „Újratöltés” lehetőséget.',
  uwConflictSessionWeb:
    'A munkamenete lejárt, ezért nem történt felülírás. A módosításai megmaradtak ebben a böngészőben. Jelentkezzen be újra, majd próbálja ismét.',
  uwConflictTooLarge:
    'A saját verziója meghaladja a UniWork méretkorlátját, ezért a felülírás nem sikerült.',
  uwConflictDownloadTooLarge:
    'A saját verziója meghaladja a UniWork méretkorlátját, ezért innen nem tölthető le.',
  uwConflictDownloadFailed:
    'Nem sikerült letölteni a saját verzióját, ezért a dokumentum nem töltődött újra. Próbálja újra.',
  uwConflictOfflineWeb:
    'Nincs internetkapcsolat. Ehhez a művelethez a weben kapcsolat szükséges. A módosításai megmaradnak ebben a böngészőben.',

  // S5 conflict dialog: two-column table
  uwConflictColMine: 'Saját verzió',
  uwConflictColServer: 'A UniWorkben lévő verzió',
  uwConflictRowVersion: 'Verzió',
  uwConflictRowTime: 'Idő',
  uwConflictRowBy: 'Mentette',
  uwConflictMineUnsaved: 'Ön (nincs mentve)',
  uwConflictBasedOn: 'alapja: {n}. verzió',

  // S5 conflict dialog: step 1 extras, confirmation step and results
  uwConflictViewDiff: 'Eltérések megtekintése',
  uwConflictDiffPending: 'Összehasonlítás…',
  uwConflictDiffFailed: 'Most nem sikerült összehasonlítani a verziókat. Próbálja újra később.',
  uwConflictNoEdit: 'Már nincs jogosultsága a dokumentum szerkesztéséhez.',
  uwConflictOverwriteTitle: 'Felülírja a dokumentumot a saját verziójával?',
  uwConflictOverwriteConfirm:
    'A UniWork az Ön példányából létrehozza a következő verziót: {next}. A(z) {author} által mentett {server}. verzió megmarad a verzióelőzményekben.',
  uwConflictOverwriteGo: 'Felülírás',
  uwConflictBack: 'Vissza',
  uwConflictHeadMoved:
    'Közben a(z) {n}. verzió került a UniWorkbe. A táblázat frissült. Válasszon újra.',
  uwConflictReloadTitle: 'A legújabb verzió betöltése',
  uwConflictReloadGo: 'Újratöltés',
  uwConflictSaveCopy: 'Másolat mentése…',
  uwConflictSaveCopyName: '{name} (másolat)',
  uwConflictSaveCopyTitle: 'Másolatként menti a dokumentumot?',
  uwConflictSaveCopyConfirm:
    'A UniWork a saját verziójából új dokumentumot hoz létre. A tulajdonos és a jogosultságok megegyeznek a jelenlegi dokumentuméval. A jelenlegi dokumentum és a(z) {author} által mentett {server}. verzió változatlan marad.',
  uwConflictSaveCopyGo: 'Másolat létrehozása',
  uwConflictSaveCopyDone:
    'A saját verziója új dokumentumként mentve: {title}. Ez a dokumentum nem változott. Továbbra is újratöltheti vagy felülírhatja.',
  uwConflictSaveCopyFailed:
    'Nem sikerült létrehozni a másolatot. A módosítások megmaradtak; próbálja újra.',
  uwConflictSaveCopyOffline:
    'Nincs internetkapcsolat. A másolat létrehozásához kapcsolat szükséges. A módosításai megmaradtak.',
  uwConflictReloadFailed:
    'Nem sikerült betölteni a legújabb verziót. A dokumentum nem változott. Próbálja újra.',
  uwConflictOverwriteFailed:
    'Nem sikerült felülírni a dokumentumot. A dokumentum nem változott. Próbálja újra.',
  uwConflictClose: 'Bezárás',

  // S6 new-version bar
  uwRemoteRegion: 'Új verzió',
  uwRemoteUpdated: 'Frissítve a(z) {n}. verzióra. Mentette: {author}, {time}.',
  uwRemoteUpdatedNoRev: 'A dokumentum frissült a UniWorkben lévő legújabb verzióra.',
  uwRemoteNewerDirty:
    'Újabb verzió érhető el a UniWorkben: {n}. A dokumentum nem töltődött újra, mert vannak nem mentett módosításai.',
  uwRemoteNewerAi:
    'Újabb verzió érhető el a UniWorkben: {n}. A dokumentum nem töltődött újra, mert a UniWork AI még dolgozik. Az AI eredményei csak a megnyitott példányra vonatkoznak.',
  uwRemoteNowClean:
    'Ön minden módosítást visszavont. A UniWorkben lévő {n}. verzió újabb a megnyitott példánynál.',
  uwRemoteStopAiConfirm:
    'Leállítja a UniWork AI-t az újratöltéshez? Az AI eddigi módosításai a megnyitott példányhoz tartoznak.',
  uwRemoteWaitCommit: 'Mentés folyamatban. A dokumentumot a mentés befejezése után töltheti újra.',
  uwRemoteReload: 'A legújabb verzió betöltése…',
  uwRemoteLater: 'Később',
  uwRemoteClose: 'Bezárás',
  uwRemoteReloadFailed:
    'Nem sikerült betölteni a(z) {n}. verziót. Továbbra is az előző verzió látható.',
  uwRemoteDeleted: 'A dokumentumot törölték a UniWorkben. A sorba állított mentések leálltak.',
  uwAuthorFallback: 'egy tag',
  uwLockRegion: 'A dokumentum állapota',
  uwActRetry: 'Újra',

  // S6 new-version bar (web only)
  uwRemoteRevokedWeb:
    'Már nincs hozzáférése a dokumentumhoz. A mentés leállt. A nem mentett módosításai a kijelentkezésig megmaradnak ebben a böngészőben.',
  uwRemoteOrgBlockedWeb:
    'Nem sikerült menteni. Ok: {reason}. A nem mentett módosításai a kijelentkezésig megmaradnak ebben a böngészőben.',

  // {reason} of uwRemoteOrgBlockedWeb
  uwReasonArchived: 'a dokumentumot archiválták',
  uwReasonSuspended: 'a szervezet működését felfüggesztették',
  uwReasonDeactivated: 'a fiókját inaktiválták ebben a szervezetben',

  webSizeWarnChip: 'A dokumentum mérete közelít a(z) {max} korláthoz (jelenleg {size}).',
  webSaveBlockTitle: 'Nem sikerült menteni a UniWorkbe',
  webSaveBlockBody:
    'A dokumentum mérete meghaladja a(z) {max} korlátot. A módosításai megmaradtak. Töltse le a saját példányát a számítógépre, majd csökkentse a képek méretét, vagy ossza fel a dokumentumot.',
  webSaveBlockDownload: 'Saját példány letöltése',
  uwConflictTooLargeWithLimit:
    'A saját verziója meghaladja a(z) {max} korlátot (jelenleg {size}). A fájl méretének csökkentéséhez zárja be ezt a párbeszédpanelt.',
  uwConflictTooLargeWithLimitDownload:
    'A saját verziója meghaladja a(z) {max} korlátot (jelenleg {size}). A fájl méretének csökkentéséhez zárja be ezt a párbeszédpanelt. A saját verziója letöltéséhez válassza „A legújabb verzió betöltése” lehetőséget.',
  uwConflictSaveCopyTooLarge:
    'A saját verziója meghaladja a UniWork méretkorlátját, ezért nem sikerült létrehozni a másolatot. A fájl méretének csökkentéséhez zárja be ezt a párbeszédpanelt.',
  uwConflictSaveCopyTooLargeDownload:
    'A saját verziója meghaladja a UniWork méretkorlátját, ezért nem sikerült létrehozni a másolatot. A fájl méretének csökkentéséhez zárja be ezt a párbeszédpanelt. A saját verziója letöltéséhez válassza „A legújabb verzió betöltése” lehetőséget.',
  uwConflictSaveCopyTooLargeWithLimit:
    'A saját verziója meghaladja a(z) {max} korlátot (jelenleg {size}), ezért nem sikerült létrehozni a másolatot. A fájl méretének csökkentéséhez zárja be ezt a párbeszédpanelt.',
  uwConflictSaveCopyTooLargeWithLimitDownload:
    'A saját verziója meghaladja a(z) {max} korlátot (jelenleg {size}), ezért nem sikerült létrehozni a másolatot. A fájl méretének csökkentéséhez zárja be ezt a párbeszédpanelt. A saját verziója letöltéséhez válassza „A legújabb verzió betöltése” lehetőséget.',
} satisfies Record<keyof typeof zh, string>
