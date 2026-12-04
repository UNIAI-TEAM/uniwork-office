import type { zh } from './zh'

export const es = {
  ribbonTabFormDesign: 'Diseño de formularios',
  formDesignText: 'Campo de texto',
  formDesignTextHint: 'Haz clic o arrastra en la página para añadir un campo de texto rellenable',
  formDesignCheckbox: 'Casilla de verificación',
  formDesignCheckboxHint:
    'Haz clic o arrastra en la página para añadir una casilla de verificación',
  formDesignSignature: 'Campo de firma',
  formDesignSignatureHint: 'Haz clic o arrastra en la página para añadir un campo de firma',
  formDesignDelete: 'Eliminar campo',
  formDesignDeleted: 'Campo eliminado',
  formDesignPending: '{count} campos nuevos, que se escribirán en el PDF al guardar',
  formDesignEmptyHint: 'Elige un tipo de campo y haz clic o arrastra en la página',
  formDesignRequired: 'Obligatorio',
  formDesignMultiLine: 'Varias líneas',
  formDesignDefaultValue: 'Valor predeterminado',
  formDesignDefaultChecked: 'Marcada de forma predeterminada',
  formDesignNameInvalid:
    'Los nombres de campo deben ser únicos y no pueden contener "." "/" ni "\\"',
  formDesignExportValueTaken:
    'Cada botón de un grupo de opciones necesita un valor de opción propio y no vacío',
  formDesignOptionsEmpty: 'Una lista desplegable necesita al menos una opción',
  formDesignRadio: 'Botón de opción',
  formDesignRadioHint:
    'Haz clic o arrastra para añadir un botón de opción; los botones consecutivos se unen en un grupo (mismo nombre)',
  formDesignChoice: 'Lista desplegable',
  formDesignChoiceHint: 'Haz clic o arrastra en la página para añadir una lista desplegable',
  formDesignDate: 'Campo de fecha',
  formDesignDateHint:
    'Haz clic o arrastra en la página para añadir un campo de fecha con comprobación de formato',
  formDesignExportValue: 'Valor de la opción',
  formDesignRadioGroupHint: 'Los botones con el mismo nombre de campo forman un grupo',
  formDesignOptions: 'Opciones (una por línea)',
  formDesignDateFormat: 'Formato de fecha',
  formDesignDetect: 'Detectar automáticamente',
  formDesignDetecting: 'Detectando…',
  formDesignDetectHint:
    'Busca espacios en blanco, casillas y huecos después de «Etiqueta:» en cada página y añade campos; revísalos y elimina los que no necesites',
  formDesignDetected:
    '{count} campos detectados y añadidos; ajústalos o elimínalos según sea necesario',
  formDesignDetectedNone:
    'No se encontraron espacios en blanco ni casillas que convertir en campos',
  formDesignArrange: 'Organizar',
  formDesignArrangeHint:
    'Alinea, distribuye o cambia el tamaño de los campos seleccionados (selecciona varios con Shift o arrastrando)',
  formDesignAlignLeft: 'Alinear a la izquierda',
  formDesignAlignCenterH: 'Centrar horizontalmente',
  formDesignAlignRight: 'Alinear a la derecha',
  formDesignAlignTop: 'Alinear en la parte superior',
  formDesignAlignCenterV: 'Alinear al medio',
  formDesignAlignBottom: 'Alinear en la parte inferior',
  formDesignDistributeH: 'Distribuir horizontalmente',
  formDesignDistributeV: 'Distribuir verticalmente',
  formDesignSameWidth: 'Mismo ancho',
  formDesignSameHeight: 'Misma altura',
  formDesignSameSize: 'Mismo tamaño',
  formDesignProperties: 'Propiedades',
  formDesignCopy: 'Copiar',
  formDesignPaste: 'Pegar',
  formDesignDuplicate: 'Duplicar',
  formDesignKeepTool: 'Seguir añadiendo',
  formDesignKeepToolHint:
    'Mantén activa la herramienta de campos tras cada colocación (o mantén pulsado Ctrl/⌘)',
  formDesignPreview: 'Vista previa',
  formDesignPreviewHint:
    'Prueba a rellenar el formulario como lo haría un lector; pulsa de nuevo para seguir editando',
  formDesignPreviewOn:
    'Vista previa: rellena los campos para probarlos y desactiva la vista previa para editar',
  formDesignPlaceHint: 'Haz clic o arrastra en la página para colocar el campo; Esc cancela',
  formDesignDone: 'Listo',
  formDateInvalid: 'Introduce una fecha con el formato {format}',
  formDatePick: 'Elegir una fecha',
  formDesignCancel: 'Cancelar',
  formDesignExistingHint:
    'Campo guardado: mover, cambiar tamaño, marcar como obligatorio o eliminar',
  formDesignSignedLocked: 'Este campo está firmado; borra la firma antes de moverlo o eliminarlo',
} satisfies Record<keyof typeof zh, string>
