import type { zh } from './zh'

export const ru = {
  ribbonTabFormDesign: 'Конструктор форм',
  formDesignText: 'Текстовое поле',
  formDesignTextHint:
    'Нажмите или протяните на странице, чтобы добавить заполняемое текстовое поле',
  formDesignCheckbox: 'Флажок',
  formDesignCheckboxHint: 'Нажмите или протяните на странице, чтобы добавить флажок',
  formDesignSignature: 'Поле подписи',
  formDesignSignatureHint: 'Нажмите или протяните на странице, чтобы добавить поле подписи',
  formDesignDelete: 'Удалить поле',
  formDesignDeleted: 'Поле удалено',
  formDesignPending: 'Новых полей: {count}; они будут записаны в PDF при сохранении',
  formDesignEmptyHint: 'Выберите тип поля, затем нажмите или протяните на странице',
  formDesignRequired: 'Обязательное',
  formDesignMultiLine: 'Многострочное',
  formDesignDefaultValue: 'Значение по умолчанию',
  formDesignDefaultChecked: 'Выбрано по умолчанию',
  formDesignNameInvalid:
    'Имена полей должны быть уникальными и не могут содержать "." "/" или "\\"',
  formDesignExportValueTaken:
    'Каждому переключателю в группе нужно собственное непустое значение варианта',
  formDesignOptionsEmpty: 'В раскрывающемся списке должен быть хотя бы один вариант',
  formDesignRadio: 'Переключатель',
  formDesignRadioHint:
    'Нажмите или протяните, чтобы добавить переключатель; добавленные подряд переключатели образуют одну группу (с одинаковым именем)',
  formDesignChoice: 'Раскрывающийся список',
  formDesignChoiceHint: 'Нажмите или протяните на странице, чтобы добавить раскрывающийся список',
  formDesignDate: 'Поле даты',
  formDesignDateHint:
    'Нажмите или протяните на странице, чтобы добавить поле даты с проверкой формата',
  formDesignExportValue: 'Значение варианта',
  formDesignRadioGroupHint: 'Переключатели с одинаковым именем поля образуют одну группу',
  formDesignOptions: 'Варианты (по одному в строке)',
  formDesignDateFormat: 'Формат даты',
  formDesignDetect: 'Найти автоматически',
  formDesignDetecting: 'Поиск…',
  formDesignDetectHint:
    'Найти пустые места, рамки и пробелы после «Метка:» на каждой странице и добавить там поля; проверьте результат и удалите ненужное',
  formDesignDetected:
    'Найдено и добавлено полей: {count}; при необходимости измените или удалите их',
  formDesignDetectedNone: 'Не найдено пустых мест или рамок для преобразования в поля',
  formDesignArrange: 'Упорядочить',
  formDesignArrangeHint:
    'Выровняйте, распределите или измените размер выбранных полей (выберите несколько с Shift или протягиванием)',
  formDesignAlignLeft: 'По левому краю',
  formDesignAlignCenterH: 'Выровнять по центру',
  formDesignAlignRight: 'По правому краю',
  formDesignAlignTop: 'Выровнять по верхнему краю',
  formDesignAlignCenterV: 'Выровнять по середине',
  formDesignAlignBottom: 'Выровнять по нижнему краю',
  formDesignDistributeH: 'Распределить по горизонтали',
  formDesignDistributeV: 'Распределить по вертикали',
  formDesignSameWidth: 'Одинаковая ширина',
  formDesignSameHeight: 'Одинаковая высота',
  formDesignSameSize: 'Одинаковый размер',
  formDesignProperties: 'Свойства',
  formDesignCopy: 'Копировать',
  formDesignPaste: 'Вставить',
  formDesignDuplicate: 'Дублировать',
  formDesignKeepTool: 'Продолжать добавление',
  formDesignKeepToolHint:
    'Оставлять инструмент поля активным после каждого размещения (или удерживайте Ctrl/⌘)',
  formDesignPreview: 'Предпросмотр',
  formDesignPreviewHint:
    'Попробуйте заполнить форму как читатель; переключите снова, чтобы продолжить редактирование',
  formDesignPreviewOn:
    'Предпросмотр: заполните поля для проверки, затем выключите предпросмотр для редактирования',
  formDesignPlaceHint:
    'Нажмите или протяните на странице, чтобы разместить поле; Esc отменяет действие',
  formDesignDone: 'Готово',
  formDateInvalid: 'Введите дату в формате {format}',
  formDatePick: 'Выбрать дату',
  formDesignCancel: 'Отмена',
  formDesignExistingHint:
    'Сохранённое поле: переместить, изменить размер, сделать обязательным или удалить',
  formDesignSignedLocked:
    'Это поле подписано; очистите подпись перед перемещением или удалением поля',
} satisfies Record<keyof typeof zh, string>
