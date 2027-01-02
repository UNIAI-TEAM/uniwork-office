import type { zh } from './zh'

export const hu = {
  aiUniworkProvider: 'Mind',
  aiUniworkCreditsAria: 'Fennmaradó kreditek: {remaining} / {limit}',
  aiUniworkFooterSignIn: 'A Mind használatához jelentkezzen be a UniWorkbe',
  aiUniworkSignedOut: 'Nincs bejelentkezve a UniWorkbe. Jelentkezzen be újra.',
  aiUniworkOff: 'Ebben a dokumentumban a Mind ki van kapcsolva.',
  aiUniworkViewOnly:
    'Csak olvasható: a Mind válaszolhat, de nem szerkesztheti és nem mentheti a dokumentumot.',
  aiUniworkDisclosure:
    'A Mind a megnyitott dokumentum tartalmát, a nem mentett módosításokkal együtt elküldi a UniWorknek és a modellszolgáltatónak, hogy válaszolhasson. Minden futtatás a(z) {org} AI-kreditjeit használja. A Mind nem ment Ön helyett: ellenőrizze az eredményt, majd válassza a Mentés parancsot.',
  aiUniworkItsOrg: 'dokumentumhoz tartozó szervezet',
  aiUniworkDisclosureLabel: 'Mit kap meg a Mind?',
  aiUniworkDisclosureShort:
    'A megnyitott tartalom a nem mentett módosításokkal együtt a UniWorkhöz kerül · A(z) {org} kreditjeit használja',
  aiUniworkLocalFile:
    'A fájl a számítógépén van, nem a UniWorkben. A Mind használatakor a megnyitott fájl tartalma a UniWorkhöz kerül, és a(z) {org} AI-kreditjeit használja. A fájl nem kerül feltöltésre UniWork-dokumentumként.',
  aiUniworkAck: 'Értem',
  aiUniworkLearnMore: 'További információ',
  aiUniworkDetails: 'Részletek',
  aiUniworkSendNeedsAck: 'Küldés előtt olvassa el és fogadja el a tájékoztatót.',
  aiResultAnswer: 'Válasz',
  aiResultClarify: 'Pontosítás szükséges',
  aiResultEdited: 'A dokumentumban módosítva',
  aiResultUnsupported: 'Nem támogatott',
  aiResultError: 'Hiba',
  aiResultEditedHint:
    'Nincs mentve. Visszavonás: Ctrl/⌘+Z. Ha megfelelő, válassza a Mentés parancsot.',
  aiResultViewChanges: 'Módosítások megtekintése',
  aiRunStop: 'Leállítás',
  aiRunSend: 'Küldés',
  aiRunRunning:
    'Folyamatban… A leállításhoz válassza a Leállítás gombot, vagy nyomja meg az Esc billentyűt.',
  aiRunStopped:
    'Leállítva. A már alkalmazott módosítások megmaradnak a dokumentumban, és visszavonhatók.',
  aiRunRetry: 'Újra',
  aiRunAskAgain: 'Új kérdés',
  aiRunOpenInApp: 'Megnyitás az alkalmazásban',
  aiConversationRestarted:
    'Az előző beszélgetés lejárt. A Mind új beszélgetést indított, és nem látja a korábbi üzeneteket. A folytatáshoz küldje el újra a kérdést.',
  aiConversationBoundary:
    'Új beszélgetés ezzel a szolgáltatóval: {provider}. A fenti üzeneteket nem küldjük el neki.',
  aiErrRunLimit:
    'A Mind elérte a lépésszámkorlátot. Az eddigi eredmények megmaradtak. Bontsa fel a kérést, és küldje el újra.',
  aiErrCredits: 'A szervezet AI-kreditjei erre az időszakra elfogytak. A futtatás leállt.',
  aiErrEntitlement: 'A szervezet előfizetése már nem tartalmazza a Mindot.',
  aiErrRateLimited: 'Túl gyorsan küldi a kéréseket. Próbálja újra {seconds} másodperc múlva.',
  aiErrRateLimitedNoWait: 'Túl gyorsan küldi a kéréseket. Néhány perc múlva próbálja újra.',
  aiErrUnavailable:
    'A Mind jelenleg nem válaszol. A dokumentum továbbra is szerkeszthető és menthető.',
  aiErrGeneric:
    'A Mind váratlan hiba miatt leállt. A dokumentum továbbra is szerkeszthető és menthető.',
  aiErrDisconnected:
    'A kapcsolat megszakadt, ezért a futtatás leállt. A már alkalmazott módosítások megmaradnak a dokumentumban, és visszavonhatók.',
  aiErrOffline:
    'Nincs internetkapcsolat. A Mind offline nem működik, és a kérések nem kerülnek várólistára.',
  aiErrSession:
    'A UniWork-munkamenet lejárt, ezért a futtatás leállt. A folytatáshoz jelentkezzen be újra.',
  aiErrRevoked: 'Már nincs hozzáférése a dokumentumhoz, ezért a Mind futtatása leállt.',
  aiErrDowngraded:
    'A jogosultsága csak megtekintésre változott. A Mind abbahagyta a szerkesztést, de továbbra is válaszol.',
  aiErrCapabilityOff:
    'A dokumentumban kikapcsolták a Mindot, ezért a futtatás az aktuális lépés után leállt.',
  aiErrUnsupported: 'A Mind ezt még nem tudja végrehajtani ebben a modulban: {module}.',
  aiErrViewOnlyEdit: 'Csak megtekintési joga van a dokumentumhoz, ezért a Mind nem szerkesztheti.',
  aiErrQuestionTooLong:
    'A kérés túl hosszú a Mind számára. Rövidítse 8000 karakternél kevesebbre, és küldje el újra.',
  aiErrQuestionRejected: 'A Mind nem tudta elfogadni a kérést. Módosítsa, majd küldje el újra.',
  aiUniworkImagesNotSent: 'A Mind csak a szöveget kapta meg; a képeket nem küldtük el.',
  cloudStateNotEntitled: 'Nem része az előfizetésnek',
  cloudStateExhausted: 'Elfogytak az AI-kreditek',
  cloudStateUnavailable: 'Nem elérhető',
  cloudStateInactive: 'Az előfizetés inaktív',
  cloudCreditsLeft: 'Még {remaining} / {limit}',
  cloudCreditsUnlimited: 'Korlátlan',
  cloudInactiveBody:
    'A szervezet UniWork-előfizetése nem aktív, ezért a felhőalapú Mind szünetel. Kérje meg a rendszergazdát a megújításra.',
  acctSignIn: 'Bejelentkezés',
  acctSignInAgain: 'Újbóli bejelentkezés',
  aiUniworkLocalFileRestart:
    'A helyi fájlokhoz új beszélgetés indul a szervezet fiókjában. Más fájlok üzenetei nem kerülnek ide.',
  aiResultCellsMeta: 'Írt cellák: {written} ({range}) · Felülírt cellák: {overwritten}',
  aiResultCellsMetaNoOverwrite: 'Írt cellák: {written} ({range})',
  aiErrWorkbookTooLarge:
    'Ez a munkafüzet túl nagy a webes Mind használatához. Nyissa meg a UniWork Office alkalmazásban.',
  not_entitled:
    'A szervezet előfizetése nem tartalmazza a Mindot. Érdeklődjön a csomagról a szervezet rendszergazdájánál.',
  credits_exhausted:
    'A szervezet erre az időszakra felhasználta az összes AI-kreditjét. Kérjen további krediteket a szervezet rendszergazdájától.',
} satisfies Record<keyof typeof zh, string>
