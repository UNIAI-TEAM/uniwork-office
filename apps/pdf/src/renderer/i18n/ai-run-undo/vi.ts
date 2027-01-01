import type { zh } from './zh'

export const vi = {
  aiRunUndo: 'Hoàn tác lượt này',
  aiRunUndoDone: 'Đã hoàn tác lượt này',
  aiRunUndoLater: 'Đã có thay đổi sau lượt này. Hãy hoàn tác chúng trước, rồi hoàn tác lượt này.',
  aiRunUndoBusy: 'Dùng được khi Mind làm xong.',
  aiEditsPaused:
    'Mind đang làm việc với tài liệu này. Bạn tạm thời không sửa được; hãy dừng Mind để tiếp tục.',
} satisfies Record<keyof typeof zh, string>
