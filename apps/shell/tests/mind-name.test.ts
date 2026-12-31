import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LANGS } from '@genoffice/i18n'
import { AI_SKILLS_LABELS, aiUniworkStrings, askUniUiStrings } from '@genoffice/ui'
import { aiNoticeText } from '../../../packages/ai-provider/src/ai-notice'
import { AI_MODEL_PICKER_STRINGS } from '../../../packages/ui/src/strings-ai-model-picker'
import { aiWebStrings } from '../../../web/modules/shared/i18n/strings-ai-web'
import { strings as docsStrings } from '../../docs/src/renderer/i18n/strings'
import { strings as htmlStrings } from '../../html/src/renderer/i18n/strings'
import { strings as sheetsStrings } from '../../sheets/src/renderer/i18n/strings'
import { strings as slidesStrings } from '../../slides/src/renderer/i18n/strings'
import { aiStrings as docsAiStrings } from '../../docs/src/renderer/i18n/strings-ai'
import { aiStrings as slidesAiStrings } from '../../slides/src/renderer/i18n/strings-ai'
import { ribbonStrings as docsRibbonStrings } from '../../docs/src/renderer/i18n/strings-ribbon'
import { appStrings as htmlAppStrings } from '../../html/src/renderer/i18n/strings-app'
import { aiStrings as htmlAiStrings } from '../../html/src/renderer/i18n/strings-ai'
import { strings as markdownStrings } from '../../markdown/src/renderer/i18n/strings'
import { strings as pdfStrings } from '../../pdf/src/renderer/i18n/strings'
import { aiStrings as sheetsAiStrings } from '../../sheets/src/renderer/i18n/strings-ai'
import { appStrings as sheetsAppStrings } from '../../sheets/src/renderer/i18n/strings-app'
import { ribbonStrings as slidesRibbonStrings } from '../../slides/src/renderer/i18n/strings-ribbon'
import { collabPanelStrings } from '../../../packages/ui/src/strings-collab-panel'
import { webStrings } from '../../../web/modules/shared/i18n/strings-web'
import { askUniStrings } from '../src/renderer/src/i18n/strings-askuni'
import { syncStrings } from '../src/renderer/src/i18n/strings-sync'
import { uniworkHomeStrings } from '../src/renderer/src/i18n/strings-uniwork-home'
import { workbenchStrings } from '../src/renderer/src/i18n/strings-workbench'
import { strings } from '../src/renderer/src/strings'

/**
 * UNI-3062: the assistant is called Mind, as on the web, in every text a person reads; the
 * editors' panel says so where it speaks of the service too (plan, credits, the organization's
 * switch). "UniWork" alone stays where a sentence says who the content is sent to, and "UniAI"
 * stays for the separate UniAI web app.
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

/** every dictionary an editor's AI panel reads */
const PANEL: Record<string, Record<string, unknown>> = {
  aiUniwork: aiUniworkStrings,
  modelPicker: AI_MODEL_PICKER_STRINGS,
  skills: AI_SKILLS_LABELS,
  aiWeb: aiWebStrings,
}
const SERVICE_NAME = /UniWork[ -](AI|KI)/

describe("the editors' AI panel speaks of Mind (UNI-3062)", () => {
  it.each([...LANGS])('%s: no text says UniWork AI', (lang) => {
    const old = Object.entries(PANEL).flatMap(([name, dictionaries]) =>
      Object.entries(dictionaries[lang] as object)
        .filter(([, value]) => typeof value === 'string' && SERVICE_NAME.test(value))
        .map(([key]) => `${name}.${key}`),
    )
    expect(old).toEqual([])
  })

  it.each(['en', 'vi'] as const)('%s: the plan notice names Mind', (lang) => {
    expect(aiNoticeText('not_entitled', lang)).toContain('Mind')
    expect(aiNoticeText('not_entitled', lang)).not.toMatch(SERVICE_NAME)
  })
})

/**
 * The editors' own sentences in which the assistant does something or is asked something: the
 * panel's opening titles, its hints and replies, the selection button and the ribbon's tooltips.
 * Names of features ("AI Summarize", "AI model", "AI credits") are not in this list.
 */
const ACTOR_KEYS: [string, Dictionaries, string[]][] = [
  [
    'docsAi',
    docsAiStrings,
    [
      'aiEmptyDraftTitle',
      'aiEmptyDraftBody2',
      'aiEmptyTitle',
      'aiAskBtn',
      'aiAskTitle',
      'aiViewOnlyNotice',
      'aiNoReply',
      'aiTrackForced',
    ],
  ],
  [
    'docsRibbon',
    docsRibbonStrings,
    ['ribbonEditorTip', 'ribbonTranslateTip', 'ribbonAiRevisionsTip', 'ribbonAiCommentsTip'],
  ],
  [
    'sheetsAi',
    sheetsAiStrings,
    [
      'aiEmptyBuildTitle',
      'aiEmptyBuildBody',
      'aiEmptyTitle',
      'aiComposerPlaceholder',
      'aiScopeRangeTip',
      'aiViewOnlyNotice',
      'aiAskBtn',
    ],
  ],
  [
    'sheetsApp',
    sheetsAppStrings,
    ['appAiThinking', 'appAiDone', 'appAiNoSummary', 'appAiNoAction'],
  ],
  [
    'slidesAi',
    slidesAiStrings,
    [
      'aiEmptyGenTitle',
      'aiEmptyGenBody2',
      'aiTplGalleryHint',
      'aiEmptyTitle',
      'aiAskBtn',
      'aiNoResponse',
      'aiViewOnlyNotice',
    ],
  ],
  ['slidesRibbon', slidesRibbonStrings, ['ribbonSpellCheckTip', 'ribbonTranslateTip']],
  [
    'htmlAi',
    htmlAiStrings,
    [
      'aiComposerPlaceholder',
      'aiEmptyTitle',
      'aiEmptyBody',
      'aiEmptyDocTitle',
      'aiAskBtn',
      'aiAskTitle',
      'aiIntentDesignDesc',
      'aiEmptyWriteTitle',
      'aiEmptyWriteBody',
      'aiViewOnlyNotice',
    ],
  ],
  ['htmlApp', htmlAppStrings, ['nodeDynamic', 'aiNotEnabled']],
  [
    'markdown',
    markdownStrings,
    ['aiComposerPlaceholder', 'aiAskBtn', 'aiAskTitle', 'aiViewOnlyNotice'],
  ],
  ['pdf', pdfStrings, ['aiAskBtn', 'aiAskTitle', 'aiViewOnlyNotice']],
  ['panel', aiUniworkStrings, ['aiUniworkViewOnly', 'aiErrDowngraded', 'aiErrViewOnlyEdit']],
  ['sync', syncStrings, ['uwRemoteStopAiConfirm']],
  ['web', webStrings, ['uwRemoteStopAiConfirm']],
]

/** the word each language uses for "AI" */
const AI_WORD = /(?<![A-Za-z])(?:AI|IA|KI)(?![A-Za-z])|ИИ|الذكاء الاصطناعي|בינה מלאכותית/

describe('the editors say Mind where the assistant acts (UNI-3062)', () => {
  it.each([...LANGS])('%s: no such sentence calls the assistant AI', (lang) => {
    const wrong = ACTOR_KEYS.flatMap(([name, dictionaries, keys]) =>
      keys
        .filter((key) => AI_WORD.test(table(dictionaries, lang)[key] ?? ''))
        .map((key) => `${name}.${key}`),
    )
    expect(wrong).toEqual([])
  })

  it.each(['en', 'vi'])('%s: and each of them names Mind', (lang) => {
    const wrong = ACTOR_KEYS.flatMap(([name, dictionaries, keys]) =>
      keys
        .filter((key) => !/\bMind\b/.test(table(dictionaries, lang)[key] ?? ''))
        .map((key) => `${name}.${key}`),
    )
    expect(wrong).toEqual([])
  })

  it.each([...LANGS])('%s: the notice keeps AI for the credits only', (lang) => {
    const notice = table(aiUniworkStrings, lang).aiUniworkDisclosure!
    expect(notice.match(new RegExp(AI_WORD, 'g')) ?? []).toHaveLength(1)
  })
})

/** what keeps the word: credits and token quotas, and the sentences that name a provider */
const KEEPS_AI =
  /credit|crédit|kredi|kredy|Guthaben|tegoed|token|jeton|quota|cuota|cota|provider|provedor|proveedor|fournisseur|Anbieter|额度|額度|クレジット|크레딧|토큰|トークン|令牌|權杖|أرصدة|رصيد|رموز|קרדיט|אסימון|кредит|токен|เครดิต|โทเค็น|क्रेडिट|टोकन|tín dụng/i

const EDITORS: Record<string, Dictionaries> = {
  docs: docsStrings,
  sheets: sheetsStrings,
  slides: slidesStrings,
  markdown: markdownStrings,
  html: htmlStrings,
  pdf: pdfStrings,
  panel: aiUniworkStrings,
}

const source = (file: string) => readFileSync(join(__dirname, '../../..', file), 'utf8')

describe("the editors' ribbon says Mind (UNI-3062)", () => {
  it.each([...LANGS])('%s: no editor text calls the assistant AI', (lang) => {
    const wrong = Object.entries(EDITORS).flatMap(([name, dictionaries]) =>
      Object.entries(table(dictionaries, lang))
        .filter(([, value]) => typeof value === 'string' && AI_WORD.test(value))
        .filter(([, value]) => !KEEPS_AI.test(value))
        .map(([key, value]) => `${name}.${key}: ${value}`),
    )
    expect(wrong).toEqual([])
  })

  it.each([
    'apps/docs/src/renderer/components/Ribbon.tsx',
    'apps/html/src/renderer/components/Ribbon.tsx',
    'apps/markdown/src/renderer/components/Ribbon.tsx',
    'apps/pdf/src/renderer/App.tsx',
    'apps/sheets/src/renderer/ExcelShell.tsx',
    'apps/slides/src/renderer/App.tsx',
    'apps/slides/src/renderer/components/RibbonHomeTab.tsx',
  ])('%s: no button, group or screen-reader name is written AI', (file) => {
    expect(source(file)).not.toMatch(/>\s*AI\s*<|label="AI"|aria-label=\{`AI\b/)
  })

  it("the Word menu's entries say Mind in every language", () => {
    const entries = source('apps/docs/src/main/docs-main.ts').match(/menuAi\w+: ['"].*['"],/g)!
    expect(entries.length).toBeGreaterThanOrEqual(2 * LANGS.length)
    expect(
      entries.filter(
        (line) => !/\bMind\b/.test(line) || AI_WORD.test(line.slice(line.indexOf(':'))),
      ),
    ).toEqual([])
  })
})
