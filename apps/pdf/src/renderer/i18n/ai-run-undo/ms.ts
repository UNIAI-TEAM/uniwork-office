import type { zh } from './zh'

export const ms = {
  aiRunUndo: 'Buat asal larian ini',
  aiRunUndoDone: 'Larian dibuat asal',
  aiRunUndoLater:
    'Ada perubahan selepas larian ini. Buat asal perubahan itu dahulu, kemudian buat asal larian ini.',
  aiRunUndoBusy: 'Tersedia selepas Mind selesai.',
  aiEditsPaused:
    'Mind sedang mengerjakan dokumen ini. Suntingan anda dijeda; hentikan Mind untuk meneruskan.',
} satisfies Record<keyof typeof zh, string>
