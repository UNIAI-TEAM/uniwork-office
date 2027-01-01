import type { zh } from './zh'

export const hu = {
  aiRunUndo: 'A műveletsor visszavonása',
  aiRunUndoDone: 'Műveletsor visszavonva',
  aiRunUndoLater:
    'Azóta újabb módosítások történtek. Először azokat vonja vissza, majd ezt a műveletsort.',
  aiRunUndoBusy: 'A Mind munkájának befejezése után érhető el.',
  aiEditsPaused:
    'A Mind ezen a dokumentumon dolgozik, ezért a szerkesztés szünetel. A folytatáshoz állítsa le a Mindot.',
} satisfies Record<keyof typeof zh, string>
