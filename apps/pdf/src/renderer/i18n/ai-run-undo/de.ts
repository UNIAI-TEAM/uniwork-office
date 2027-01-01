import type { zh } from './zh'

export const de = {
  aiRunUndo: 'Diesen Lauf rückgängig machen',
  aiRunUndoDone: 'Lauf rückgängig gemacht',
  aiRunUndoLater:
    'Nach diesem Lauf gab es weitere Änderungen. Machen Sie diese zuerst rückgängig, dann den Lauf.',
  aiRunUndoBusy: 'Verfügbar, sobald Mind fertig ist.',
  aiEditsPaused:
    'Mind arbeitet an diesem Dokument. Ihre Änderungen sind pausiert; beenden Sie Mind, um fortzufahren.',
} satisfies Record<keyof typeof zh, string>
