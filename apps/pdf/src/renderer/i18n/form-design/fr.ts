import type { zh } from './zh'

export const fr = {
  ribbonTabFormDesign: 'Conception de formulaire',
  formDesignText: 'Champ de texte',
  formDesignTextHint:
    'Cliquez ou faites glisser sur la page pour ajouter un champ de texte à remplir',
  formDesignCheckbox: 'Case à cocher',
  formDesignCheckboxHint: 'Cliquez ou faites glisser sur la page pour ajouter une case à cocher',
  formDesignSignature: 'Champ de signature',
  formDesignSignatureHint:
    'Cliquez ou faites glisser sur la page pour ajouter un champ de signature',
  formDesignDelete: 'Supprimer le champ',
  formDesignDeleted: 'Champ supprimé',
  formDesignPending: '{count} nouveaux champs, intégrés au PDF lors de l’enregistrement',
  formDesignEmptyHint: 'Choisissez un type de champ, puis cliquez ou faites glisser sur la page',
  formDesignRequired: 'Obligatoire',
  formDesignMultiLine: 'Multiligne',
  formDesignDefaultValue: 'Valeur par défaut',
  formDesignDefaultChecked: 'Coché par défaut',
  formDesignNameInvalid:
    'Les noms de champ doivent être uniques et ne peuvent pas contenir "." "/" ou "\\"',
  formDesignExportValueTaken:
    'Chaque bouton d’un groupe de boutons radio doit avoir une valeur d’option unique et non vide',
  formDesignOptionsEmpty: 'Une liste déroulante nécessite au moins une option',
  formDesignRadio: 'Bouton radio',
  formDesignRadioHint:
    'Cliquez ou faites glisser pour ajouter un bouton radio ; les boutons ajoutés à la suite appartiennent au même groupe (même nom)',
  formDesignChoice: 'Liste déroulante',
  formDesignChoiceHint: 'Cliquez ou faites glisser sur la page pour ajouter une liste déroulante',
  formDesignDate: 'Champ de date',
  formDesignDateHint:
    'Cliquez ou faites glisser sur la page pour ajouter un champ de date avec vérification du format',
  formDesignExportValue: 'Valeur de l’option',
  formDesignRadioGroupHint: 'Les boutons portant le même nom de champ forment un groupe',
  formDesignOptions: 'Options (une par ligne)',
  formDesignDateFormat: 'Format de date',
  formDesignDetect: 'Détection automatique',
  formDesignDetecting: 'Détection…',
  formDesignDetectHint:
    'Repérez les blancs, les cases et les espaces après « Libellé : » sur chaque page pour y ajouter des champs ; vérifiez et supprimez ceux qui sont inutiles',
  formDesignDetected: '{count} champs détectés et ajoutés ; ajustez-les ou supprimez-les au besoin',
  formDesignDetectedNone: 'Aucun blanc ni aucune case à convertir en champ',
  formDesignArrange: 'Organiser',
  formDesignArrangeHint:
    'Alignez, répartissez ou redimensionnez les champs sélectionnés (sélection multiple avec Shift ou par glissement)',
  formDesignAlignLeft: 'Aligner à gauche',
  formDesignAlignCenterH: 'Centrer horizontalement',
  formDesignAlignRight: 'Aligner à droite',
  formDesignAlignTop: 'Aligner en haut',
  formDesignAlignCenterV: 'Centrer verticalement',
  formDesignAlignBottom: 'Aligner en bas',
  formDesignDistributeH: 'Distribuer horizontalement',
  formDesignDistributeV: 'Distribuer verticalement',
  formDesignSameWidth: 'Même largeur',
  formDesignSameHeight: 'Même hauteur',
  formDesignSameSize: 'Même taille',
  formDesignProperties: 'Propriétés',
  formDesignCopy: 'Copier',
  formDesignPaste: 'Coller',
  formDesignDuplicate: 'Dupliquer',
  formDesignKeepTool: 'Continuer à ajouter',
  formDesignKeepToolHint:
    'Gardez l’outil de champ actif après chaque placement (ou maintenez Ctrl/⌘)',
  formDesignPreview: 'Aperçu',
  formDesignPreviewHint:
    'Essayez de remplir le formulaire comme un lecteur ; cliquez à nouveau pour reprendre la modification',
  formDesignPreviewOn:
    'Aperçu : remplissez les champs pour les essayer, puis désactivez l’aperçu pour les modifier',
  formDesignPlaceHint: 'Cliquez ou faites glisser sur la page pour placer le champ ; Esc annule',
  formDesignDone: 'Terminé',
  formDateInvalid: 'Saisissez une date au format {format}',
  formDatePick: 'Choisir une date',
  formDesignCancel: 'Annuler',
  formDesignExistingHint:
    'Champ enregistré : déplacer, redimensionner, rendre obligatoire ou supprimer',
  formDesignSignedLocked:
    'Ce champ est signé ; effacez la signature avant de le déplacer ou de le supprimer',
} satisfies Record<keyof typeof zh, string>
