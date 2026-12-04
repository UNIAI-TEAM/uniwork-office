import type { zh } from './zh'

export const hu = {
  setRestoreSession: 'Legutóbbi dokumentumok újranyitása',
  setRestoreSessionDesc:
    'A UniWork Office bezárásakor nyitva lévő dokumentumok a következő indításkor automatikusan megnyílnak.',
  setAutoUpdateCheck: 'Frissítések automatikus keresése',
  setAutoUpdateCheckDesc:
    'Ha kikapcsolod, a UniWork Office nem keres új verziót indításkor és a háttérben sem. A frissítést továbbra is elindíthatod a Súgó › Frissítések keresése menüből.',
} satisfies Record<keyof typeof zh, string>
