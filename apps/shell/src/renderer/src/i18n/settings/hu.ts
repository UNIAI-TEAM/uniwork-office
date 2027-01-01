import type { zh } from './zh'

export const hu = {
  setTabSleep: 'Inaktív lapok elaltatása',
  setTabSleepDesc:
    'Ha már sok lap van megnyitva, azok, amelyeket egy ideje nem néztél meg, felszabadítják a memóriájukat, és visszatéréskor újra betöltik a fájljukat. A mentetlen módosításokat tartalmazó lapok és a rögzített lapok soha nem kerülnek alvó állapotba.',
  setStayOnHome: 'Kezdőlapon maradás dokumentum megnyitásakor',
  setStayOnHomeDesc:
    'A Kezdőlapról megnyitott dokumentumok a háttérben új lapként nyílnak meg, nem vált át rájuk; mindegyik akkor töltődik be, amikor a lapjára kattint.',
  tabSleeping: 'Alvó',
  setGeneralSub: 'Nyelv, téma, dokumentumok és indítási beállítások.',
  setAboutSub: 'Verzió, frissítések és alkalmazásinformációk.',
  setMeasureUnits: 'Mértékek megjelenítése:',
  setUnitAuto: 'Automatikus (régió szerint)',
  setUnitIn: 'Hüvelyk',
  setUnitCm: 'Centiméter',
  setUnitMm: 'Milliméter',
  setUnitPt: 'Pont',
  setUnitPi: 'Pica',
  setExcludedFolders: 'Kizárt mappák',
  setExcludedFoldersDesc:
    'E mappák fájljai nem kerülnek a legutóbbiakba, a keresésbe és a munkamenet-helyreállításba.',
  setExcludedFoldersAdd: 'Mappa hozzáadása…',
  setExcludedFoldersEmpty: 'Nincs kizárt mappa',
  setClose: 'Bezárás',
  setRetry: 'Újrapróbálkozás',
  setGrpAppearance: 'Megjelenés',
  setGrpAiPanel: 'AI-panel',
  setGrpFiles: 'Fájlok és mentés',
  setGrpSystem: 'Rendszer',
  setChannelBetaDesc:
    'A béta kiadásokban hamarabb jelennek meg az új funkciók, de előfordulhatnak hibák.',
  setMcpApplyFailed: 'Nem sikerült alkalmazni az MCP-kiszolgáló beállításait.',
  intgActionFailed:
    'A művelet nem fejeződött be. Ellenőrizze, hogy a mappa írható-e, majd próbálja újra.',
  intgLoadFailed: 'Nem sikerült beolvasni az integráció állapotát.',
  bkLead:
    'A fizetős kiegészítőkkel a Munkapad a UniWork-felhőbe menthető, és további tárhely vásárolható. Az exportálás és a visszaállítás ezen az eszközön mindig ingyenes.',
  bkPlanLabel: 'Biztonsági mentési csomag',
  bkPlanNone: 'Nincs',
  bkQuotaLabel: 'Felhőtárhely',
  bkQuotaLocal: 'Nincs (csak ezen az eszközön)',
  bkLastLabel: 'Utolsó felhőalapú biztonsági mentés',
  bkSimulated: 'Szimulált vásárlás (fejlesztői kiadás).',
  bkSignInPrompt:
    'A kiegészítők vásárlásához és a felhőbe mentéshez jelentkezzen be UniWork-fiókjával.',
  bkSignIn: 'Bejelentkezés',
  bkFreeHeading: 'Ezen az eszközön ingyenes',
  bkExportHeading: 'Exportálás',
  bkRestoreHeading: 'Visszaállítás',
  bkExportZip: 'Biztonsági mentés exportálása (ZIP)',
  bkExportJson: 'Biztonsági mentés exportálása (JSON)',
  bkImportZip: 'Visszaállítás ZIP-fájlból…',
  bkImportJson: 'Visszaállítás JSON-fájlból…',
  bkRestoreConfirm:
    'A visszaállítás ezen az eszközön lecseréli a Munkapad adatait a biztonsági mentés tartalmára. Ez nem vonható vissza.',
  bkRestoreChoose: 'Biztonsági mentés kiválasztása…',
  bkCloudHeading: 'UniWork Cloud',
  bkCloudBackup: 'Biztonsági mentés a felhőbe',
  bkCloudNeedsPlan: 'Biztonsági mentési csomag szükséges',
  bkPlansHeading: 'Biztonsági mentési csomagok',
  bkPacksHeading: 'További tárhely',
  bkClearSimulated: 'Szimulált vásárlások törlése (fejlesztői)',
  bkActive: 'Aktív',
  bkRetentionDays: 'megőrzés: {n} nap',
  bkManage: 'Kezelés',
  bkBuy: 'Kiegészítő vásárlása',
  bkSimulate: 'Szimuláció',
  bkBuySignIn: 'Felhőalapú kiegészítők vásárlásához jelentkezzen be a UniWorkbe.',
  bkBuyOpened:
    'A kiegészítő fizetési oldala megnyílt. A vásárlás után a kiegészítő ezen az eszközön is megjelenik.',
  bkExportedJson: 'A biztonsági mentés exportálva, {n} elemmel.',
  bkExportedZip: 'Biztonsági mentés helye: {path}',
  bkExportFailed: 'Nem sikerült exportálni a biztonsági mentést.',
  bkRestored:
    '{n} elem visszaállítva. Ha valamelyik nyitott lap elavult adatokat mutat, töltse újra az alkalmazást.',
  bkImportFailed: 'Nem sikerült visszaállítani a biztonsági mentést.',
  bkInvalidFile: 'Ez a fájl nem UniWork biztonsági mentés.',
  bkUnreadableFile: 'Nem sikerült beolvasni a fájlt.',
  bkCloudNeedsPlanMsg: 'A UniWork-felhőbe mentéshez biztonsági mentési csomag szükséges.',
  bkCloudSignIn: 'A felhőbe mentéshez jelentkezzen be.',
  bkCloudSimulated: 'Felhőalapú mentés szimulálva (fejlesztői).',
  bkCloudPending:
    'A felhőalapú mentés még nem érhető el. Csomagja készen áll, és a szolgáltatás indulásakor megkezdi a mentést.',
  bkSimActivated: 'Szimulált vásárlás aktiválva.',
  bkSimPack: 'Szimulált tárhelycsomag hozzáadva.',
  bkSimCleared: 'Szimulált vásárlások törölve.',
  uaiTitle: 'UniAI a weben',
  uaiLead:
    'Önálló AI-csevegőalkalmazás. Bármely böngészőben bejelentkezhet UniWork-fiókjával; nincs szükség a UniWork Office-ra.',
  uaiQrAlt: 'A UniAI-t megnyitó QR-kód',
  uaiQrHint: 'A UniAI megnyitásához vagy telepítéséhez olvassa be a kódot a telefonjával.',
  uaiOpen: 'UniAI megnyitása és telepítése',
  uaiInstallHeading: 'Telepítés az eszközre',
  uaiStepScan:
    'Olvassa be a fenti QR-kódot, vagy kattintson ezen az eszközön a „UniAI megnyitása és telepítése” gombra.',
  uaiStepWinLabel: 'Windows, Chrome vagy Edge:',
  uaiStepWin:
    'a ⋮ menüben vagy a címsor telepítési ikonjánál válassza az „Alkalmazás telepítése” lehetőséget.',
  uaiStepMacLabel: 'macOS, Chrome vagy Edge:',
  uaiStepMac:
    'kattintson a címsor telepítési ikonjára, vagy válassza a Fájl → „UniAI telepítése…” lehetőséget.',
  uaiStepSafariLabel: 'Safari (macOS / iOS):',
  uaiStepSafari: 'Megosztás → „Hozzáadás a Dockhoz” vagy „Főképernyőhöz adás”.',
  uaiStandaloneHeading: 'Önállóan is működik',
  uaiStandalone1:
    'A beszélgetések és előzményeik a böngészőben vagy a telepített alkalmazásban maradnak. Az AI-használat a UniWork-előfizetés keretébe számít.',
  uaiStandalone2:
    'A csevegéshez nem kell UniWork Office. Csak akkor van rá szükség, ha a csevegésből egy Munkapad-lapot szeretne megnyitni ezen a gépen.',
  setLegacyImportPrompt: 'Rákérdezés régi formátumú fájlok konvertálása előtt',
  setLegacyImportPromptDesc:
    'Kérdezzen rá a helyi régi formátumú fájlok átalakítása előtt. Az újbóli bekapcsolás törli a megerősítés kihagyására vonatkozó beállításokat.',
} satisfies Record<keyof typeof zh, string>
