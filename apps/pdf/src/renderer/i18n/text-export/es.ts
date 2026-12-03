import type { zh } from './zh'

export const es = {
  convertToMarkdown: 'PDF a Markdown',
  convertToHtml: 'PDF a HTML',
  convertTextPreparing: 'Convirtiendo a {format}… Preparando…',
  convertTextRunning: 'Convirtiendo a {format}… página {page} / {total}',
  pdfConvertFailedMsg: 'Error al exportar como Markdown / HTML',
  pdfMdLocalMissingMsg: 'Falta parte del contenido en el Markdown',
  pdfMdLocalScannedDetail:
    'No se pudo reconocer texto editable, por lo que el archivo Markdown no tiene contenido utilizable.',
  pdfMdLocalDroppedDetail:
    'La(s) página(s) {pages} no se pudieron reconstruir de forma fiable; Markdown no admite imágenes, así que su contenido falta.',
} satisfies Record<keyof typeof zh, string>
