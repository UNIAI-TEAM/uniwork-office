import type { zh } from './zh'
import { en } from './en'

export const hu = {
  ...en,
  certRefresh: 'Frissítés',
  certPassword: 'Jelszó',
  certChecking: 'Ellenőrzés…',
  certLocation: 'Hely',
  certPage: 'Oldal',
  sigOnPage: 'Oldal: {page}',
  sigLocation: 'Hely',
  sigSubject: 'Tárgy',
} satisfies Record<keyof typeof zh, string>
