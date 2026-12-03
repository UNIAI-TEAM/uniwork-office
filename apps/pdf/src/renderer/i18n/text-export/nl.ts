import type { zh } from './zh'

export const nl = {
  convertToMarkdown: 'PDF naar Markdown',
  convertToHtml: 'PDF naar HTML',
  convertTextPreparing: 'Converteren naar {format}… Voorbereiden…',
  convertTextRunning: 'Converteren naar {format}… pagina {page} / {total}',
  pdfConvertFailedMsg: 'Exporteren als Markdown / HTML mislukt',
  pdfMdLocalMissingMsg: 'Een deel van de inhoud ontbreekt in de Markdown',
  pdfMdLocalScannedDetail:
    'Er is geen bewerkbare tekst herkend, dus het Markdown-bestand bevat geen bruikbare inhoud.',
  pdfMdLocalDroppedDetail:
    "Pagina('s) {pages} konden niet betrouwbaar worden gereconstrueerd; Markdown kan geen afbeeldingen bevatten, dus hun inhoud ontbreekt.",
} satisfies Record<keyof typeof zh, string>
