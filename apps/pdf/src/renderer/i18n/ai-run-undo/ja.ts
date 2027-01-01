import type { zh } from './zh'

export const ja = {
  aiRunUndo: 'この実行を元に戻す',
  aiRunUndoDone: '実行を元に戻しました',
  aiRunUndoLater:
    'この実行のあとに別の変更があります。先にそれらを元に戻してから、この実行を元に戻してください。',
  aiRunUndoBusy: 'Mind の処理が終わると使えます。',
  aiEditsPaused:
    'Mind がこのドキュメントを処理中です。あなたの編集は一時停止されています。続けるには Mind を停止してください。',
} satisfies Record<keyof typeof zh, string>
