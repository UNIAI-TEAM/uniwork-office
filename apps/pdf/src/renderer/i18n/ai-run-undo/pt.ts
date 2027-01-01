import type { zh } from './zh'

export const pt = {
  aiRunUndo: 'Desfazer esta execução',
  aiRunUndoDone: 'Execução desfeita',
  aiRunUndoLater:
    'Há alterações feitas depois desta execução. Desfaça-as primeiro e depois desfaça a execução.',
  aiRunUndoBusy: 'Disponível quando o Mind terminar.',
  aiEditsPaused:
    'O Mind está trabalhando neste documento. Suas edições estão pausadas; pare o Mind para continuar.',
} satisfies Record<keyof typeof zh, string>
