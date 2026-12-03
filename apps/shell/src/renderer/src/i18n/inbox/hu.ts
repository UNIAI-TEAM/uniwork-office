import type { zh } from './zh'
import { en } from './en'

export const hu = {
  ...en,
  inboxFilterAll: 'Összes',
  inboxCategoryMeetings: 'Értekezletek',
  inboxGroupToday: 'Ma',
  inboxGroupYesterday: 'Tegnap',
  inboxArchive: 'Archiválás',
  inboxUndo: 'Visszavonás',
  inboxLoadingOlder: 'Betöltés…',
  inboxError: 'Hiba történt. Próbálja újra.',
} satisfies Record<keyof typeof zh, string>
