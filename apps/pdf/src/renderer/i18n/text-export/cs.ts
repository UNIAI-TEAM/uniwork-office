import type { zh } from './zh'

export const cs = {
  convertToMarkdown: 'PDF do Markdown',
  convertToHtml: 'PDF do HTML',
  convertTextPreparing: 'Převod do {format}u… Příprava…',
  convertTextRunning: 'Převod do {format}u… stránka {page} / {total}',
  pdfConvertFailedMsg: 'Export do Markdown / HTMLu se nezdařil',
  pdfMdLocalMissingMsg: 'V Markdownu chybí část obsahu',
  pdfMdLocalScannedDetail:
    'Nepodařilo se rozpoznat upravitelný text, soubor Markdown proto neobsahuje použitelný obsah.',
  pdfMdLocalDroppedDetail:
    'Stránky {pages} se nepodařilo spolehlivě rekonstruovat; Markdown nemůže obsahovat obrázky, takže jejich obsah chybí.',
} satisfies Record<keyof typeof zh, string>
