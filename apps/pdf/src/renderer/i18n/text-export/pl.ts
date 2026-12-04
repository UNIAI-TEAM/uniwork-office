import type { zh } from './zh'

export const pl = {
  convertToMarkdown: 'PDF na Markdown',
  convertToHtml: 'PDF na HTML',
  convertTextPreparing: 'Konwertowanie do {format}… Przygotowywanie…',
  convertTextRunning: 'Konwertowanie do {format}… strona {page} / {total}',
  pdfConvertFailedMsg: 'Eksport do formatu Markdown / HTML nie powiódł się',
  pdfMdLocalMissingMsg: 'W pliku Markdown brakuje części treści',
  pdfMdLocalScannedDetail:
    'Nie rozpoznano edytowalnego tekstu, więc plik Markdown nie zawiera użytecznej treści.',
  pdfMdLocalDroppedDetail:
    'Stron {pages} nie udało się wiarygodnie odtworzyć; Markdown nie może zawierać obrazów, więc ich treści brakuje.',
} satisfies Record<keyof typeof zh, string>
