import type { zh } from './zh'

export const it = {
  aiRunUndo: 'Annulla questa esecuzione',
  aiRunUndoDone: 'Esecuzione annullata',
  aiRunUndoLater:
    'Dopo questa esecuzione ci sono altre modifiche. Annullale prima, poi annulla l’esecuzione.',
  aiRunUndoBusy: 'Disponibile quando Mind ha finito.',
  aiEditsPaused:
    'Mind sta lavorando a questo documento. Le tue modifiche sono in pausa; ferma Mind per continuare.',
} satisfies Record<keyof typeof zh, string>
