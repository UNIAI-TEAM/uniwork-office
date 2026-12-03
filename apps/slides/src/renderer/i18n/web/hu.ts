import type { zh } from './zh'
import { en } from './en'

export const hu = {
  ...en,
  webConflictBody:
    'A módosítások még nincsenek a UniWorkben. Kijelentkezésig ebben a böngészőben maradnak.',
  webConflictOverwrite: 'Felülírás…',
  webConflictReload: 'A legújabb verzió betöltése',
  webDiscardTitle: 'Elveti a nem mentett módosításokat?',
  webDiscard: 'Elvetés és megnyitás',
  webCancel: 'Mégse',
  webOk: 'OK',
  webCommentAuthor: 'Felhasználó',
} satisfies Record<keyof typeof zh, string>
