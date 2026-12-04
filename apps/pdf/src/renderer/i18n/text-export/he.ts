import type { zh } from './zh'

export const he = {
  convertToMarkdown: 'PDF ל-Markdown',
  convertToHtml: 'PDF ל-HTML',
  convertTextPreparing: 'ממיר ל-{format}… מכין…',
  convertTextRunning: 'ממיר ל-{format}… עמוד {page} / {total}',
  pdfConvertFailedMsg: 'הייצוא כ-Markdown / HTML נכשל',
  pdfMdLocalMissingMsg: 'חלק מהתוכן חסר ב-Markdown',
  pdfMdLocalScannedDetail: 'לא זוהה טקסט הניתן לעריכה, ולכן בקובץ ה-Markdown אין תוכן שימושי.',
  pdfMdLocalDroppedDetail:
    'לא ניתן היה לשחזר באופן אמין את עמוד(ים) {pages}; Markdown אינו יכול להכיל תמונות, ולכן תוכנם חסר.',
} satisfies Record<keyof typeof zh, string>
