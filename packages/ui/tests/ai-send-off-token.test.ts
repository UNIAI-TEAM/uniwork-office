// A disabled Send must look off in every theme. Send is a glyph on Mind's blue now (no art to
// dim), so the shared box fades it; the filter token and the image rules that dimmed the old art
// are gone.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const src = (name: string) => readFileSync(resolve(__dirname, '../src', name), 'utf8')

describe('disabled Send button', () => {
  it('is faded by the shared box, on the same token colours in every theme', () => {
    const css = src('mind-box/mind-box.css')
    const off = css.slice(css.indexOf(".mind-box .mind-send:is(:disabled, [aria-disabled='true'])"))
    expect(off.slice(0, off.indexOf('}'))).toMatch(/opacity:\s*0\.5/)
  })

  it('keeps no token for dimming art', () => {
    expect(src('tokens.css')).not.toContain('--ai-send-off-filter')
  })

  it('keeps no sheet that dims an image in Send', () => {
    for (const sheet of ['ai-model-picker.css', 'ai-uniwork-composer/ai-uniwork-composer.css']) {
      expect(src(sheet), sheet).not.toMatch(/\.ai-send-btn[^{]*\bimg\b/)
    }
  })
})
