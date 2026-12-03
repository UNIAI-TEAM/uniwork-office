import type { zh } from './zh'

export const it = {
  ribbonTabFormDesign: 'Progettazione modulo',
  formDesignText: 'Campo di testo',
  formDesignTextHint:
    'Fai clic o trascina sulla pagina per aggiungere un campo di testo compilabile',
  formDesignCheckbox: 'Casella di controllo',
  formDesignCheckboxHint:
    'Fai clic o trascina sulla pagina per aggiungere una casella di controllo',
  formDesignSignature: 'Campo firma',
  formDesignSignatureHint: 'Fai clic o trascina sulla pagina per aggiungere un campo firma',
  formDesignDelete: 'Elimina campo',
  formDesignDeleted: 'Campo eliminato',
  formDesignPending: '{count} nuovi campi, inseriti nel PDF al salvataggio',
  formDesignEmptyHint: 'Scegli un tipo di campo, poi fai clic o trascina sulla pagina',
  formDesignRequired: 'Obbligatorio',
  formDesignMultiLine: 'Multiriga',
  formDesignDefaultValue: 'Valore predefinito',
  formDesignDefaultChecked: 'Selezionata per impostazione predefinita',
  formDesignNameInvalid:
    'I nomi dei campi devono essere univoci e non possono contenere "." "/" o "\\"',
  formDesignExportValueTaken:
    'Ogni pulsante di un gruppo di opzioni deve avere un valore di opzione univoco e non vuoto',
  formDesignOptionsEmpty: 'Un elenco a discesa richiede almeno un’opzione',
  formDesignRadio: 'Pulsante di opzione',
  formDesignRadioHint:
    'Fai clic o trascina per aggiungere un pulsante di opzione; i pulsanti consecutivi formano un gruppo (stesso nome)',
  formDesignChoice: 'Elenco a discesa',
  formDesignChoiceHint: 'Fai clic o trascina sulla pagina per aggiungere un elenco a discesa',
  formDesignDate: 'Campo data',
  formDesignDateHint:
    'Fai clic o trascina sulla pagina per aggiungere un campo data con controllo del formato',
  formDesignExportValue: 'Valore dell’opzione',
  formDesignRadioGroupHint: 'I pulsanti con lo stesso nome di campo formano un gruppo',
  formDesignOptions: 'Opzioni (una per riga)',
  formDesignDateFormat: 'Formato data',
  formDesignDetect: 'Rilevamento automatico',
  formDesignDetecting: 'Rilevamento…',
  formDesignDetectHint:
    'Trova spazi vuoti, caselle e spazi dopo «Etichetta:» su ogni pagina e aggiungi i campi; controlla ed elimina quelli non necessari',
  formDesignDetected: '{count} campi rilevati e aggiunti; adattali o eliminali secondo necessità',
  formDesignDetectedNone: 'Nessuno spazio vuoto o casella da convertire in campo',
  formDesignArrange: 'Disponi',
  formDesignArrangeHint:
    'Allinea, distribuisci o ridimensiona i campi selezionati (selezionane più di uno con Shift o trascinando)',
  formDesignAlignLeft: 'Allinea a Sinistra',
  formDesignAlignCenterH: 'Allinea al Centro',
  formDesignAlignRight: 'Allinea a Destra',
  formDesignAlignTop: 'Allinea in Alto',
  formDesignAlignCenterV: 'Allinea in Mezzo',
  formDesignAlignBottom: 'Allinea in Basso',
  formDesignDistributeH: 'Distribuisci Orizzontalmente',
  formDesignDistributeV: 'Distribuisci Verticalmente',
  formDesignSameWidth: 'Stessa larghezza',
  formDesignSameHeight: 'Stessa altezza',
  formDesignSameSize: 'Stesse dimensioni',
  formDesignProperties: 'Proprietà',
  formDesignCopy: 'Copia',
  formDesignPaste: 'Incolla',
  formDesignDuplicate: 'Duplica',
  formDesignKeepTool: 'Continua ad aggiungere',
  formDesignKeepToolHint:
    'Mantieni attivo lo strumento campo dopo ogni posizionamento (o tieni premuto Ctrl/⌘)',
  formDesignPreview: 'Anteprima',
  formDesignPreviewHint:
    'Prova a compilare il modulo come farebbe un lettore; fai clic di nuovo per continuare a modificarlo',
  formDesignPreviewOn:
    'Anteprima: compila i campi per provarli, poi disattiva l’anteprima per modificarli',
  formDesignPlaceHint: 'Fai clic o trascina sulla pagina per posizionare il campo; Esc annulla',
  formDesignDone: 'Fine',
  formDateInvalid: 'Inserisci una data nel formato {format}',
  formDatePick: 'Scegli una data',
  formDesignCancel: 'Annulla',
  formDesignExistingHint: 'Campo salvato: sposta, ridimensiona, rendi obbligatorio o elimina',
  formDesignSignedLocked:
    'Questo campo è firmato; rimuovi la firma prima di spostarlo o eliminarlo',
} satisfies Record<keyof typeof zh, string>
