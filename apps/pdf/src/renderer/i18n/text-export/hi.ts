import type { zh } from './zh'

export const hi = {
  convertToMarkdown: 'PDF से Markdown',
  convertToHtml: 'PDF से HTML',
  convertTextPreparing: '{format} में बदला जा रहा है… तैयार किया जा रहा है…',
  convertTextRunning: '{format} में बदला जा रहा है… पृष्ठ {page} / {total}',
  pdfConvertFailedMsg: 'Markdown / HTML के रूप में निर्यात विफल रहा',
  pdfMdLocalMissingMsg: 'Markdown में कुछ सामग्री गायब है',
  pdfMdLocalScannedDetail:
    'कोई संपादन योग्य पाठ पहचाना नहीं जा सका, इसलिए Markdown फ़ाइल में उपयोगी सामग्री नहीं है।',
  pdfMdLocalDroppedDetail:
    'पृष्ठ {pages} को विश्वसनीय रूप से पुनर्निर्मित नहीं किया जा सका; Markdown में छवियाँ नहीं रखी जा सकतीं, इसलिए उनकी सामग्री गायब है।',
} satisfies Record<keyof typeof zh, string>
