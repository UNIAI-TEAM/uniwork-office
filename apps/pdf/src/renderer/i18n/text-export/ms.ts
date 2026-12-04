import type { zh } from './zh'

export const ms = {
  convertToMarkdown: 'PDF kepada Markdown',
  convertToHtml: 'PDF kepada HTML',
  convertTextPreparing: 'Menukar kepada {format}… Sedang menyediakan…',
  convertTextRunning: 'Menukar kepada {format}… halaman {page} / {total}',
  pdfConvertFailedMsg: 'Gagal mengeksport sebagai Markdown / HTML',
  pdfMdLocalMissingMsg: 'Sebahagian kandungan tiada dalam Markdown',
  pdfMdLocalScannedDetail:
    'Tiada teks boleh edit yang dapat dikenal pasti, jadi fail Markdown tidak mempunyai kandungan yang boleh digunakan.',
  pdfMdLocalDroppedDetail:
    'Halaman {pages} tidak dapat dibina semula dengan boleh dipercayai; Markdown tidak boleh memuatkan imej, jadi kandungannya tiada.',
} satisfies Record<keyof typeof zh, string>
