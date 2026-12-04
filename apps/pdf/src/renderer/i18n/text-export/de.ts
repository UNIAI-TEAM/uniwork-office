import type { zh } from './zh'

export const de = {
  convertToMarkdown: 'PDF in Markdown',
  convertToHtml: 'PDF in HTML',
  convertTextPreparing: 'In {format} umwandeln… Vorbereitung…',
  convertTextRunning: 'In {format} umwandeln… Seite {page} / {total}',
  pdfConvertFailedMsg: 'Markdown / HTML-Export fehlgeschlagen',
  pdfMdLocalMissingMsg: 'Im Markdown fehlt ein Teil des Inhalts',
  pdfMdLocalScannedDetail:
    'Es konnte kein bearbeitbarer Text erkannt werden, die Markdown-Datei enthält keinen verwertbaren Inhalt.',
  pdfMdLocalDroppedDetail:
    'Seite(n) {pages} konnten nicht zuverlässig rekonstruiert werden; Markdown kann keine Bilder enthalten, daher fehlt ihr Inhalt.',
} satisfies Record<keyof typeof zh, string>
