import { describe, expect, it } from 'vitest'
import { patchParagraphText } from '../src/index'

const patched = (content: string, ...edits: Array<[string, string]>) =>
  patchParagraphText(
    `<w:p>${content}</w:p>`,
    edits.map(([before, after]) => ({ before, after })),
  )?.content ?? null

describe('patchParagraphText', () => {
  it('keeps the start tag and leaves the paragraph properties to the caller', () => {
    const xml =
      '<w:p w:rsidR="00AB"><w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs></w:pPr><w:r><w:t>one</w:t></w:r></w:p>'
    expect(patchParagraphText(xml, [{ before: 'one', after: 'two' }])).toEqual({
      open: '<w:p w:rsidR="00AB">',
      content: '<w:r><w:t>two</w:t></w:r>',
    })
  })

  it('puts a replacement that spans elements where it starts', () => {
    expect(
      patched('<w:r><w:t>abXY</w:t></w:r><w:proofErr/><w:r><w:t>ZWcd</w:t></w:r>', [
        'abXYZWcd',
        'ab--cd',
      ]),
    ).toBe('<w:r><w:t>ab--</w:t></w:r><w:proofErr/><w:r><w:t>cd</w:t></w:r>')
  })

  it('edits several places of one run without moving text between its elements', () => {
    expect(
      patched('<w:r><w:t>a1b</w:t></w:r><w:r><w:t>c1d</w:t></w:r>', ['a1bc1d', 'a22bc22d']),
    ).toBe('<w:r><w:t>a22b</w:t></w:r><w:r><w:t>c22d</w:t></w:r>')
  })

  it('inserts at a run boundary into the run that grew', () => {
    const two = '<w:r><w:t>ab</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>cd</w:t></w:r>'
    expect(patched(two, ['ab', 'abX'], ['cd', 'cd'])).toBe(two.replace('ab', 'abX'))
    expect(patched(two, ['ab', 'ab'], ['cd', 'Xcd'])).toBe(two.replace('cd', 'Xcd'))
  })

  it.each([
    ['emoji', 'a😀', '😁b', 'a😁b', 'a', '😁b'],
    ['CJK Extension B', '一𠮷', '𠮟二', '一𠮟二', '一', '𠮟二'],
    ['a shared low surrogate', 'ab', '😀c', 'a🨀c', 'a🨀', 'c'],
    ['texts of equal length', 'a😀', '😁bc', 'a😁xyz', 'a😁xyz', ''],
  ])('never splits a surrogate pair: %s', (_, one, two, after, oneNow, twoNow) => {
    const runs = (x: string, y: string) => `<w:r><w:t>${x}</w:t></w:r><w:r><w:t>${y}</w:t></w:r>`
    expect(patched(runs(one, two), [one + two, after])).toBe(runs(oneNow, twoNow))
  })

  it('escapes the new text and preserves its edge spaces', () => {
    expect(patched('<w:r><w:t>a &amp; b</w:t></w:r>', ['a & b', 'a & <b> '])).toBe(
      '<w:r><w:t xml:space="preserve">a &amp; &lt;b&gt; </w:t></w:r>',
    )
  })

  it.each<[string, string, [string, string]]>([
    ['a removed tab', '<w:r><w:t>a</w:t><w:tab/><w:t>b</w:t></w:r>', ['a\tb', 'ab']],
    ['an added line break', '<w:r><w:t>ab</w:t></w:r>', ['ab', 'a\nb']],
    ['deleted text', '<w:del><w:r><w:delText>ab</w:delText></w:r></w:del>', ['ab', 'ax']],
    ['text the model reads differently', '<w:r><w:t>ab</w:t></w:r>', ['abc', 'abd']],
    [
      'a nested paragraph',
      '<w:r><w:pict><w:txbxContent><w:p/></w:txbxContent></w:pict><w:t>ab</w:t></w:r>',
      ['ab', 'ax'],
    ],
  ])('leaves %s to a rebuild', (_, content, edit) => {
    expect(patched(content, edit)).toBeNull()
  })

  it('never moves typed text into the next run', () => {
    const two = '<w:r><w:rPr><w:b/></w:rPr><w:t>a</w:t><w:tab/></w:r><w:r><w:t>cd</w:t></w:r>'
    expect(patched(two, ['a\t', 'a\tX'], ['cd', 'cd'])).toBeNull()
  })

  const control = (inner: string) =>
    `<w:sdt><w:sdtPr/><w:sdtContent>${inner}</w:sdtContent></w:sdt>`
  const run = (text: string) => `<w:r><w:t>${text}</w:t></w:r>`

  it.each<[string, string, [string, string]]>([
    ['typing right after a control', control(run('ab')) + run('cd'), ['abcd', 'abXcd']],
    ['typing right before a control', control(run('ab')), ['ab', 'Xab']],
    ['typing at the end of a control', run('ab') + control(run('cd')), ['abcd', 'abcdX']],
    ['a replacement across a control edge', control(run('ab')) + run('cd'), ['abcd', 'aXd']],
  ])('leaves %s to a rebuild', (_, content, edit) => {
    expect(patched(content, edit)).toBeNull()
  })

  it('patches text inside or well away from a control', () => {
    const content = control(run('abc')) + run('def')
    expect(patched(content, ['abcdef', 'aXbcdef'])).toBe(content.replace('abc', 'aXbc'))
    expect(patched(content, ['abcdef', 'abcdeXf'])).toBe(content.replace('def', 'deXf'))
  })

  const ab = (open: string, close: string) => run('A') + open + run('B') + close
  const marks = (name: string) => [`<w:${name}Start w:id="1"/>`, `<w:${name}End w:id="1"/>`]
  const fldChar = (type: string) => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`
  const boundaries: Array<[string, string]> = [
    ...[
      'bookmark',
      'commentRange',
      'perm',
      'moveFromRange',
      'moveToRange',
      'customXmlInsRange',
      'customXmlDelRange',
      'customXmlMoveFromRange',
      'customXmlMoveToRange',
    ].map((name): [string, string] => {
      const [open, close] = marks(name)
      return [name, ab(open!, close!)]
    }),
    ...['hyperlink', 'smartTag', 'customXml', 'dir', 'bdo', 'ins', 'moveTo'].map(
      (name): [string, string] => [name, ab(`<w:${name} w:id="1">`, `</w:${name}>`)],
    ),
    ['fldSimple', ab('<w:fldSimple w:instr=" AUTHOR ">', '</w:fldSimple>')],
    ['a complex field', ab(fldChar('separate'), fldChar('end'))],
  ]

  it.each(boundaries)('leaves a replacement across %s to a rebuild', (_, content) => {
    expect(patched(content, ['AB', 'XY'])).toBeNull()
  })

  it.each(boundaries)('keeps a replacement inside %s on its side', (_, content) => {
    expect(patched(content, ['AB', 'AY'])).toBe(content.replace('>B<', '>Y<'))
  })

  it('does not split a replacement into a deletion outside and an insertion at the edge', () => {
    const [open, close] = marks('bookmark')
    expect(patched(ab(open!, close!), ['AB', 'BX'])).toBeNull()
    const word = run('see ') + open + run('cat') + close
    expect(patched(word, ['see cat', 'see scab'])).toBeNull()
  })

  it('deletes across a marker without moving it', () => {
    const [open, close] = marks('bookmark')
    const content = run('ab') + open + run('cd') + close
    expect(patched(content, ['abcd', 'ad'])).toBe(run('a') + open + run('d') + close)
  })

  it('continues the text before a marker when only typing', () => {
    const [open, close] = marks('bookmark')
    const heading = open + run('Title') + close
    expect(patched(heading, ['Title', 'Titles'])).toBe(heading.replace('Title', 'Titles'))
    expect(patched(run('ab') + heading, ['abTitle', 'abXTitle'])).toBe(run('abX') + heading)
  })

  it.each([
    ['a hyperlink', `<w:hyperlink w:anchor="a">${run('cd')}</w:hyperlink>`],
    ['a simple field', `<w:fldSimple w:instr=" AUTHOR ">${run('cd')}</w:fldSimple>`],
    ['a field result', fldChar('separate') + run('cd') + fldChar('end')],
    ['custom XML', `<w:customXml w:element="a">${run('cd')}</w:customXml>`],
  ])('leaves typing at the edge of %s to a rebuild', (_, wrapped) => {
    expect(patched(run('ab') + wrapped, ['abcd', 'abcdX'])).toBeNull()
    expect(patched(wrapped + run('ab'), ['cdab', 'cdXab'])).toBeNull()
  })
})
