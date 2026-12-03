import type { zh } from './zh'
import { en } from './en'

export const hu = {
  ...en,
  askUniKindDocument: 'Dokumentum',
  askUniKindChat: 'Csevegés',
  askUniKindOther: 'Egyéb',
  askUniOpenBrowser: 'Megnyitás böngészőben',
  askUniStop: 'Leállítás',
  askUniSend: 'Küldés',
  askUniV2Retry: 'Újrapróbálkozás',
  askUniV2ThreadLoading: 'Betöltés…',
  askUniV2CiteOpen: 'Megnyitás',
  askUniV2Copy: 'Másolás',
  askUniV2Copied: 'Másolva',
  askUniV2Regenerate: 'Újragenerálás',
  askUniDocNewChat: 'Új csevegés',
} satisfies Record<keyof typeof zh, string>
