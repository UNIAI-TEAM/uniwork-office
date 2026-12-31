import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LANGS } from '@genoffice/i18n'
import { aiUniworkStrings, askUniUiStrings } from '@genoffice/ui'
import { aiStrings as docsAiStrings } from '../../docs/src/renderer/i18n/strings-ai'
import { aiStrings as slidesAiStrings } from '../../slides/src/renderer/i18n/strings-ai'
import { collabPanelStrings } from '../../../packages/ui/src/strings-collab-panel'
import { webStrings } from '../../../web/modules/shared/i18n/strings-web'
import { askUniStrings } from '../src/renderer/src/i18n/strings-askuni'
import { syncStrings } from '../src/renderer/src/i18n/strings-sync'
import { uniworkHomeStrings } from '../src/renderer/src/i18n/strings-uniwork-home'
import { workbenchStrings } from '../src/renderer/src/i18n/strings-workbench'
import { strings } from '../src/renderer/src/strings'

/**
 * UNI-3062: the assistant is called Mind, as on the web, in every text a person reads.
 * "UniWork AI" stays where it names the service (provider row, sign-in, plan, credits, the switch
 * an organization turns on), which is what the web still calls it; "UniAI" stays for the separate
 * UniAI web app.
 */

type Dictionaries = Record<string, Record<string, string>>

const DICTIONARIES: Record<string, Dictionaries> = {
  shell: strings,
  askUni: askUniStrings,
  askUniShared: askUniUiStrings,
  uniworkHome: uniworkHomeStrings,
  workbench: workbenchStrings,
  sync: syncStrings,
  collabPanel: collabPanelStrings,
  docsAi: docsAiStrings,
  slidesAi: slidesAiStrings,
  web: webStrings,
}

/** sentences where the assistant itself reads, answers or fails: they name Mind */
const ASSISTANT_KEYS: [Dictionaries, string[]][] = [
  [
    aiUniworkStrings,
    [
      'aiUniworkDisclosure',
      'aiUniworkDisclosureLabel',
      'aiConversationRestarted',
      'aiErrRunLimit',
      'aiErrUnavailable',
      'aiErrGeneric',
      'aiErrOffline',
      'aiErrUnsupported',
      'aiErrQuestionTooLong',
      'aiErrQuestionRejected',
      'aiUniworkImagesNotSent',
    ],
  ],
  [syncStrings, ['uwRemoteNewerAi', 'uwRemoteStopAiConfirm']],
  [webStrings, ['uwRemoteNewerAi', 'uwRemoteStopAiConfirm']],
  [collabPanelStrings, ['collabAiDraftLabel']],
  [workbenchStrings, ['wbProfileHint']],
]

const table = (dictionaries: Dictionaries, lang: string) => dictionaries[lang]!

describe('the assistant is called Mind (UNI-3062)', () => {
  it.each([...LANGS])('%s: no text says UNI or Ask UNI', (lang) => {
    const old = Object.entries(DICTIONARIES).flatMap(([name, dictionaries]) =>
      Object.entries(table(dictionaries, lang))
        .filter(([, value]) => /\bUNI\b/.test(value))
        .map(([key]) => `${name}.${key}`),
    )
    expect(old).toEqual([])
  })

  it.each([...LANGS])('%s: the assistant sentences name Mind', (lang) => {
    const wrong = ASSISTANT_KEYS.flatMap(([dictionaries, keys]) =>
      keys.filter((key) => {
        const value = table(dictionaries, lang)[key]!
        return !value.includes('Mind') || /UniWork AI|UniAI/.test(value)
      }),
    )
    expect(wrong).toEqual([])
  })

  it.each([...LANGS])('%s: the Docs and Slides panel head is Mind', (lang) => {
    expect(table(docsAiStrings, lang).aiPanelTitle).toBe('Mind')
    expect(table(slidesAiStrings, lang).aiPanelTitle).toBe('Mind')
  })

  it.each([
    'apps/html/src/renderer/ai/AiPanel.tsx',
    'apps/markdown/src/renderer/ai/AiPanel.tsx',
    'apps/pdf/src/renderer/ai/AiPanel.tsx',
    'apps/sheets/src/renderer/ai/AiChatPanel.tsx',
  ])('%s: the panel head is Mind', (file) => {
    const source = readFileSync(join(__dirname, '../../..', file), 'utf8')
    expect(source).not.toMatch(/(label: |aria-label=)["']UniAI["']|^\s*UniAI\s*$/m)
    expect(source).toMatch(/aria-label=["']Mind["']/)
  })
})
