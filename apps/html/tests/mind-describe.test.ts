// UNI-3062: the lines of the card that asks before Mind writes. Plain words, what is quoted and in
// which section; what deletes says so, and hidden words stay hidden.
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
<table><tr><td>Name</td><td>Qty</td></tr><tr><td>Pens</td><td>4</td></tr></table>
</body></html>
`

type Key = Parameters<typeof mindText>[1]
const word = (key: Key, params?: Record<string, string>) => mindText('vi', key, params)
const under = (section: string, what: string) => word('inSection', { what, section })
const news = (what: string) => under('Monthly news', what)

const lines = (name: string, input: Record<string, unknown>, text = PAGE): string[] =>
  describeWrite({ id: 'c', name, input }, { text, map: buildParseMap(text, 1), lang: 'vi' }).map(
    (line) => line.where,
  )

const sidIn = (text: string, tag: string, nth = 0): number =>
  [...buildParseMap(text, 1).bySid.values()].filter((e) => e.tag === tag)[nth]!.sid
const sid = (tag: string, nth = 0) => sidIn(PAGE, tag, nth)
const ops = (...list: object[]) => lines('apply_ops', { ops: list })

describe('what HTML says it is about to do', () => {
  it('says every deletion of a batch beside what comes with it', () => {
    expect(
      ops(
        { op: 'set_style', sid: sid('h1'), styles: { color: 'blue' } },
        { op: 'remove', sid: sid('p') },
        { op: 'set_text', sid: sid('li', 1), text: '' },
      ),
    ).toEqual([
      word('willFormatText', { text: 'Monthly news' }),
      news(word('willDeleteText', { text: 'Work schedule' })),
      news(word('willDeleteText', { text: 'Two' })),
    ])
  })

  it('says what is added beside what, and what is replaced by what', () => {
    expect(
      ops({ op: 'insert_html', sid: sid('p'), position: 'after', html: '<p>More</p>' }),
    ).toEqual([news(word('willAddAfter', { text: 'Work schedule' }))])
    expect(
      ops({ op: 'insert_html', sid: sid('body'), position: 'append', html: '<p>More</p>' }),
    ).toEqual([word('willAddEnd')])
    expect(ops({ op: 'str_replace', old: 'schedule', new: 'schedule for May' })).toEqual([
      news(word('willAddAfter', { text: 'schedule' })),
    ])
    expect(ops({ op: 'str_replace', old: 'Work schedule', new: 'Plan' })).toEqual([
      news(word('willReplaceWith', { find: 'Work schedule', replace: 'Plan' })),
    ])
  })

  it.each([
    ['a list item', { op: 'set_inner_html', html: '<li>One</li>' }, 'ul', 'willDeleteText', 'Two'],
    [
      'a table row',
      { op: 'set_inner_html', html: '<tr><td>Name</td><td>Qty</td></tr>' },
      'table',
      'willDeleteRow',
      'Pens',
    ],
  ] as const)('says a replacement deletes where it leaves out %s', (_, op, tag, key, text) => {
    expect(ops({ ...op, sid: sid(tag) })).toContain(news(word(key, { text })))
  })

  it('says of an emptied passage or a removed table that it goes', () => {
    expect(ops({ op: 'str_replace', old: '<p>Work schedule</p>', new: '' })).toEqual([
      news(word('willDeleteText', { text: 'Work schedule' })),
    ])
    expect(ops({ op: 'remove', sid: sid('table') })).toEqual([
      news(word('willDeleteTable', { text: 'Name' })),
    ])
    expect(ops({ op: 'remove', sid: sid('img') })).toEqual([news(word('willPictureDelete'))])
  })

  it('uses no tag, style name, arrow or id, and shows no hidden word', () => {
    const said = ops(
      { op: 'str_replace', old: 'color: red', new: 'color: blue' },
      { op: 'set_attr', sid: sid('img'), name: 'src', value: null },
      { op: 'remove', sid: sid('p', 1) },
      { op: 'remove', sid: 9999 },
    )
    expect(said.join(' ')).not.toMatch(/555-0100|9999|sid|color|src|img|style|<|>|›|¶|→/)
    expect(said[0]).toBe(word('willFormat'))
    expect(said[1]).toBe(news(word('willPictureDelete')))
    expect(said[2]).toContain('{{client phone}}')
    expect(said[3]).toBe(word('willDelete'))
  })

  it('says a deletion where media or an address goes and the tags stay as many', () => {
    const figure = '<body><h1>News</h1><div><img src="a.png"><span>Caption</span></div></body>'
    const said = lines(
      'apply_ops',
      { ops: [{ op: 'set_inner_html', sid: sidIn(figure, 'div'), html: '<p>a</p><p>b</p>' }] },
      figure,
    )
    expect(said).toContain(under('News', word('willPictureDelete')))
    expect(said).toContain(under('News', word('willDeleteText', { text: 'Caption' })))
    expect(ops({ op: 'str_replace', old: '<img src="a.png">', new: '<img>' })).toEqual([
      news(word('willDelete')),
    ])
  })

  it('tells places that read the same apart, and counts only inside the element named', () => {
    const two =
      '<body><h1>News</h1><img src="a.png"><img src="b.png"><div><p>x</p><p>x</p></div><div><p>x</p></div></body>'
    const picture = under('News', word('willPictureDelete'))
    expect(
      lines(
        'apply_ops',
        { ops: [0, 1].map((nth) => ({ op: 'remove', sid: sidIn(two, 'img', nth) })) },
        two,
      ),
    ).toEqual([picture, word('nthPlace', { what: picture, number: '2' })])
    const all = { op: 'str_replace', old: '<p>x</p>', new: '', replace_all: true }
    const text = under('News', word('willDeleteText', { text: 'x' }))
    expect(lines('apply_ops', { ops: [all] }, two)).toHaveLength(3)
    expect(lines('apply_ops', { ops: [{ ...all, sid: sidIn(two, 'div', 1) }] }, two)).toEqual([
      text,
    ])
  })

  it.each([
    ['a drawing', '<body><svg viewBox="0 0 1 1"><path d="M0 0"/></svg></body>'],
    ['a film', '<body><video src="a.mp4"></video></body>'],
  ])('does not call a page that is only %s empty', (_, only) => {
    expect(lines('write_document', { plan: 'x' }, only)).toEqual([word('willRewrite')])
    expect(lines('plan_page', { mode: 'new' }, only)).toEqual([word('willRewrite')])
  })

  it('says of a whole page whether it is written over', () => {
    expect(lines('write_document', { plan: 'x', title: 'Report' })).toEqual([word('willRewrite')])
    expect(lines('plan_page', { mode: 'new' }, '')).toEqual([word('willAdd')])
    expect(lines('plan_page', { mode: 'restyle' })).toEqual([word('willFormat')])
  })

  it('always has a line, even for an edit that names nothing', () => {
    expect(lines('apply_ops', {})).toEqual([word('willEdit')])
    expect(lines('something_new', {})).toEqual([word('willEdit')])
  })

  const TWO =
    '<body><div><table><tr><td>Alpha</td></tr></table><table><tr><td>Beta</td></tr></table></div></body>'

  it('names the table that goes, and says it whatever marks come with the rest', () => {
    const marks = '<b><i><u><s></s></u></i></b><em></em><span></span><small></small>'
    const said = lines(
      'apply_ops',
      {
        ops: [
          {
            op: 'set_inner_html',
            sid: sidIn(TWO, 'div'),
            html: `<table><tr><td>Alpha</td></tr></table>${marks}`,
          },
        ],
      },
      TWO,
    )
    expect(said).toContain(word('willDeleteTable', { text: 'Beta' }))
    expect(said).not.toContain(word('willDeleteTable', { text: 'Alpha' }))
  })

  it('counts each picture that goes with what holds it', () => {
    const held = '<body><div><img src="a.png"><img src="b.png"></div></body>'
    const picture = word('willPictureDelete')
    const both = [picture, word('nthPlace', { what: picture, number: '2' })]
    const div = sidIn(held, 'div')
    expect(lines('apply_ops', { ops: [{ op: 'remove', sid: div }] }, held)).toEqual(both)
    expect(
      lines('apply_ops', { ops: [{ op: 'set_inner_html', sid: div, html: '' }] }, held),
    ).toEqual(both)
  })

  it('takes the table that stays as it reads for itself, not one that shares its words', () => {
    const one = '<table><tr><td>Alpha</td><td>10</td></tr></table>'
    const both =
      '<table><tr><td>Beta</td><td>20</td></tr><tr><td>Alpha</td><td>10</td></tr></table>'
    const page = `<body><div>${one}${both}</div></body>`
    const said = lines(
      'apply_ops',
      { ops: [{ op: 'set_inner_html', sid: sidIn(page, 'div'), html: both }] },
      page,
    )
    expect(said).toContain(word('willDeleteTable', { text: 'Alpha' }))
    expect(said).not.toContain(word('willDeleteTable', { text: 'Beta' }))
  })
})
