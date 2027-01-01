import type { zh } from './zh'

export const it = {
  setTabSleep: 'Sospendi le schede inattive',
  setTabSleepDesc:
    'Con molte schede aperte, quelle che non guardi da un po’ liberano la memoria e riaprono il file al tuo ritorno. Le schede con modifiche non salvate o fissate non vengono mai sospese.',
  setStayOnHome: 'Resta nella Home all’apertura di un documento',
  setStayOnHomeDesc:
    'I documenti aperti dalla Home vengono aggiunti come schede in background senza passarvi; ognuno si carica quando fai clic sulla sua scheda.',
  tabSleeping: 'Sospesa',
  setGeneralSub: 'Lingua, tema, documenti e preferenze di avvio.',
  setAboutSub: 'Versione, aggiornamenti e informazioni sull’app.',
  setMeasureUnits: 'Mostra misure in',
  setUnitAuto: 'Automatico (secondo la regione)',
  setUnitIn: 'Pollici',
  setUnitCm: 'Centimetri',
  setUnitMm: 'Millimetri',
  setUnitPt: 'Punti',
  setUnitPi: 'Pica',
  setExcludedFolders: 'Cartelle escluse',
  setExcludedFoldersDesc:
    'I file in queste cartelle restano fuori da recenti, ricerca e ripristino della sessione.',
  setExcludedFoldersAdd: 'Aggiungi cartella…',
  setExcludedFoldersEmpty: 'Nessuna cartella esclusa',
  setClose: 'Chiudi',
  setRetry: 'Riprova',
  setGrpAppearance: 'Aspetto',
  setGrpAiPanel: 'Pannello IA',
  setGrpFiles: 'File e salvataggio',
  setGrpSystem: 'Sistema',
  setChannelBetaDesc:
    'Le versioni beta ricevono prima le nuove funzionalità e potrebbero essere meno stabili.',
  setMcpApplyFailed: 'Impossibile applicare le impostazioni del server MCP.',
  intgActionFailed: 'Impossibile completare. Verifica che la cartella sia scrivibile, poi riprova.',
  intgLoadFailed: 'Impossibile leggere lo stato dell’integrazione.',

  bkLead:
    'I componenti aggiuntivi a pagamento eseguono il backup del Banco di lavoro su UniWork Cloud e aggiungono spazio di archiviazione. L’esportazione e il ripristino su questo dispositivo sono sempre gratuiti.',
  bkPlanLabel: 'Piano di backup',
  bkPlanNone: 'Nessuno',
  bkQuotaLabel: 'Spazio cloud',
  bkQuotaLocal: 'Nessuno (solo questo dispositivo)',
  bkLastLabel: 'Ultimo backup cloud',
  bkSimulated: 'È in uso un acquisto simulato (build di sviluppo).',
  bkSignInPrompt:
    'Accedi al tuo account UniWork per acquistare componenti aggiuntivi ed eseguire il backup nel cloud.',
  bkSignIn: 'Accedi',
  bkFreeHeading: 'Gratis su questo dispositivo',
  bkExportHeading: 'Esporta',
  bkRestoreHeading: 'Ripristina',
  bkExportZip: 'Esporta backup (ZIP)',
  bkExportJson: 'Esporta backup (JSON)',
  bkImportZip: 'Ripristina da ZIP…',
  bkImportJson: 'Ripristina da JSON…',
  bkRestoreConfirm:
    'Il ripristino sostituisce i dati del Banco di lavoro su questo dispositivo con il contenuto del backup. L’operazione non può essere annullata.',
  bkRestoreChoose: 'Scegli file di backup…',
  bkCloudHeading: 'UniWork Cloud',
  bkCloudBackup: 'Esegui backup nel cloud',
  bkCloudNeedsPlan: 'Richiede un piano di backup',
  bkPlansHeading: 'Piani di backup',
  bkPacksHeading: 'Spazio aggiuntivo',
  bkClearSimulated: 'Cancella acquisti simulati (dev)',
  bkActive: 'Attivo',
  bkRetentionDays: 'conservato {n} giorni',
  bkManage: 'Gestisci',
  bkBuy: 'Acquista componente',
  bkSimulate: 'Simula',
  bkBuySignIn: 'Accedi a UniWork per acquistare componenti aggiuntivi cloud.',
  bkBuyOpened:
    'Pagina di pagamento aperta. Dopo l’acquisto, il componente aggiuntivo apparirà su questo dispositivo.',
  bkExportedJson: 'Esportato un backup con {n} elementi.',
  bkExportedZip: 'Backup salvato in {path}',
  bkExportFailed: 'Impossibile esportare il backup.',
  bkRestored:
    'Ripristinati {n} elementi. Ricarica l’app se le schede aperte non sembrano aggiornate.',
  bkImportFailed: 'Impossibile ripristinare il backup.',
  bkInvalidFile: 'Questo file non è un backup di UniWork.',
  bkUnreadableFile: 'Impossibile leggere questo file.',
  bkCloudNeedsPlanMsg: 'Per eseguire il backup su UniWork Cloud serve un piano di backup.',
  bkCloudSignIn: 'Accedi per eseguire il backup nel cloud.',
  bkCloudSimulated: 'Backup cloud simulato (dev).',
  bkCloudPending:
    'Il backup cloud non è ancora disponibile. Il tuo piano è pronto e inizierà il backup non appena lo sarà.',
  bkSimActivated: 'Acquisto simulato attivato.',
  bkSimPack: 'Pacchetto di spazio simulato aggiunto.',
  bkSimCleared: 'Acquisti simulati cancellati.',

  uaiTitle: 'UniAI sul web',
  uaiLead:
    'Un’app di chat IA autonoma. Accedi con il tuo account UniWork da qualsiasi browser; UniWork Office non è necessario.',
  uaiQrAlt: 'Codice QR che apre UniAI',
  uaiQrHint: 'Scansiona con il telefono per aprire o installare UniAI.',
  uaiOpen: 'Apri e installa UniAI',
  uaiInstallHeading: 'Installa sul tuo dispositivo',
  uaiStepScan:
    'Scansiona il codice QR qui sopra o fai clic su “Apri e installa UniAI” su questo dispositivo.',
  uaiStepWinLabel: 'Windows, Chrome o Edge:',
  uaiStepWin: 'il menu ⋮ o l’icona di installazione nella barra degli indirizzi → “Installa app”.',
  uaiStepMacLabel: 'macOS, Chrome o Edge:',
  uaiStepMac:
    'l’icona di installazione nella barra degli indirizzi, oppure File → “Installa UniAI…”.',
  uaiStepSafariLabel: 'Safari (macOS / iOS):',
  uaiStepSafari: 'Condividi → “Aggiungi al Dock” / “Aggiungi alla schermata Home”.',
  uaiStandaloneHeading: 'Funziona in autonomia',
  uaiStandalone1:
    'Le chat e la cronologia restano nel browser o nell’app installata; l’uso dell’IA viene conteggiato nel tuo piano UniWork.',
  uaiStandalone2:
    'Non serve UniWork Office per chattare. Office è necessario solo quando un comando della chat deve aprire una scheda del Banco di lavoro su questo computer.',
  setLegacyImportPrompt: 'Chiedi prima di convertire i file legacy',
  setLegacyImportPromptDesc:
    'Chiedi prima di convertire i file locali in formati precedenti. Riattivando questa opzione si azzerano le scelte per saltare la conferma.',
} satisfies Record<keyof typeof zh, string>
