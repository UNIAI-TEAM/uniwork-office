import type { zh } from './zh'

export const hu = {
  // S1 save pill: chips and tooltips
  uwChipQueued: 'Mentés a sorban · még nincs a UniWorkben',
  uwChipQueuedNewer: 'Mentés a sorban · újabb módosítások',
  uwChipPausedAdmin: 'Mentés a sorban · a küldés szünetel',
  uwChipReconciling: 'Az utolsó mentés ellenőrzése…',
  uwChipReconcileStuck: 'A mentés megerősítéséhez segítség szükséges',
  uwErrReconcileStuck: 'A mentés megerősítéséhez forduljon az ügyfélszolgálathoz.',
  uwChipRemoteNewer: 'Újabb verzió a UniWorkben',
  uwTipQueued:
    'Mentés ideje: {time}. A mentés megmarad ezen a számítógépen, és amint lehet, az alkalmazás elküldi.',
  uwTipQueuedNewer:
    'A(z) {time} időpontban készült mentés küldésre vár. A későbbi módosítások nincsenek benne.',
  uwTipPausedAdmin:
    'A rendszergazda szünetelteti a küldést. A mentés megmarad ezen a számítógépen.',
  uwTipPausedUser:
    'Ön szünetelteti a küldést. A(z) {time} időpontban készült mentés ezen a számítógépen marad. A küldést a szinkronizálási központban folytathatja.',
  uwTipReconciling:
    'Még nem biztos, hogy az utolsó mentés megérkezett a UniWorkbe. Az alkalmazás ezt ellenőrzi; nem hoz létre másodpéldányt.',
  uwTipRemoteNewer: 'A dokumentum nem töltődött újra, mert vannak nem mentett módosításai.',
  uwTipFailed:
    'A mentés nem indul újra automatikusan. Ok: {reason}. A módosítások megmaradnak ezen a számítógépen.',
  uwTipWaitAi: 'A mentés az AI aktuális lépése után indul.',
  uwTipWaitAiLong:
    'Az AI még nem fejezte be az aktuális lépést. Ha most szeretne menteni, állítsa le az AI-t.',

  // S1 / S4 actions and queue popover
  uwActViewQueue: 'Várólista megtekintése',
  uwActSaveAgain: 'Mentés újra',
  uwActStopAi: 'AI leállítása',
  uwActBack: 'Vissza',
  uwQueuePopWaiting: 'Mentésre vár: {time} időpontból (alapja a(z) {base}. verzió)',
  uwQueuePopNewer: 'Azóta újabb módosítások történtek — még nincsenek elküldve',
  uwQueueBlockedSave: 'Az utolsó mentése még várakozik. Újra menthet, amint az befejeződik.',
  uwQueueFull:
    'A számítógép szinkronizálási tárhelye megtelt, ezért a mentés nem került a várólistára. A módosítások továbbra is a megnyitott ablakban vannak; szabadítson fel helyet a szinkronizálási központban.',
  uwQueueOpenCenter: 'Szinkronizálási központ megnyitása',
  uwQueueCancel: 'Mentés megszakítása…',
  uwQueueCancelConfirm:
    'Megszakítja a várakozó mentést? A módosítások megmaradnak ezen a számítógépen; a UniWorkben lévő dokumentum nem változik.',
  uwQueueCancelGo: 'Mentés megszakítása',
  uwQueueCancelled: 'A várakozó mentés megszakítva. A módosítások megmaradnak ezen a számítógépen.',

  // {reason} fragments of the blocked/failed rows (the existing uwReason* keys stay in the uniwork-documents shard)
  uwReasonSession: 'jelentkezzen be újra',
  uwReasonSignedOut: 'kijelentkezett',
  uwReasonForeign: 'másik fiókhoz tartozik',
  uwReasonArchived: 'a dokumentum a kukában van',
  uwReasonSuspended: 'a szervezet fel van függesztve',
  uwReasonDeactivated: 'a fiókja ki van kapcsolva ebben a szervezetben',
  uwReasonLease: 'az offline hozzáférés lejárt',
  uwReasonKeystore: 'a számítógép kulcstára zárolva van',
  uwReasonClock: 'az órát visszaállították',
  uwReasonStoreFull: 'a számítógép szinkronizálási tárhelye megtelt',
  uwReasonStoreNewer: 'az alkalmazás újabb verziójára van szükség',

  // S2 queue-row badges
  uwBadgeQueued: 'Várakozik',
  uwBadgeWaitNetwork: 'Hálózatra vár',
  uwBadgePausedUser: 'Ön szünetelteti',
  uwBadgePausedAdmin: 'A rendszergazda szünetelteti',
  uwBadgeSending: 'Küldés',
  uwBadgeReconciling: 'Ellenőrzés',
  uwBadgeReconcileStuck: 'Segítség szükséges',
  uwBadgeConflict: 'Ütközés',
  uwBadgeBlocked: 'Letiltva',
  uwBadgeLocked: 'Zárolt',
  uwBadgeRevoked: 'Nincs hozzáférés',
  uwBadgeDeleted: 'Törölve',
  uwBadgeReconnect: 'Újracsatlakozás szükséges',
  uwBadgeKeystore: 'A kulcstár zárolva',
  uwBadgeFailed: 'Nem sikerült elküldeni',
  uwBadgeSaved: 'Mentve',
  uwBadgeKeptDraft: 'Megőrzött piszkozat',
  uwBadgeMoved: 'Áthelyezve',
  uwBadgeArchived: 'A kukában',

  // S2 queue-row details
  uwRowQueued: 'Mentve: {time} · alapja a(z) {base}. verzió · {size}',
  uwRowWaitNetwork: 'Kapcsolódáskor elküldi',
  uwRowPausedUser: 'A „Küldés folytatása” választásakor elküldi',
  uwRowPausedAdmin: 'Elküldi, amikor a rendszergazda újra engedélyezi a küldést',
  uwRowUploading: 'Feltöltés: {done} / {total}',
  uwRowCommitting: 'Verzió létrehozása',
  uwRowReconciling:
    'A(z) {time} időpontban történt küldés eredménye még nem ismert. Ellenőrzés a UniWorkben.',
  uwRowReconcileStuck:
    'Eddigi ellenőrzések: {count}, még nincs eredmény. Az alkalmazás nem küldi el újra; küldje el a támogatási kódot a rendszergazdának.',
  uwStuckDiscardConfirm:
    'Elveti ezt a mentést? Ha már megérkezett a UniWorkbe, az a verzió megmarad; az Ön példánya piszkozatként megmarad a szinkronizálási központban.',
  uwRowConflict: 'A(z) {n}. verziót {author} mentette ekkor: {time}',
  uwRowFailed: 'Nem sikerült elküldeni: {reason}',
  uwRowBlocked: 'Nem lehet menteni: {reason}',
  uwRowCommitted: '{n}. verzió · {time}',
  uwRowKeptDraft: 'Megőrizve az újratöltéskor: {time}',
  uwRowMoved: 'A dokumentum a(z) {workspace} munkaterületre került',
  uwRowArchived: 'A dokumentumot a kukába helyezték a UniWorkben',

  // S2 row actions
  uwActDiscard: 'Elvetés',
  uwActDiscardSave: 'Mentés elvetése…',
  uwActSendNow: 'Küldés most',
  uwActRecheck: 'Újraellenőrzés',
  uwActGuide: 'Útmutató',
  uwActOpenToResolve: 'Megnyitás a feloldáshoz',
  uwActCopySupport: 'Támogatási kód másolása',
  uwActDownloadMine: 'Saját verzió letöltése',
  uwActOpenDraft: 'Piszkozat megnyitása',
  uwActDiscardDraft: 'Piszkozat elvetése…',
  uwActSignInAgain: 'Újbóli bejelentkezés',
  uwActSignIn: 'Bejelentkezés',
  uwActSwitchAccount: 'Fiókváltás',
  uwActReconnect: 'Újracsatlakozás',
  uwActDetails: 'Részletek',
  uwActOpen: 'Megnyitás',
  uwDiscardDraftConfirm:
    'Elveti ezt a piszkozatot? A módosításai törlődnek erről a számítógépről, és nem állíthatók vissza.',

  // Sign-out prompt
  uwSignOutTitle: 'Kijelentkezik a UniWorkből?',
  uwSignOutBody:
    'Nem mentett módosításokat vagy várakozó mentéseket tartalmazó dokumentumok: {count}. Zárolva maradnak ezen a számítógépen, és csak az Ön fiókjával nyithatók meg újra.',
  uwSignOutKeystore:
    'A számítógép kulcstára zárolva van, ezért a nem mentett módosítások csak a megnyitott ablakokban léteznek. Ha most kijelentkezik, ezek elvesznek; a már titkosítva tárolt adatok megmaradnak. A módosítások megőrzéséhez először oldja fel a számítógép zárolását.',
  uwSignOutGo: 'Kijelentkezés',
  uwSignOutWaiting: 'A folyamatban lévő mentés befejezése kijelentkezés előtt…',
  uwSignOutCaptureFailed:
    'Néhány nem mentett módosítást nem sikerült időben megőrizni; a legutóbb mentett vagy automatikusan mentett verzió megmarad a fiókjához.',
  uwSignOutTimedOut:
    'Nem sikerült időben megerősíteni a kijelentkezést; lehet, hogy fiókja még be van jelentkezve. Próbálja újra.',
  uwSwitchLostTitle: 'Az előző fiók néhány nem mentett módosítása elveszett',
  uwSwitchLostBody:
    'Egy másik fiók jelentkezett be ezen a számítógépen, ezért az előző fiókot zároltuk. Azon dokumentumok száma, amelyek nem mentett módosításait nem sikerült megőrizni: {count}. Minden más zárolva marad ezen a számítógépen az előző fiók számára.',
  uwSwitchLostOk: 'OK',

  // S2 sync center
  uwSyncTitle: 'Szinkronizálási központ',
  uwSyncOpenFromSettings: 'Szinkronizálási központ',
  uwSyncOnline: 'Kapcsolódva a UniWorkhöz · szinkronizálva: {time}',
  uwSyncOffline: 'Offline · utoljára szinkronizálva: {time}',
  uwSyncOnlineNoTime: 'Kapcsolódva a UniWorkhöz',
  uwSyncOfflineNoTime: 'Offline',
  uwSyncPaused: 'A küldés szünetel — az új mentések várakozni fognak',
  uwSyncAdminPaused:
    'A rendszergazda szünetelteti a küldést. A mentések megmaradnak ezen a számítógépen.',
  uwSyncFeedOff:
    'Az új verziókról szóló értesítések szünetelnek. A UniWork mentéskor továbbra is ellenőrzi az ütközéseket.',
  uwSyncResynced: 'Teljes újraszinkronizálás: {time}',
  uwSyncResyncFailed:
    'Többszöri próbálkozásra sem sikerült újraszinkronizálni. Az új verziókról szóló értesítések szünetelnek; a UniWork mentéskor továbbra is ellenőrzi az ütközéseket.',
  uwSyncSignedOut: 'Ön kijelentkezett. Ezen a számítógépen továbbra is zárolt elemek: {count}.',
  uwSyncSignedOutEmpty: 'Ön kijelentkezett.',
  uwSyncSessionExpired: 'A munkamenete lejárt. A küldés folytatásához jelentkezzen be újra.',
  uwSyncOtherOrg: 'Másik szervezetben várakozó mentések: {count}',
  uwSyncStoreBudget: 'Szinkronizálási tárhely ezen a számítógépen: {used} / {cap}',
  uwSyncStoreError: 'Nem sikerült beolvasni a számítógép várólistáját. Semmi sem törlődött.',
  uwSyncNow: 'Szinkronizálás most',
  uwSyncPause: 'Küldés szüneteltetése',
  uwSyncResume: 'Küldés folytatása',
  uwSyncNowOffline: 'A szinkronizáláshoz kapcsolat szükséges.',
  uwSyncTabAttention: 'Figyelmet igényel',
  uwSyncTabQueue: 'Mentésre vár',
  uwSyncTabOffline: 'Offline elérhető',
  uwSyncTabRecent: 'Legutóbbi mentések',
  uwSyncTabCount: '{label}: {count}',
  uwSyncColDoc: 'Dokumentum',
  uwSyncColState: 'Állapot',
  uwSyncColDetail: 'Részletek',
  uwSyncColActions: 'Műveletek',
  uwSyncMoreActions: 'További műveletek: {doc}',
  uwSyncEmptyQueue: 'Semmi sem vár mentésre.',
  uwSyncEmptyAttention: 'Semmi sem igényel figyelmet.',
  uwSyncEmptyRecent: 'Nincsenek újabb mentések.',
  uwSyncActionFailed: 'Nem sikerült. Semmi sem törlődött; próbálja újra.',
  uwSyncRowAnnounce: '{doc}: {state}',

  // S3 offline library
  uwOfflinePin: 'Elérhetővé tétel offline használatra',
  uwOfflineUnpin: 'Offline példány eltávolítása',
  uwOfflineUnpinShort: 'Rögzítés feloldása',
  uwOfflineAdd: 'Dokumentumok hozzáadása…',
  uwOfflineUsage: '{used} / {cap} tárhely használatban ezen a számítógépen',
  uwOfflineEmpty: 'Még nincs offline elérhető dokumentum.',
  uwOfflineCapReached:
    'Az offline könyvtár ezen a számítógépen elérte a korlátját ({cap}, legfeljebb {maxDocs} dokumentum). Távolítson el egy offline példányt egy újabb hozzáadásához.',
  uwOfflineReady: 'Offline elérhető',
  uwOfflineBadgeWaiting: 'Hálózatra vár',
  uwOfflineBadgeDownloading: 'Letöltés',
  uwOfflineBadgeVerifying: 'Ellenőrzés',
  uwOfflineBadgeUpdate: 'Frissítés érhető el',
  uwOfflineBadgeInterrupted: 'Még nem áll készen',
  uwOfflineBadgeDiskFull: 'Nincs elég hely',
  uwOfflineBadgeCorrupt: 'Sérült letöltés',
  uwOfflineBadgeLeaseSoon: 'Az offline hozzáférés hamarosan lejár',
  uwOfflineBadgeViewOnly: 'Offline elérhető · csak megtekintés',
  uwOfflineRowWaiting: 'Kapcsolódáskor letölti',
  uwOfflineRowProgress: '{done} / {total}',
  uwOfflineRowProgressAria: '{done} / {total}',
  uwOfflineRowVerifying: 'Sértetlenség ellenőrzése',
  uwOfflineRowReady: '{n}. verzió · {size} · offline hozzáférés eddig: {datetime}',
  uwOfflineRowUpdate:
    'A(z) {n}. verzió kapcsolódáskor letöltődik; a(z) {old}. verzió továbbra is használható',
  uwOfflineRowUpdateKept:
    'Nem sikerült frissíteni a(z) {n}. verzióra: {reason}. A(z) {old}. verzió továbbra is használható.',
  uwOfflineRowInterrupted:
    'A letöltés megszakadt. A korábbi példány (ha van) továbbra is használható.',
  uwOfflineRowDiskFull: 'Még {size} hely szükséges. A korábbi példány megmarad.',
  uwOfflineRowCorrupt: 'A sérült példány eltávolítva. Töltse le újra.',
  uwOfflineRowLeaseSoon: 'A megújításhoz csatlakozzon {datetime} előtt',
  uwOfflineRowRevoked:
    'Már nincs hozzáférése ehhez a dokumentumhoz. A letöltött példány eltávolítva; a piszkozatok zárolva maradnak.',
  uwOfflineRowDeleted:
    'A dokumentumot törölték a UniWorkben. A letöltött példány eltávolítva; a piszkozatok zárolva maradnak.',
  uwOfflineRowArchived:
    'A dokumentumot a kukába helyezték; a helyi példány az offline hozzáférés lejártáig megnyitható.',
  uwOfflineRowMoved:
    'Áthelyezve a(z) {workspace} munkaterületre; a helyi példány továbbra is használható.',
  uwOfflineRowViewOnly: '{n}. verzió · csak megtekintés · offline hozzáférés eddig: {datetime}',
  uwOfflineReadyAnnounce: 'Offline elérhető: {doc}',
  uwOfflineUnpinConfirm:
    'A letöltött példány törlődik erről a gépről. A piszkozatok és a mentésre váró módosítások megmaradnak.',
  uwOfflineCancelDownload: 'Letöltés megszakítása',
  uwOfflineDownloadNow: 'Letöltés most',
  uwOfflineOpenFolder: 'Tárolási mappa megnyitása',

  // S11 lock panel and second window (uwLockNewerStore* live in the uniwork-documents shard)
  uwLockLeaseTitle: 'Újracsatlakozás szükséges',
  uwLockKeystoreTitle: 'A számítógép kulcstára zárolva van',
  uwLockClockTitle: 'Időellenőrzés szükséges',
  uwLockRevokedTitle: 'Nincs hozzáférés',
  uwLockDeletedTitle: 'Dokumentum törölve',
  uwLockForeignTitle: 'Másik fiókhoz tartozik',
  uwLockOrgTitle: 'Ebben a szervezetben nem nyitható meg',
  uwLockExpired:
    'Az offline hozzáférés lejárt. A tartalom titkosítva marad; csatlakozzon az újbóli megnyitáshoz.',
  uwLockLibraryOff:
    'A rendszergazda kikapcsolta az offline dokumentumokat, ezért az offline hozzáférés nem újítható meg. A piszkozatok zárolva maradnak a szinkronizálási központban.',
  uwLockKeystore:
    'A számítógép kulcstára zárolva van, ezért a titkosított tartalom nem nyitható meg. Oldja fel a zárolást, majd próbálja újra; semmi sem törlődött.',
  uwLockClock:
    'A számítógép óráját visszaállították, ezért az offline hozzáférés zárolva van. Csatlakozzon, hogy a UniWork ellenőrizhesse az időt.',
  uwLockForeign:
    'Ez a dokumentum egy másik fiókhoz tartozik ezen a számítógépen. A megnyitáshoz váltson arra a fiókra.',
  uwLockSuspended:
    'A szervezet fel van függesztve. A tartalom titkosítva marad; forduljon a rendszergazdához.',
  uwLockDeactivated:
    'A fiókja ki van kapcsolva ebben a szervezetben. A tartalom titkosítva marad; forduljon a rendszergazdához.',
  uwLockSignedOutTitle: 'Ön kijelentkezett',
  uwLockSignedOut:
    'A tartalom zárolva marad ezen a számítógépen. Az újbóli megnyitáshoz jelentkezzen be ugyanazzal a fiókkal.',
  uwLockRegion: 'Dokumentum állapota',
  uwLockWhileOpen:
    'A dokumentumot megnyitott állapotban zárolták. A nem mentett módosítások titkosítva megmaradnak; a zárolás feloldásáig nem menthet és nem másolhat.',
  uwLockWhileOpenRam:
    'A dokumentumot megnyitott állapotban zárolták, és ez a számítógép még nem tudja biztonságosan megőrizni a módosításokat. Csak ebben az ablakban léteznek (csak megtekinthetők); az ablak bezárásakor elvesznek.',
  uwLockOtherWindow:
    'Ez a dokumentum egy másik ablakban szerkesztésre meg van nyitva. Ebben az ablakban csak megtekinthető.',
  uwLockOtherWindowGone:
    'A dokumentumot szerkesztő ablak nem válaszol. Ebben az ablakban folytathatja a szerkesztést.',
  uwLockGoToWindow: 'Váltás arra az ablakra',
  uwLockTakeEdit: 'Szerkesztés ebben az ablakban',

  // S5 conflict dialog: two-column table
  uwConflictColMine: 'Saját verzió',
  uwConflictColServer: 'A UniWorkben lévő verzió',
  uwConflictRowVersion: 'Verzió',
  uwConflictRowTime: 'Idő',
  uwConflictRowBy: 'Mentette',
  uwConflictMineUnsaved: 'Ön (nincs mentve)',
  uwConflictBasedOn: 'alapja a(z) {n}. verzió',

  // S5 conflict dialog: step 1 extras, confirmation step and results
  uwConflictViewDiff: 'Eltérések megtekintése',
  uwConflictNoEdit: 'Már nincs szerkesztési joga ehhez a dokumentumhoz.',
  uwConflictOverwriteTitle: 'Felülírja a saját verziójával?',
  uwConflictOverwriteConfirm:
    'A UniWork az Ön példányából létrehozza a(z) {next}. verziót. A(z) {author} által mentett {server}. verzió megmarad az előzményekben.',
  uwConflictOverwriteGo: 'Felülírás',
  uwConflictBack: 'Vissza',
  uwConflictHeadMoved:
    'Időközben megérkezett a(z) {n}. verzió a UniWorkbe. A táblázat frissült; válasszon újra.',
  uwConflictReloadTitle: 'A legújabb verzió betöltése',
  uwConflictReloadGo: 'Újratöltés',
  uwConflictSaveCopy: 'Másolat mentése…',
  uwConflictSaveCopyTitle: 'Másolatként menti?',
  uwConflictSaveCopyConfirm:
    'A UniWork új dokumentumot hoz létre az Ön verziójából, ugyanazzal a tulajdonossal és hozzáférési jogokkal, mint ennél a dokumentumnál. A jelenlegi dokumentum és a(z) {author} által mentett {server}. verzió változatlan marad.',
  uwConflictSaveCopyGo: 'Másolat létrehozása',
  uwConflictSaveCopyDone:
    'Az Ön verziója új dokumentumként mentve: {title}. Ez a dokumentum nem változott; továbbra is újratöltheti vagy felülírhatja.',
  uwConflictSaveCopyFailed:
    'Nem sikerült létrehozni a másolatot. A módosítások megmaradtak; próbálja újra.',
  uwConflictSaveCopyNoSeat:
    'Nem hozható létre másolat, mert Ön nem tagja a dokumentum munkaterületének. A módosítások megmaradtak; letöltheti a saját verzióját.',
  uwConflictSaveCopyFolderRefused:
    'Ebben a mappában nem hozhat létre dokumentumokat. Töltse le a saját verzióját.',
  uwConflictDownloadDone:
    'Az Ön verziója mentve erre a számítógépre: {file}. Ez a dokumentum nem változott; továbbra is újratöltheti vagy felülírhatja.',
  uwConflictDownloadFailedDesktop:
    'Nem sikerült menteni a fájlt. A módosítások megmaradtak; próbálja újra.',
  uwConflictSaveCopyOffline:
    'Ön offline van. Másolat létrehozásához kapcsolat szükséges; a módosítások megmaradnak.',
  uwConflictReloadFailed:
    'Nem sikerült betölteni a legújabb verziót. A dokumentum nem változott; próbálja újra.',
  uwConflictOverwriteFailed:
    'Még nem sikerült felülírni. A dokumentum nem változott; próbálja újra.',
  uwConflictClose: 'Bezárás',

  // S5 conflict dialog (desktop)
  uwConflictTitle: 'A dokumentumot máshol módosították',
  uwConflictBody:
    'A módosítások még nincsenek a UniWorkben, és biztonságban vannak ezen a számítógépen.',
  uwConflictReload: 'A legújabb verzió betöltése',
  uwConflictOverwrite: 'Felülírás…',
  uwConflictCancel: 'Mégse',
  uwConflictKeepUnavailable:
    'Ez a számítógép most nem tud piszkozatot megőrizni (a szinkronizálási tárhely megtelt, vagy a kulcstár zárolva van).',
  uwConflictOfflineDesktop:
    'Ön offline van, és a legújabb verzió nincs ezen a számítógépen, ezért még nem tölthető újra.',
  uwConflictReloadDesktopBody:
    'Válassza ki, mi történjen a módosításaival, mielőtt a(z) {n}. verzió betöltődik.',
  uwConflictKeepDraft: 'Saját verzió megőrzése piszkozatként',
  uwConflictDiscard: 'Saját módosítások elvetése',
  uwConflictKeepDraftHint:
    'A piszkozat a szinkronizálási központban marad megtekintésre vagy másolásra; soha nem kerül automatikusan az új verzióba.',
  uwConflictDraftCapReached:
    'Ez a dokumentum elérte a megőrzött piszkozatok korlátját ({cap}). Egy újabb megőrzéséhez vessen el egy régi piszkozatot a szinkronizálási központban.',

  // S6 new-version bar
  uwRemoteRegion: 'Új verzió',
  uwRemoteUpdated: 'Frissítve a(z) {n}. verzióra, mentette: {author}, ekkor: {time}.',
  uwRemoteUpdatedNoRev: 'Frissítve a UniWorkben lévő legújabb verzióra.',
  uwRemoteNewerDirty:
    'Újabb verzió található a UniWorkben ({n}. verzió). Vannak nem mentett módosításai, ezért a dokumentum nem töltődött újra.',
  uwRemoteNewerAi:
    'Újabb verzió található a UniWorkben ({n}. verzió). A UniWork AI fut, ezért a dokumentum nem töltődött újra; az AI eredményei csak a megnyitott példányra vonatkoznak.',
  uwRemoteNowClean:
    'Ön minden módosítást visszavont. A UniWorkben lévő {n}. verzió újabb a megnyitott példánynál.',
  uwRemoteStopAiConfirm:
    'Leállítja a UniWork AI-t az újratöltéshez? Az AI által már elvégzett módosítások a megnyitott példányban maradnak.',
  uwRemoteWaitCommit: 'Várakozás a folyamatban lévő mentés befejezésére; utána folytathatja.',
  uwRemoteReload: 'Legújabb verzió újratöltése…',
  uwRemoteLater: 'Később',
  uwRemoteClose: 'Bezárás',
  uwRemoteReloadFailed:
    'Nem sikerült betölteni a(z) {n}. verziót. Továbbra is a korábbi verziót látja.',
  uwRemoteDeleted: 'Ezt a dokumentumot törölték a UniWorkben. A várakozó mentések leálltak.',
  uwAuthorFallback: 'egy tag',

  // S6 new-version bar (desktop only)
  uwRemoteWaitStuck:
    'A korábbi mentéshez segítség szükséges, ezért még nem töltheti újra és nem írhatja felül a dokumentumot. A megoldáshoz nyissa meg a szinkronizálási központot.',
  uwRemoteRevoked:
    'Már nincs hozzáférése ehhez a dokumentumhoz. A mentés leállt; a nem mentett módosítások zárolva megmaradnak ezen a számítógépen.',
} satisfies Record<keyof typeof zh, string>
