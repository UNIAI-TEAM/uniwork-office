/** Settings name the selection button as the editors draw it, in every language. */
import { describe, expect, it } from 'vitest'
import { strings } from '../src/renderer/src/strings'

const docs = import.meta.glob<Record<string, Record<string, string>>>(
  '../../docs/src/renderer/i18n/ai/*.ts',
  { eager: true },
)
const labels = Object.entries(docs).map(([path, module]) => {
  const language = /([\w-]+)\.ts$/.exec(path)![1]!
  return [language, Object.values(module)[0]!.aiAskBtn!] as const
})

describe('the Settings switch for the button on a selection', () => {
  it.each(labels)('names the button as %s draws it', (language, label) => {
    const words = strings[language as keyof typeof strings]
    expect(words.setAiShowAskTrigger).toContain(label)
    expect(words.setAiShowAskTriggerDesc).toContain(label)
  })
})
