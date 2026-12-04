import type { zh } from './zh'

export const hu = {
  aiRunUndo: 'A műveletsor visszavonása',
  aiRunUndoDone: 'Műveletsor visszavonva',
  aiRunUndoLater:
    'Azóta újabb módosítások történtek. Először azokat vonja vissza, majd ezt a műveletsort.',
  aiRunUndoBusy: 'Az asszisztens munkájának befejezése után érhető el.',
  aiEditsPaused:
    'Az asszisztens ezen a dokumentumon dolgozik, ezért a szerkesztés szünetel. A folytatáshoz állítsa le az asszisztenst.',
} satisfies Record<keyof typeof zh, string>
