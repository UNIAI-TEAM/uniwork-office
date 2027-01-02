import type { zh } from './zh'

export const id = {
  backlinks: 'Tautan balik',
  backlinksEmpty: 'Belum ada catatan yang menaut ke sini.',
  backlinksRefresh: 'Segarkan tautan balik',
  graph: 'Tampilan graf',
  graphClose: 'Tutup graf',
  graphEmpty: 'Vault belum memiliki catatan.',
  graphTruncated: 'Terlalu banyak catatan: graf menampilkan {shown} pertama dari {total}.',
  suggestCreateNote: 'Buat catatan baru',
  tags: 'Tag',
  tagsEmpty: 'Belum ada #tag di vault',
  blockLink: 'Salin tautan ke blok',
  blockLinkCopied: '{link} disalin',
  blockLinkNone: 'Tidak ada blok untuk ditautkan di sini',
  insertFootnote: 'Catatan kaki',
  statusWords: '{n} kata',
  statusChars: '{n} karakter',
  highlight: 'Sorot',
  diskChangedMsg: 'File ini diubah oleh program lain.',
  diskConflictMsg: 'File ini berubah di disk; menyimpan akan menimpa perubahan tersebut.',
  diskReload: 'Muat ulang',
  diskKeepMine: 'Pertahankan milik saya',
  diskOverwrite: 'Tetap timpa',
  aiEditsPaused:
    'Mind sedang mengerjakan dokumen ini. Suntingan Anda dijeda; hentikan Mind untuk melanjutkan.',
} satisfies Record<keyof typeof zh, string>
