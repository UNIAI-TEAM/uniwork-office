import type { zh } from './zh'

export const ar = {
  aiRunUndo: 'تراجع عن هذه الجولة',
  aiRunUndoDone: 'تم التراجع عن الجولة',
  aiRunUndoLater: 'هناك تغييرات أُجريت بعد هذه الجولة. تراجع عنها أولًا ثم تراجع عن الجولة.',
  aiRunUndoBusy: 'يتوفر عندما ينتهي Mind.',
  aiEditsPaused: 'Mind يعمل على هذا المستند. تعديلاتك متوقفة مؤقتًا؛ أوقف Mind للمتابعة.',
} satisfies Record<keyof typeof zh, string>
