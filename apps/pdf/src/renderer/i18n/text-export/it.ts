import type { zh } from './zh'

export const it = {
  convertToMarkdown: 'PDF in Markdown',
  convertToHtml: 'PDF in HTML',
  convertTextPreparing: 'Conversione in {format}… Preparazione…',
  convertTextRunning: 'Conversione in {format}… pagina {page} / {total}',
  pdfConvertFailedMsg: 'Esportazione in Markdown / HTML non riuscita',
  pdfMdLocalMissingMsg: 'Nel Markdown manca parte del contenuto',
  pdfMdLocalScannedDetail:
    'Non è stato riconosciuto testo modificabile, quindi il file Markdown non ha contenuto utilizzabile.',
  pdfMdLocalDroppedDetail:
    'Le pagine {pages} non sono state ricostruite in modo affidabile; il Markdown non può contenere immagini, quindi il loro contenuto manca.',
} satisfies Record<keyof typeof zh, string>
