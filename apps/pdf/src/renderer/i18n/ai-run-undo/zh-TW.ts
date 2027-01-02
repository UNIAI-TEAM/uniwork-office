import type { zh } from './zh'

export const zhTW = {
  aiRunUndo: '復原本次操作',
  aiRunUndoDone: '已復原本次操作',
  aiRunUndoLater: '此後又有新的修改。請先復原它們，再復原本次操作。',
  aiRunUndoBusy: 'Mind 完成後即可使用。',
  aiEditsPaused: 'Mind 正在處理此文件，您的編輯已暫停；停止 Mind 後即可繼續。',
} satisfies Record<keyof typeof zh, string>
