import type { zh } from './zh'

export const ar = {
  convertToMarkdown: 'PDF إلى Markdown',
  convertToHtml: 'PDF إلى HTML',
  convertTextPreparing: 'جارٍ التحويل إلى {format}… جارٍ التجهيز…',
  convertTextRunning: 'جارٍ التحويل إلى {format}… الصفحة {page} / {total}',
  pdfConvertFailedMsg: 'فشل التصدير كملف Markdown / HTML',
  pdfMdLocalMissingMsg: 'بعض المحتوى مفقود من ملف Markdown',
  pdfMdLocalScannedDetail:
    'تعذر التعرف على نص قابل للتحرير، لذا لا يحتوي ملف Markdown على محتوى قابل للاستخدام.',
  pdfMdLocalDroppedDetail:
    'تعذر إعادة بناء الصفحة (الصفحات) {pages} بشكل موثوق؛ لا يمكن لـ Markdown حمل الصور، لذا محتواها مفقود.',
} satisfies Record<keyof typeof zh, string>
