import type { zh } from './zh'

export const hu = {
  collabMentionLabel: 'Személy megemlítése',
  collabMentionSearching: 'Keresés…',
  collabMentionCount: 'Találatok: {count}',
  collabMentionNoMatch:
    'A dokumentumhoz hozzáférők közül senki sem felel meg a keresésnek: „{query}”.',
  collabMentionNoCandidates: 'Más még nem fér hozzá ehhez a dokumentumhoz.',
  collabMentionError: 'A személyek listáját nem sikerült betölteni.',
  collabMentionNoAccessBadge: 'Nincs megtekintési joga',
} satisfies Record<keyof typeof zh, string>
