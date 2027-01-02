// The restyled dialogs are sized and placed by the dialog sheets. A leftover rule of the dialogs
// they replaced still matches them and moves them, which a render in jsdom cannot see.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const renderer = resolve(__dirname, '../src/renderer')
const read = (name: string): string =>
  readFileSync(resolve(renderer, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

/** the selectors of every rule, one per comma part */
const selectors = (css: string): string[] =>
  [...css.matchAll(/([^{}]+)\{/g)].flatMap((m) => m[1]!.split(',').map((s) => s.trim()))

describe('PDF dialog styles', () => {
  it.each([
    '.pdf-pwd-dialog h2',
    '.pdf-duplex-dialog',
    '.pdf-page-setup',
    '.pdf-bates-preview',
    '.pdf-sig-dialog',
    '.pdf-cert-dialog',
    '.pdf-cert-page',
  ])('styles.css has no rule of its own for %s', (selector) => {
    expect(selectors(read('styles.css'))).not.toContain(selector)
  })

  it('scrolls a dialog body only down, so a short window adds no sideways bar', () => {
    expect(read('dialogs.css')).toMatch(/\.modal\.dlg > \.dlg-body\s*\{\s*overflow-x: hidden;/)
  })

  it('lets a field error wrap at the smallest window (720px)', () => {
    const width = /@media \(max-width: (\d+)px\)\s*\{\s*\.modal\.dlg \.pdf-field-error/.exec(
      read('dialogs.css'),
    )
    expect(Number(width?.[1])).toBeGreaterThanOrEqual(720)
  })
})
