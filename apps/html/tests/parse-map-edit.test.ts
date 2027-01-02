// UNI-3062: a sid read before an edit never comes to name another element.
import { describe, expect, it } from 'vitest'

import { compileOps, type HtmlOp } from '../src/renderer/document/ops'
import { buildParseMap } from '../src/renderer/document/parse-map'
import { applyPatches } from '../src/renderer/document/patch'

const PAGE = '<body>\n<p>one</p>\n<p>two</p>\n<p>three</p>\n</body>\n'

/** the calls of a turn, one after another, naming elements by the sids of the page as it was read */
function run(...calls: Array<(sids: number[]) => HtmlOp>): string {
  let text = PAGE
  let map = buildParseMap(text, 1)
  const sids = map.elements.filter((e) => e.tag === 'p').map((e) => e.sid)
  calls.forEach((call, at) => {
    const compiled = compileOps(text, map, [call(sids)])
    expect(compiled.errors).toEqual([])
    text = applyPatches(text, compiled.patches)
    map = buildParseMap(text, at + 2, map, compiled.patches)
  })
  return text
}

const remove =
  (nth: number) =>
  (sids: number[]): HtmlOp => ({ op: 'remove', sid: sids[nth]! })

describe('sids across an edit', () => {
  it('removes the two paragraphs meant, whichever goes first', () => {
    expect(run(remove(0), remove(1))).toBe('<body>\n<p>three</p>\n</body>\n')
    expect(run(remove(1), remove(0))).toBe('<body>\n<p>three</p>\n</body>\n')
  })

  it('stays with an element that has new words written before it', () => {
    const text = run(
      (sids) => ({ op: 'insert_html', sid: sids[0]!, position: 'before', html: '<p>new</p>\n' }),
      remove(1),
    )
    expect(text).toBe('<body>\n<p>new</p>\n<p>one</p>\n<p>three</p>\n</body>\n')
  })

  it('still names an element that was written anew in its place', () => {
    const text = run(
      (sids) => ({ op: 'replace_element', sid: sids[1]!, html: '<p>2</p>' }),
      (sids) => ({ op: 'set_text', sid: sids[1]!, text: 'II' }),
    )
    expect(text).toContain('<p>II</p>\n<p>three</p>')
  })

  it('gives no removed element’s sid to another', () => {
    const map = buildParseMap(PAGE, 1)
    const first = map.elements.find((e) => e.tag === 'p')!.sid
    const compiled = compileOps(PAGE, map, [{ op: 'remove', sid: first }])
    const next = buildParseMap(applyPatches(PAGE, compiled.patches), 2, map, compiled.patches)
    expect(next.bySid.has(first)).toBe(false)
  })
})
