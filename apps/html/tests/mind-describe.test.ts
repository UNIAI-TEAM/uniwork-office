// UNI-3062: the lines of the card that asks before Mind writes. What deletes says so, a place is
// words a person can find, and hidden words stay hidden.
import { describe, expect, it } from 'vitest'

import { mindText } from '../../../packages/ui/src/strings-mind-document'
import { describeWrite } from '../src/renderer/ai/mind-describe'
import { buildParseMap } from '../src/renderer/document/parse-map'

const PAGE = `<!doctype html>
<html><head><style>h1 { color: red }</style></head><body>
<h1>Monthly news</h1>
<p>Work schedule</p>
<ul><li>One</li><li>Two</li></ul>
<img src="a.png">
<p>Call <span data-gx-redact="client phone">555-0100</span></p>
</body></html>
`

const map = buildParseMap(PAGE, 1)
const sid = (tag: string, nth = 0): number =>
  [...map.bySid.values()].filter((e) => e.tag === tag)[nth]!.sid

const say = (name: string, input: Record<string, unknown>, text = PAGE): string[] =>
  describeWrite(
    { id: 'c', name, input },
    { text, map: text === PAGE ? map : buildParseMap(text, 1), selectedSid: null, lang: 'vi' },
  ).map((line) => line.where)

const ops = (...list: object[]) => say('apply_ops', { ops: list })
const word = (key: Parameters<typeof mindText>[1]) => mindText('vi', key)

describe('what HTML says it is about to do', () => {
  it('says every deletion of a batch beside what comes with it', () => {
    expect(
      ops(
        { op: 'set_style', sid: sid('h1'), styles: { color: 'blue' } },
        { op: 'remove', sid: sid('p') },
        { op: 'set_text', sid: sid('li', 1), text: '' },
      ),
    ).toEqual([
      `${word('willFormat')}: “Monthly news”`,
      `${word('willDelete')}: “Work schedule”`,
      `${word('willDelete')}: “Two”`,
    ])
  })

  it.each([
    ['fewer elements', { op: 'set_inner_html', html: '<li>One</li>' }, 'ul'],
    ['no words left', { op: 'replace_element', html: '<ul></ul>' }, 'ul'],
    ['a list made plain text', { op: 'set_text', text: 'One, Two' }, 'ul'],
  ])('says a replacement deletes where it leaves %s', (_, op, tag) => {
    expect(ops({ ...op, sid: sid(tag) })).toContain(`${word('willDelete')}: “OneTwo”`)
  })

  it('finds the place of a replaced passage by its words', () => {
    expect(ops({ op: 'str_replace', old: 'Work schedule', new: 'Plan' })).toEqual([
      `${word('willReplace')}: “Work schedule”`,
    ])
    expect(ops({ op: 'str_replace', old: '<p>Work schedule</p>', new: '' })).toEqual([
      `${word('willDelete')}: “Work schedule”`,
    ])
    expect(ops({ op: 'str_replace', old: 'color: red', new: 'color: blue' })).toEqual([
      `${word('willReplace')}: <style>`,
    ])
  })

  it('names an element without words by its tag and the heading above it', () => {
    expect(ops({ op: 'remove', sid: sid('img') })).toEqual([
      `${word('willDelete')}: <img>, “Monthly news”`,
    ])
  })

  it('never shows an id, nor a hidden word', () => {
    const lines = ops({ op: 'remove', sid: sid('p', 1) }, { op: 'remove', sid: 9999 })
    expect(lines.join(' ')).not.toMatch(/555-0100|9999|sid/)
    expect(lines[0]).toContain('{{client phone}}')
    expect(lines[1]).toBe(word('willDelete'))
  })

  it('says of a whole page whether it is written over', () => {
    expect(say('write_document', { plan: 'x', title: 'Report' })).toEqual([
      `${word('willRewrite')}: “Report”`,
    ])
    expect(say('plan_page', { mode: 'redesign' })).toEqual([word('willRewrite')])
    expect(say('plan_page', { mode: 'new' }, '')).toEqual([word('willAdd')])
    expect(say('plan_page', { mode: 'restyle' })).toEqual([`${word('willEdit')}: <head>`])
  })

  it('always has a line, even for an edit that names nothing', () => {
    expect(say('apply_ops', {})).toEqual([word('willEdit')])
    expect(say('something_new', {})).toEqual([word('willEdit')])
  })
})
