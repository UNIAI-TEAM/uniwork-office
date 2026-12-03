import type { zh } from './zh'

export const id = {
  convertToMarkdown: 'PDF ke Markdown',
  convertToHtml: 'PDF ke HTML',
  convertTextPreparing: 'Mengonversi ke {format}… Menyiapkan…',
  convertTextRunning: 'Mengonversi ke {format}… halaman {page} / {total}',
  pdfConvertFailedMsg: 'Gagal mengekspor sebagai Markdown / HTML',
  pdfMdLocalMissingMsg: 'Sebagian konten hilang dari Markdown',
  pdfMdLocalScannedDetail:
    'Tidak ada teks yang dapat diedit yang dikenali, sehingga file Markdown tidak memiliki konten yang dapat digunakan.',
  pdfMdLocalDroppedDetail:
    'Halaman {pages} tidak dapat direkonstruksi dengan andal; Markdown tidak dapat memuat gambar, sehingga kontennya hilang.',
} satisfies Record<keyof typeof zh, string>
