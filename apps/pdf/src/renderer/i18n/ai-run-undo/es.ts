import type { zh } from './zh'

export const es = {
  aiRunUndo: 'Deshacer esta ejecución',
  aiRunUndoDone: 'Ejecución deshecha',
  aiRunUndoLater:
    'Hay cambios posteriores a esta ejecución. Deshazlos primero y luego deshaz la ejecución.',
  aiRunUndoBusy: 'Disponible cuando Mind termine.',
  aiEditsPaused:
    'Mind está trabajando en este documento. Tus ediciones están en pausa; detén Mind para continuar.',
} satisfies Record<keyof typeof zh, string>
