/**
 * A rule that names a token nobody defines does not fail: its border takes the text colour and its
 * line or hover disappears. Every --toolbar-* and --wd-* token the Slides stylesheet reads has a
 * value in all three theme blocks of the shared tokens, or is set by the stylesheet itself.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const css = readFileSync(join(here, '..', 'src', 'renderer', 'styles.css'), 'utf8')
const tokens = readFileSync(join(here, '../../../packages/ui/src/tokens.css'), 'utf8')
const blocks = tokens.split(/\n(?=\[data-theme='dark'\]|@media \(prefers-color-scheme: dark\))/)

const read = [...new Set([...css.matchAll(/var\((--(?:toolbar|wd)-[\w-]+)\)/g)].map((m) => m[1]!))]
const own = new Set([...css.matchAll(/(--(?:toolbar|wd)-[\w-]+)\s*:/g)].map((m) => m[1]!))

describe('the ribbon tokens Slides reads', () => {
  it('finds the three theme blocks and the tokens', () => {
    expect(blocks).toHaveLength(3)
    expect(read).toContain('--toolbar-field-border')
  })

  it.each(read.filter((name) => !own.has(name)))('%s has a value in every theme', (name) => {
    for (const block of blocks) expect(block).toMatch(new RegExp(`\\n\\s*${name}:\\s*\\S`))
  })
})
