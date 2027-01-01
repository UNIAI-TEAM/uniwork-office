import type { zh } from './zh'

export const de = {
  setTabSleep: 'Inaktive Tabs schlafen legen',
  setTabSleepDesc:
    'Sind viele Tabs offen, geben länger nicht angesehene ihren Speicher frei und öffnen ihre Datei bei der Rückkehr neu. Tabs mit ungespeicherten Änderungen oder angeheftete Tabs schlafen nie.',
  setStayOnHome: 'Beim Öffnen eines Dokuments auf der Startseite bleiben',
  setStayOnHomeDesc:
    'Von der Startseite geöffnete Dokumente werden im Hintergrund als Tabs hinzugefügt, ohne zu ihnen zu wechseln; jedes lädt, wenn Sie auf seinen Tab klicken.',
  tabSleeping: 'Schläft',
  setGeneralSub: 'Sprache, Design, Dokumente und Starteinstellungen.',
  setAboutSub: 'Version, Updates und App-Informationen.',
  setMeasureUnits: 'Maßeinheit',
  setUnitAuto: 'Automatisch (nach Region)',
  setUnitIn: 'Zoll',
  setUnitCm: 'Zentimeter',
  setUnitMm: 'Millimeter',
  setUnitPt: 'Punkt',
  setUnitPi: 'Pica',
  setExcludedFolders: 'Ausgeschlossene Ordner',
  setExcludedFoldersDesc:
    'Dateien in diesen Ordnern bleiben außerhalb von „Zuletzt verwendet“, der Suche und der Sitzungswiederherstellung.',
  setExcludedFoldersAdd: 'Ordner hinzufügen…',
  setExcludedFoldersEmpty: 'Keine Ordner ausgeschlossen',
  setClose: 'Schließen',
  setRetry: 'Erneut versuchen',
  setGrpAppearance: 'Darstellung',
  setGrpAiPanel: 'KI-Bereich',
  setGrpFiles: 'Dateien und Speichern',
  setGrpSystem: 'System',
  setChannelBetaDesc:
    'Beta-Versionen erhalten neue Funktionen zuerst und können noch Ecken und Kanten haben.',
  setMcpApplyFailed: 'Die MCP-Servereinstellungen konnten nicht übernommen werden.',
  intgActionFailed:
    'Vorgang konnte nicht abgeschlossen werden. Prüfe, ob in den Ordner geschrieben werden kann, und versuche es erneut.',
  intgLoadFailed: 'Der Integrationsstatus konnte nicht gelesen werden.',

  bkLead:
    'Kostenpflichtige Add-ons sichern Ihren Arbeitsplatz in der UniWork Cloud und erweitern den Speicherplatz. Exportieren und Wiederherstellen auf diesem Gerät ist immer kostenlos.',
  bkPlanLabel: 'Sicherungstarif',
  bkPlanNone: 'Keiner',
  bkQuotaLabel: 'Cloud-Speicher',
  bkQuotaLocal: 'Keiner (nur dieses Gerät)',
  bkLastLabel: 'Letzte Cloud-Sicherung',
  bkSimulated: 'Simulierter Kauf aktiv (Entwicklungsversion).',
  bkSignInPrompt:
    'Melden Sie sich bei Ihrem UniWork-Konto an, um Add-ons zu kaufen und in der Cloud zu sichern.',
  bkSignIn: 'Anmelden',
  bkFreeHeading: 'Kostenlos auf diesem Gerät',
  bkExportHeading: 'Exportieren',
  bkRestoreHeading: 'Wiederherstellen',
  bkExportZip: 'Sicherung exportieren (ZIP)',
  bkExportJson: 'Sicherung exportieren (JSON)',
  bkImportZip: 'Aus ZIP wiederherstellen…',
  bkImportJson: 'Aus JSON wiederherstellen…',
  bkRestoreConfirm:
    'Beim Wiederherstellen werden die Arbeitsplatz-Daten auf diesem Gerät durch den Inhalt der Sicherung ersetzt. Dies kann nicht rückgängig gemacht werden.',
  bkRestoreChoose: 'Sicherungsdatei auswählen…',
  bkCloudHeading: 'UniWork Cloud',
  bkCloudBackup: 'In der Cloud sichern',
  bkCloudNeedsPlan: 'Erfordert einen Sicherungstarif',
  bkPlansHeading: 'Sicherungstarife',
  bkPacksHeading: 'Zusätzlicher Speicher',
  bkClearSimulated: 'Simulierte Käufe löschen (Dev)',
  bkActive: 'Aktiv',
  bkRetentionDays: '{n} Tage aufbewahrt',
  bkManage: 'Verwalten',
  bkBuy: 'Add-on kaufen',
  bkSimulate: 'Simulieren',
  bkBuySignIn: 'Melden Sie sich bei UniWork an, um Cloud-Add-ons zu kaufen.',
  bkBuyOpened:
    'Die Kaufseite für das Add-on wurde geöffnet. Nach dem Kauf erscheint das Add-on auf diesem Gerät.',
  bkExportedJson: 'Sicherung mit {n} Elementen exportiert.',
  bkExportedZip: 'Sicherung gespeichert unter {path}',
  bkExportFailed: 'Die Sicherung konnte nicht exportiert werden.',
  bkRestored:
    '{n} Elemente wiederhergestellt. Laden Sie die App neu, falls geöffnete Tabs nicht aktuell wirken.',
  bkImportFailed: 'Die Sicherung konnte nicht wiederhergestellt werden.',
  bkInvalidFile: 'Diese Datei ist keine UniWork-Sicherung.',
  bkUnreadableFile: 'Diese Datei konnte nicht gelesen werden.',
  bkCloudNeedsPlanMsg: 'Für Sicherungen in der UniWork Cloud ist ein Sicherungstarif nötig.',
  bkCloudSignIn: 'Melden Sie sich an, um in der Cloud zu sichern.',
  bkCloudSimulated: 'Cloud-Sicherung simuliert (Dev).',
  bkCloudPending:
    'Die Cloud-Sicherung ist noch nicht verfügbar. Ihr Tarif ist bereit und beginnt mit der Sicherung, sobald sie verfügbar ist.',
  bkSimActivated: 'Simulierter Kauf aktiviert.',
  bkSimPack: 'Simuliertes Speicherpaket hinzugefügt.',
  bkSimCleared: 'Simulierte Käufe gelöscht.',

  uaiTitle: 'UniAI im Web',
  uaiLead:
    'Eine eigenständige KI-Chat-App. Melden Sie sich in einem beliebigen Browser mit Ihrem UniWork-Konto an; UniWork Office ist nicht erforderlich.',
  uaiQrAlt: 'QR-Code zum Öffnen von UniAI',
  uaiQrHint: 'Mit dem Smartphone scannen, um UniAI zu öffnen oder zu installieren.',
  uaiOpen: 'UniAI öffnen & installieren',
  uaiInstallHeading: 'Auf Ihrem Gerät installieren',
  uaiStepScan:
    'Scannen Sie den QR-Code oben oder klicken Sie auf diesem Gerät auf „UniAI öffnen & installieren“.',
  uaiStepWinLabel: 'Windows, Chrome oder Edge:',
  uaiStepWin: 'das Menü ⋮ oder das Installationssymbol in der Adressleiste → „App installieren“.',
  uaiStepMacLabel: 'macOS, Chrome oder Edge:',
  uaiStepMac: 'das Installationssymbol in der Adressleiste oder Datei → „UniAI installieren…“.',
  uaiStepSafariLabel: 'Safari (macOS / iOS):',
  uaiStepSafari: 'Teilen → „Zum Dock hinzufügen“ / „Zum Home-Bildschirm“.',
  uaiStandaloneHeading: 'Funktioniert eigenständig',
  uaiStandalone1:
    'Chats und Verlauf bleiben im Browser oder in der installierten App; die KI-Nutzung wird auf Ihren UniWork-Tarif angerechnet.',
  uaiStandalone2:
    'Zum Chatten benÃ¶tigen Sie UniWork Office nicht. Office ist nur nötig, wenn ein Chat-Befehl einen Arbeitsplatz-Tab auf diesem Computer öffnen soll.',
  setLegacyImportPrompt: 'Vor dem Konvertieren alter Dateien nachfragen',
  setLegacyImportPromptDesc:
    'Vor dem Konvertieren lokaler Dateien in alten Formaten nachfragen. Erneutes Einschalten setzt die Auswahl zum Überspringen der Bestätigung zurück.',
} satisfies Record<keyof typeof zh, string>
