import type { zh } from './zh'

export const hu = {
  aiWebClose: 'Bezárás',
  aiWebStateCreditsTitle: 'Elfogyott az AI-kreditkeret',
  aiWebStateCreditsBody:
    'A szervezet felhasználta az erre az időszakra kapott összes UniWork AI-kreditet. Forduljon a rendszergazdához, vagy várja meg a keret megújulását.',
  aiWebStateEntitlementTitle: 'Az előfizetés nem tartalmazza ezt az AI-funkciót',
  aiWebStateEntitlementBody:
    'A szervezet UniWork-előfizetése nem tartalmazza ezt az AI-funkciót. Forduljon a rendszergazdához.',
  aiWebStateRateTitle: 'Túl sok AI-kérés',
  aiWebStateRateBody: 'Várjon {seconds} másodpercet, majd próbálja újra.',
  aiWebStateRateBodyNow: 'Várjon egy kicsit, majd próbálja újra.',
  aiWebStateUnreachableTitle: 'Nem érhető el az AI-szolgáltató',
  aiWebStateUnreachableBody:
    'A UniWork nem érte el az AI-szolgáltatót. Próbálja újra egy kis idő múlva.',
  aiWebStateCloudTitle: 'A felhőalapú eszköz nem érhető el',
  aiWebStateCloudBody: 'Ez a UniWork AI-eszköz még nincs beállítva a kiszolgálón.',
  aiWebStateOutageTitle: 'A UniWork átmenetileg nem érhető el',
  aiWebStateOutageBody:
    'Most nem sikerült kapcsolódni a UniWorkhöz. Próbálja újra egy kis idő múlva.',
  aiWebStateSessionTitle: 'Lejárt munkamenet',
  aiWebStateSessionBody: 'A folytatáshoz nyissa meg újra a dokumentumot a UniWorkből.',
  aiWebStateRefusedTitle: 'A kérés elutasítva',
  aiWebStateRefusedBody: 'A kiszolgáló elutasította az AI-kérést.',
  aiWebStateUnknownTitle: 'Sikertelen AI-kérés',
  aiWebStateUnknownBody: 'Hiba történt. Próbálja újra.',

  // U-02 catalogue S10: workbook over the web AI size limit
  aiErrWorkbookTooLarge:
    'Ez a munkafüzet túl nagy a webes AI használatához. Nyissa meg a UniWork Office alkalmazásban.',

  // UNI-2264: the next turn of a job handed over from UniWork (ai.start)
  aiHandoffContinue: 'Folytassa a következő résszel.',
} satisfies Record<keyof typeof zh, string>
