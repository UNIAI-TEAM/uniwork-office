/** Starter prompts of an empty chat, which fill the box and do not send; both AI panels offer them. */
import type { StringKey } from '../i18n/locale'

/** a blank document gets generation starters */
export const DRAFT_STARTER_PROMPTS: StringKey[] = [
  'aiStarterWeeklyReport',
  'aiStarterLaunchPost',
  'aiStarterEventOutline',
]

/** a document with content gets edit starters */
export const EDIT_STARTER_PROMPTS: StringKey[] = [
  'aiStarterSummarize',
  'aiStarterPolishAll',
  'aiStarterContinue',
  'aiStarterFillTemplate',
  'aiStarterMindMap',
]

/** a view-only document keeps only the starter that does not edit it */
export const READ_ONLY_STARTER_PROMPTS: StringKey[] = ['aiStarterSummarize']
