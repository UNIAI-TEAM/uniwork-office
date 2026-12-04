// @vitest-environment node
/**
 * UNI-2060: no string a control uses as its accessible name (an `aria-label={t('key')}`, or the
 * `{t('key')}` text of a button) names a keyboard chord, in any locale. The chord belongs in
 * `aria-keyshortcuts` and the visible tooltip. Found by reading the renderer sources, so a new
 * `aria-label` is covered without editing this test.
 */
import { accessibleNameKeys } from '../../../tools/test/accessible-name-keys'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { createI18n, LANGS } from '@genoffice/i18n'
import { findDisplayChord, keyHintAfterName } from '@genoffice/shortcuts'
import { strings } from '../src/renderer/i18n/strings'
import { htmlPlainLabel } from '../src/renderer/shortcuts'

const RENDERER = fileURLToPath(new URL('../src/renderer', import.meta.url))
const sharedCard = fileURLToPath(
  new URL('../../../packages/ui/src/ClarifyCard.tsx', import.meta.url),
)
const translate = createI18n(strings)
type Key = keyof typeof strings.zh

/** the detector knows modifier chords, glyphs and bare key names, in the locales' own spelling */
const namesChord = (name: string): boolean => findDisplayChord(name) !== null

describe('accessible-name strings carry no chord, in any locale', () => {
  it('every aria-label / button-text key is plain as it is', () => {
    const { direct } = accessibleNameKeys(RENDERER, [sharedCard])
    expect(direct.size).toBeGreaterThan(5)
    const offenders: string[] = []
    for (const [key, files] of direct) {
      if (!(key in strings.zh)) continue
      for (const lang of LANGS) {
        const name = translate(lang, key as Key)
        if (namesChord(name)) offenders.push(`${lang} ${key} (${files.join(', ')}): ${name}`)
      }
    }
    expect(offenders.join('\n')).toBe('')
  })

  it('the Exit presentation button keeps its whole visible label in every locale', () => {
    for (const lang of LANGS) {
      const label = translate(lang, 'presentExit')
      const name = translate(lang, 'presentExitName')
      const hint = keyHintAfterName(label, name)
      expect(hint.trim(), lang).not.toBe('')
      // the name plus the aria-hidden hint is the visible label, character for character
      expect(name + hint, lang).toBe(label)
    }
  })

  it('keys wrapped in the plain-label helper are plain once it has run', () => {
    const { plain } = accessibleNameKeys(RENDERER, [sharedCard])
    expect(plain.size).toBeGreaterThan(0)
    const offenders: string[] = []
    for (const [key, files] of plain) {
      if (!(key in strings.zh)) continue
      for (const lang of LANGS) {
        const name = htmlPlainLabel(translate(lang, key as Key))
        if (namesChord(name)) offenders.push(`${lang} ${key} (${files.join(', ')}): ${name}`)
      }
    }
    expect(offenders.join('\n')).toBe('')
  })
})
