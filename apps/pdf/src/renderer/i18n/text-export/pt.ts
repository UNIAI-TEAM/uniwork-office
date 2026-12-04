import type { zh } from './zh'

export const pt = {
  convertToMarkdown: 'PDF para Markdown',
  convertToHtml: 'PDF para HTML',
  convertTextPreparing: 'Convertendo para {format}… Preparando…',
  convertTextRunning: 'Convertendo para {format}… página {page} / {total}',
  pdfConvertFailedMsg: 'Falha ao exportar como Markdown / HTML',
  pdfMdLocalMissingMsg: 'Falta parte do conteúdo no Markdown',
  pdfMdLocalScannedDetail:
    'Nenhum texto editável pôde ser reconhecido, por isso o arquivo Markdown não tem conteúdo utilizável.',
  pdfMdLocalDroppedDetail:
    'A(s) página(s) {pages} não puderam ser reconstruídas com confiança; o Markdown não comporta imagens, então o conteúdo delas está ausente.',
} satisfies Record<keyof typeof zh, string>
