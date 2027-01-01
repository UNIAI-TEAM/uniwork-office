import type { zh } from './zh'

export const fr = {
  aiRunUndo: 'Annuler cette exécution',
  aiRunUndoDone: 'Exécution annulée',
  aiRunUndoLater:
    'Des modifications ont été faites après cette exécution. Annulez-les d’abord, puis annulez l’exécution.',
  aiRunUndoBusy: 'Disponible quand Mind a terminé.',
  aiEditsPaused:
    'Mind travaille sur ce document. Vos modifications sont suspendues ; arrêtez Mind pour continuer.',
} satisfies Record<keyof typeof zh, string>
