// UNI-3062: a sid read before an edit never comes to name another element.
import { describe, expect, it } from 'vitest'

import { compileOps, type HtmlOp } from '../src/renderer/document/ops'
import { buildParseMap } from '../src/renderer/document/parse-map'
import { applyPatches } from '../src/renderer/document/patch'

const PAGE = '<body>\n<p>one</p>\n<p>two</p>\n<p>three</p>\n</body>\n'

/** the calls of a turn, one after another, naming elements by the sids of the page as it was read */
function run(...calls: Array<(sids: number[]) => HtmlOp>): string {
  return runOn(PAGE, ...calls)
}

function runOn(page: string, ...calls: Array<(sids: number[]) => HtmlOp>): string {
  let text = page
  let map = buildParseMap(text, 1)
  const sids = map.elements.filter((e) => e.tag === 'p').map((e) => e.sid)
  calls.forEach((call, at) => {
    const compiled = compileOps(text, map, [call(sids)])
    expect(compiled.errors).toEqual([])
    const before = text
    text = applyPatches(text, compiled.patches)
    map = buildParseMap(text, at + 2, map, { before, patches: compiled.patches })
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
    const next = buildParseMap(applyPatches(PAGE, compiled.patches), 2, map, {
      before: PAGE,
      patches: compiled.patches,
    })
    expect(next.bySid.has(first)).toBe(false)
  })

  const BOXED = '<body>\n<div><p>one</p><p>two</p><p>three</p></div>\n</body>\n'
  const box = (text: string): number =>
    buildParseMap(text, 1).elements.find((e) => e.tag === 'div')!.sid

  it('keeps each sid with its words when what holds them is written again', () => {
    const text = runOn(
      BOXED,
      () => ({ op: 'set_inner_html', sid: box(BOXED), html: '<p>two</p><p>three</p>' }),
      remove(1),
    )
    expect(text).toContain('<div><p>three</p></div>')
  })

  it('names no element by a sid whose words were written anew', () => {
    const map = buildParseMap(BOXED, 1)
    const ps = map.elements.filter((e) => e.tag === 'p').map((e) => e.sid)
    const compiled = compileOps(BOXED, map, [
      { op: 'set_inner_html', sid: box(BOXED), html: '<p>2</p><p>3</p>' },
    ])
    const text = applyPatches(BOXED, compiled.patches)
    const next = buildParseMap(text, 2, map, { before: BOXED, patches: compiled.patches })
    expect(ps.filter((sid) => next.bySid.has(sid))).toEqual([])
  })

  it('follows an element that is moved', () => {
    const text = run(
      (sids) => ({ op: 'move', sid: sids[0]!, position: 'after', ref_sid: sids[2]! }),
      remove(0),
    )
    expect(text).toBe('<body>\n<p>two</p>\n<p>three</p>\n</body>\n')
  })
})
