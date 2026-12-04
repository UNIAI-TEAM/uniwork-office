import type { zh } from './zh'

export const de = {
  ribbonTabFormDesign: 'Formularentwurf',
  formDesignText: 'Textfeld',
  formDesignTextHint:
    'Auf der Seite klicken oder ziehen, um ein ausfüllbares Textfeld hinzuzufügen',
  formDesignCheckbox: 'Kontrollkästchen',
  formDesignCheckboxHint: 'Auf der Seite klicken oder ziehen, um ein Kontrollkästchen hinzuzufügen',
  formDesignSignature: 'Signaturfeld',
  formDesignSignatureHint: 'Auf der Seite klicken oder ziehen, um ein Signaturfeld hinzuzufügen',
  formDesignDelete: 'Feld löschen',
  formDesignDeleted: 'Feld gelöscht',
  formDesignPending: '{count} neue Felder, die beim Speichern in die PDF geschrieben werden',
  formDesignEmptyHint: 'Einen Feldtyp wählen, dann auf der Seite klicken oder ziehen',
  formDesignRequired: 'Erforderlich',
  formDesignMultiLine: 'Mehrzeilig',
  formDesignDefaultValue: 'Standardwert',
  formDesignDefaultChecked: 'Standardmäßig aktiviert',
  formDesignNameInvalid:
    'Feldnamen müssen eindeutig sein und dürfen weder "." noch "/" oder "\\" enthalten',
  formDesignExportValueTaken:
    'Jede Schaltfläche einer Optionsfeldgruppe benötigt einen eigenen, nicht leeren Optionswert',
  formDesignOptionsEmpty: 'Eine Dropdownliste benötigt mindestens eine Option',
  formDesignRadio: 'Optionsfeld',
  formDesignRadioHint:
    'Klicken oder ziehen, um ein Optionsfeld hinzuzufügen; nacheinander hinzugefügte Felder bilden eine Gruppe (gleicher Name)',
  formDesignChoice: 'Dropdownliste',
  formDesignChoiceHint: 'Auf der Seite klicken oder ziehen, um eine Dropdownliste hinzuzufügen',
  formDesignDate: 'Datumsfeld',
  formDesignDateHint:
    'Auf der Seite klicken oder ziehen, um ein Datumsfeld mit Formatprüfung hinzuzufügen',
  formDesignExportValue: 'Optionswert',
  formDesignRadioGroupHint: 'Optionsfelder mit demselben Feldnamen bilden eine Gruppe',
  formDesignOptions: 'Optionen (eine pro Zeile)',
  formDesignDateFormat: 'Datumsformat',
  formDesignDetect: 'Automatisch erkennen',
  formDesignDetecting: 'Erkennung läuft…',
  formDesignDetectHint:
    'Leerstellen, Kästchen und Lücken nach „Beschriftung:“ auf jeder Seite suchen und dort Felder hinzufügen; anschließend prüfen und unerwünschte Felder löschen',
  formDesignDetected: '{count} Felder erkannt und hinzugefügt; bei Bedarf anpassen oder löschen',
  formDesignDetectedNone: 'Keine Leerstellen oder Kästchen zum Umwandeln in Felder gefunden',
  formDesignArrange: 'Anordnen',
  formDesignArrangeHint:
    'Ausgewählte Felder ausrichten, verteilen oder ihre Größe ändern (mehrere mit Shift oder durch Ziehen auswählen)',
  formDesignAlignLeft: 'Linksbündig',
  formDesignAlignCenterH: 'Horizontal zentrieren',
  formDesignAlignRight: 'Rechtsbündig',
  formDesignAlignTop: 'Oben ausrichten',
  formDesignAlignCenterV: 'Vertikal zentrieren',
  formDesignAlignBottom: 'Unten ausrichten',
  formDesignDistributeH: 'Horizontal verteilen',
  formDesignDistributeV: 'Vertikal verteilen',
  formDesignSameWidth: 'Gleiche Breite',
  formDesignSameHeight: 'Gleiche Höhe',
  formDesignSameSize: 'Gleiche Größe',
  formDesignProperties: 'Eigenschaften',
  formDesignCopy: 'Kopieren',
  formDesignPaste: 'Einfügen',
  formDesignDuplicate: 'Duplizieren',
  formDesignKeepTool: 'Weiter hinzufügen',
  formDesignKeepToolHint:
    'Das Feldwerkzeug nach jedem Platzieren aktiv lassen (oder Ctrl/⌘ gedrückt halten)',
  formDesignPreview: 'Vorschau',
  formDesignPreviewHint:
    'Das Ausfüllen des Formulars aus Lesersicht ausprobieren; erneut umschalten, um weiterzubearbeiten',
  formDesignPreviewOn:
    'Vorschau: Felder zum Testen ausfüllen, dann die Vorschau zum Bearbeiten ausschalten',
  formDesignPlaceHint:
    'Auf der Seite klicken oder ziehen, um das Feld zu platzieren; Esc bricht ab',
  formDesignDone: 'Fertig',
  formDateInvalid: 'Ein Datum im Format {format} eingeben',
  formDatePick: 'Datum auswählen',
  formDesignCancel: 'Abbrechen',
  formDesignExistingHint:
    'Gespeichertes Feld: verschieben, Größe ändern, als erforderlich markieren oder löschen',
  formDesignSignedLocked:
    'Dieses Feld ist signiert; vor dem Verschieben oder Löschen die Signatur entfernen',
} satisfies Record<keyof typeof zh, string>
