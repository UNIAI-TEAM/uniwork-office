import type { zh } from './zh'

export const hu = {
  cloudTitle: 'UniWork felhőalapú AI',
  cloudStateReady: 'Elérhető',
  cloudStateNotEntitled: 'Nem része az előfizetésnek',
  cloudStateExhausted: 'Elfogytak az AI-kreditek',
  cloudStateUnavailable: 'Nem elérhető',
  cloudStateInactive: 'Az előfizetés inaktív',
  cloudCredits: 'AI-kreditek',
  cloudCreditsLeft: 'Még {remaining} / {limit}',
  cloudCreditsUnlimited: 'Korlátlan',
  cloudCreditsRenews: 'Megújulás: {date}',
  cloudToolsToggle: 'UniWork felhőeszközök használata',
  cloudToolsToggleDesc:
    'A webes keresés, a képgenerálás és a médiaelemzés a UniWork felhőjét használja, és AI-krediteket fogyaszt.',
} satisfies Record<keyof typeof zh, string>
