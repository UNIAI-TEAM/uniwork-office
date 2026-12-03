import type { zh } from './zh'

export const nl = {
  setExcludedFolders: 'Uitgesloten mappen',
  setExcludedFoldersDesc:
    'Bestanden in deze mappen blijven buiten Recent, zoeken en sessieherstel.',
  setExcludedFoldersAdd: 'Map toevoegen…',
  setExcludedFoldersEmpty: 'Geen mappen uitgesloten',
  setClose: 'Sluiten',
  setRetry: 'Opnieuw proberen',
  setGrpAppearance: 'Weergave',
  setGrpAiPanel: 'AI-paneel',
  setGrpFiles: 'Bestanden en opslaan',
  setGrpSystem: 'Systeem',
  setChannelBetaDesc: 'Bètaversies krijgen nieuwe functies als eerste en kunnen nog wat ruw zijn.',
  setMcpApplyFailed: 'Kan de MCP-serverinstellingen niet toepassen.',
  intgActionFailed:
    'Kan dit niet voltooien. Controleer of er naar de map kan worden geschreven en probeer het opnieuw.',
  intgLoadFailed: 'Kan de integratiestatus niet lezen.',

  bkLead:
    'Betaalde add-ons maken een back-up van je Werkbank in UniWork Cloud en voegen opslagruimte toe. Exporteren en herstellen op dit apparaat is altijd gratis.',
  bkPlanLabel: 'Back-upabonnement',
  bkPlanNone: 'Geen',
  bkQuotaLabel: 'Cloudopslag',
  bkQuotaLocal: 'Geen (alleen dit apparaat)',
  bkLastLabel: 'Laatste cloudback-up',
  bkSimulated: 'Er wordt een gesimuleerde aankoop gebruikt (ontwikkelversie).',
  bkSignInPrompt:
    'Meld je aan bij je UniWork-account om add-ons te kopen en een back-up in de cloud te maken.',
  bkSignIn: 'Aanmelden',
  bkFreeHeading: 'Gratis op dit apparaat',
  bkExportHeading: 'Exporteren',
  bkRestoreHeading: 'Herstellen',
  bkExportZip: 'Back-up exporteren (ZIP)',
  bkExportJson: 'Back-up exporteren (JSON)',
  bkImportZip: 'Herstellen uit ZIP…',
  bkImportJson: 'Herstellen uit JSON…',
  bkRestoreConfirm:
    'Bij herstellen worden de Werkbank-gegevens op dit apparaat vervangen door de inhoud van de back-up. Dit kan niet ongedaan worden gemaakt.',
  bkRestoreChoose: 'Back-upbestand kiezen…',
  bkCloudHeading: 'UniWork Cloud',
  bkCloudBackup: 'Back-up maken in de cloud',
  bkCloudNeedsPlan: 'Vereist een back-upabonnement',
  bkPlansHeading: 'Back-upabonnementen',
  bkPacksHeading: 'Extra opslag',
  bkClearSimulated: 'Gesimuleerde aankopen wissen (dev)',
  bkActive: 'Actief',
  bkRetentionDays: '{n} dagen bewaard',
  bkManage: 'Beheren',
  bkBuy: 'Add-on kopen',
  bkSimulate: 'Simuleren',
  bkBuySignIn: 'Meld je aan bij UniWork om cloud-add-ons te kopen.',
  bkBuyOpened:
    'De betaalpagina voor de add-on is geopend. Na aankoop verschijnt de add-on op dit apparaat.',
  bkExportedJson: 'Back-up met {n} items geëxporteerd.',
  bkExportedZip: 'Back-up opgeslagen in {path}',
  bkExportFailed: 'Kan de back-up niet exporteren.',
  bkRestored: '{n} items hersteld. Laad de app opnieuw als open tabbladen verouderd lijken.',
  bkImportFailed: 'Kan de back-up niet herstellen.',
  bkInvalidFile: 'Dat bestand is geen UniWork-back-up.',
  bkUnreadableFile: 'Kan dat bestand niet lezen.',
  bkCloudNeedsPlanMsg:
    'Je hebt een back-upabonnement nodig om een back-up te maken in UniWork Cloud.',
  bkCloudSignIn: 'Meld je aan om een back-up in de cloud te maken.',
  bkCloudSimulated: 'Cloudback-up gesimuleerd (dev).',
  bkCloudPending:
    'Cloudback-up is nog niet beschikbaar. Je abonnement staat klaar en begint met back-ups zodra het zover is.',
  bkSimActivated: 'Gesimuleerde aankoop geactiveerd.',
  bkSimPack: 'Gesimuleerd opslagpakket toegevoegd.',
  bkSimCleared: 'Gesimuleerde aankopen gewist.',

  uaiTitle: 'UniAI op het web',
  uaiLead:
    'Een zelfstandige AI-chatapp. Meld je in elke browser aan met je UniWork-account; UniWork Office is niet nodig.',
  uaiQrAlt: 'QR-code die UniAI opent',
  uaiQrHint: 'Scan met je telefoon om UniAI te openen of te installeren.',
  uaiOpen: 'UniAI openen en installeren',
  uaiInstallHeading: 'Installeren op je apparaat',
  uaiStepScan:
    'Scan de QR-code hierboven of klik op dit apparaat op “UniAI openen en installeren”.',
  uaiStepWinLabel: 'Windows, Chrome of Edge:',
  uaiStepWin: 'het ⋮-menu of het installatiepictogram in de adresbalk → “App installeren”.',
  uaiStepMacLabel: 'macOS, Chrome of Edge:',
  uaiStepMac: 'het installatiepictogram in de adresbalk, of Archief → “UniAI installeren…”.',
  uaiStepSafariLabel: 'Safari (macOS / iOS):',
  uaiStepSafari: 'Deel → “Voeg toe aan Dock” / “Zet op beginscherm”.',
  uaiStandaloneHeading: 'Werkt zelfstandig',
  uaiStandalone1:
    'Chats en geschiedenis blijven in de browser of de geïnstalleerde app; AI-gebruik telt mee voor je UniWork-abonnement.',
  uaiStandalone2:
    'Je hebt UniWork Office niet nodig om te chatten. Office is alleen nodig als een chatopdracht een Werkbank-tabblad op deze computer moet openen.',
} satisfies Record<keyof typeof zh, string>
