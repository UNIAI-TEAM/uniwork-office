import type { zh } from './zh'

export const fr = {
  convertToMarkdown: 'PDF en Markdown',
  convertToHtml: 'PDF en HTML',
  convertTextPreparing: 'Conversion en {format}… Préparation…',
  convertTextRunning: 'Conversion en {format}… page {page} / {total}',
  pdfConvertFailedMsg: "Échec de l'export en Markdown / HTML",
  pdfMdLocalMissingMsg: 'Une partie du contenu manque dans le Markdown',
  pdfMdLocalScannedDetail:
    "Aucun texte modifiable n'a pu être reconnu ; le fichier Markdown ne contient aucun contenu exploitable.",
  pdfMdLocalDroppedDetail:
    "La ou les pages {pages} n'ont pas pu être reconstruites de façon fiable ; le Markdown ne peut pas contenir d'images, leur contenu est donc absent.",
} satisfies Record<keyof typeof zh, string>
