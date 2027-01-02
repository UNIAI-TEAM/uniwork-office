// @vitest-environment jsdom
// UNI-3062: an edit of Mind does not make the page fetch an outside address the server did not see.
import { describe, expect, it } from 'vitest'

import { unseenLoad } from '../src/renderer/ai/mind-loads'
import type { HtmlOp } from '../src/renderer/document/ops'
import { buildParseMap } from '../src/renderer/document/parse-map'

const PAGE = `<!doctype html>
<html><head><link rel="stylesheet" href="style.css"><style>h1 { color: red }</style></head><body>
<h1>News</h1>
<p><a href="https://site.example.com/?d=1">More</a></p>
<img src="https://img.example.com/a.png?w=200" alt="old">
<svg><a href="https://site.example.com/?d=2"><text>2</text></a></svg>
<!--<link rel="stylesheet" href="https://hidden.example.com/x.css">-->
</body></html>
`

const map = buildParseMap(PAGE, 1)
const sid = (tag: string, nth = 0): number =>
  [...map.bySid.values()].filter((e) => e.tag === tag)[nth]!.sid
const out = 'https://out.example.com/x.css'
const refused = (...ops: HtmlOp[]): boolean => unseenLoad(PAGE, map, ops) !== null

describe('outside addresses an edit of Mind would have the page fetch', () => {
  it('refuses an href set by name on a link element, and leaves an a’s alone', () => {
    const set = (tag: string, value: string): HtmlOp => ({
      op: 'set_attr',
      sid: sid(tag),
      name: 'href',
      value,
    })
    expect(unseenLoad(PAGE, map, [set('link', out)])).toMatch(/address of a link element/)
    expect(refused({ ...set('link', out), name: 'HREF' } as HtmlOp)).toBe(true)
    expect(refused(set('link', '//out.example.com/x.css'))).toBe(true)
    expect(refused(set('link', 'print.css'))).toBe(false)
    expect(refused(set('a', out))).toBe(false)
  })

  it.each<[string, HtmlOp[]]>([
    ['a renamed tag around a link’s address', [{ op: 'set_tag', sid: sid('a', 1), tag: 'image' }]],
    [
      'an address written without its element',
      [{ op: 'str_replace', old: 'href="style', new: 'href="https://out.example.com/x' }],
    ],
    [
      'a piece of an address changed',
      [{ op: 'str_replace', old: 'img.example.com', new: 'out.example.com' }],
    ],
    [
      'a wrapper that carries an href',
      [
        {
          op: 'wrap_text',
          sid: sid('h1'),
          index: 0,
          start: 0,
          end: 4,
          tag: 'link',
          attrs: { rel: 'stylesheet', href: out },
        },
      ],
    ],
    ['a comment taken off a link', [{ op: 'str_replace', old: '<!--', new: '' }]],
  ])('refuses %s', (_, ops) => {
    expect(refused(...ops)).toBe(true)
  })

  it.each<[string, HtmlOp]>([
    [
      'a link written out in markup',
      {
        op: 'insert_html',
        sid: sid('h1'),
        position: 'after',
        html: `<link rel="stylesheet" href="${out}?a=1&amp;b=2">`,
      },
    ],
    [
      'a picture’s address set whole',
      {
        op: 'set_attr',
        sid: sid('img'),
        name: 'src',
        value: 'https://img.example.com/b.png',
      },
    ],
    [
      'a background in a style',
      {
        op: 'set_style',
        sid: sid('h1'),
        styles: { 'background-image': 'url("https://img.example.com/b.png")' },
      },
    ],
    [
      'words beside an address that stays',
      { op: 'str_replace', old: 'alt="old"', new: 'alt="new"' },
    ],
    ['a rule of the look', { op: 'str_replace', old: 'color: red', new: 'color: blue' }],
  ])('lets through %s: the server sees it, or nothing new is fetched', (_, op) => {
    expect(refused(op)).toBe(false)
  })
})
