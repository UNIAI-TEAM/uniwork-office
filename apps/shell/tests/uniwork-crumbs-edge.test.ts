import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/** UNI-3045: a page's breadcrumb starts its words on the edge of the tabs and list under it */
const css = readFileSync(
  resolve(__dirname, '../src/renderer/src/uniwork-folders/uniwork-folders.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '')
const rule = (selector: string): string =>
  css.match(
    new RegExp(`(?:^|})\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`),
  )?.[1] ?? ''

describe('the breadcrumb of a page header', () => {
  it('moves out by the padding of a crumb, so the hover area sticks out and the words do not', () => {
    expect(rule('.uwf-crumb-btn')).toContain('padding: 0 6px')
    expect(rule('.uwf-crumb-current')).toContain('padding: 0 6px')
    expect(rule('.dh-toolbar .uwf-crumbs ol')).toContain('margin-inline-start: -6px')
  })
})
