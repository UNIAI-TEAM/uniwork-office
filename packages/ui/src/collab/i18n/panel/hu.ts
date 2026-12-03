import type { zh } from './zh'
import { en } from './en'

export const hu = {
  ...en,
  collabComments: 'Megjegyzések',
  collabLoading: 'Betöltés…',
  collabRetry: 'Újrapróbálkozás',
  collabViewOnlyBadge: 'Csak megtekintés',
  collabAnchorPage: 'Oldal: {page}',
  collabResolved: 'Megoldottnak jelölve',
  collabReopen: 'Újranyitás',
  collabReply: 'Válasz',
  collabActions: 'További műveletek',
  collabEdit: 'Szerkesztés',
  collabSave: 'Mentés',
  collabCancel: 'Mégse',
  collabFormerMember: 'Korábbi tag',
  collabSend: 'Küldés',
  collabDiscard: 'Elvetés',
  collabDismissNotice: 'Elrejtés',
} satisfies Record<keyof typeof zh, string>
