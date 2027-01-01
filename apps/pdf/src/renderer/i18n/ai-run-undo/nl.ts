import type { zh } from './zh'

export const nl = {
  aiRunUndo: 'Deze uitvoering ongedaan maken',
  aiRunUndoDone: 'Uitvoering ongedaan gemaakt',
  aiRunUndoLater:
    'Na deze uitvoering zijn er nog andere wijzigingen gedaan. Maak die eerst ongedaan en daarna de uitvoering.',
  aiRunUndoBusy: 'Beschikbaar zodra Mind klaar is.',
  aiEditsPaused:
    'Mind werkt aan dit document. Je bewerkingen zijn gepauzeerd; stop Mind om door te gaan.',
} satisfies Record<keyof typeof zh, string>
