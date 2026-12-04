import type { zh } from './zh'

export const hu = {
  convertToMarkdown: 'PDF-ből Markdown',
  convertToHtml: 'PDF-ből HTML',
  convertTextPreparing: 'Átalakítás {format}be: előkészítés…',
  convertTextRunning: 'Átalakítás {format}be… {page}. oldal, összesen: {total}',
  pdfConvertFailedMsg: 'Nem sikerült az exportálás Markdown / HTML formátumba',
  pdfMdLocalMissingMsg: 'A Markdownból hiányzik néhány tartalomrész',
  pdfMdLocalScannedDetail:
    'Nem volt felismerhető szerkeszthető szöveg, ezért a Markdown-fájl nem tartalmaz használható tartalmat.',
  pdfMdLocalDroppedDetail:
    'Ezeket az oldalakat nem sikerült megbízhatóan rekonstruálni: {pages}; a Markdown nem tud képeket tárolni, így a tartalmuk hiányzik.',
} satisfies Record<keyof typeof zh, string>
