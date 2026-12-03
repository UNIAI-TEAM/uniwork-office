import type { zh } from './zh'

export const en = {
  convertToMarkdown: 'PDF to Markdown',
  convertToHtml: 'PDF to HTML',
  convertTextPreparing: 'Converting to {format}: preparing…',
  convertTextRunning: 'Converting to {format}… page {page} / {total}',
  pdfConvertFailedMsg: 'Export as Markdown / HTML failed',
  pdfMdLocalMissingMsg: 'Some content is missing from the Markdown',
  pdfMdLocalScannedDetail:
    'No editable text could be recognized, so the Markdown file has no usable content.',
  pdfMdLocalDroppedDetail:
    'Page(s) {pages} could not be reliably reconstructed; Markdown cannot carry images, so their content is missing.',
} satisfies Record<keyof typeof zh, string>
