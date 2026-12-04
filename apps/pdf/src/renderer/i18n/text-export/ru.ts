import type { zh } from './zh'

export const ru = {
  convertToMarkdown: 'PDF в Markdown',
  convertToHtml: 'PDF в HTML',
  convertTextPreparing: 'Конвертация в {format}… Подготовка…',
  convertTextRunning: 'Конвертация в {format}… страница {page} / {total}',
  pdfConvertFailedMsg: 'Не удалось экспортировать в Markdown / HTML',
  pdfMdLocalMissingMsg: 'В Markdown отсутствует часть содержимого',
  pdfMdLocalScannedDetail:
    'Редактируемый текст распознать не удалось, поэтому файл Markdown не содержит полезного содержимого.',
  pdfMdLocalDroppedDetail:
    'Страницы {pages} не удалось надёжно восстановить; Markdown не может содержать изображения, поэтому их содержимое отсутствует.',
} satisfies Record<keyof typeof zh, string>
