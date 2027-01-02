import { readFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { parseFileToText, type ParseFileOptions } from '../src/parse'
import { hiddenPassages, withholdInDocx } from '../src/hidden-in-package'
import { sheetXmlByteLimit } from '../src/xlsx'
import { markAt, mayHideCells, PLACES_UNKNOWN, readMarkAreas } from '../src/xlsx-hidden'

const SECRET = 'SECRET-4711'
let dir = ''
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'hidden-text-'))
})
afterAll(() => rm(dir, { recursive: true, force: true }))

async function read(
  name: string,
  content: string | Record<string, string>,
  opts?: ParseFileOptions,
): Promise<string> {
  let data: string | Uint8Array
  if (typeof content === 'string') data = content
  else {
    const zip = new JSZip()
    for (const [path, text] of Object.entries(content)) zip.file(path, text)
    data = await zip.generateAsync({ type: 'uint8array' })
  }
  const path = join(dir, name)
  await writeFile(path, data)
  const parsed = await parseFileToText(path, opts)
  expect(parsed.ok).toBe(true)
  return parsed.text!
}

/** what the model reads; the person's own search still finds the words */
async function visible(name: string, content: string | Record<string, string>): Promise<string> {
  expect(await read(name, content, { includeHidden: true })).toContain(SECRET)
  const text = await read(name, content)
  expect(text).not.toContain(SECRET)
  return text
}

describe('xlsx', () => {
  const SOLID = '<patternFill patternType="solid"><fgColor rgb="ffe8e1f5"/></patternFill>'
  const OTHER = '<patternFill patternType="solid"><fgColor rgb="FFFFFF00"/></patternFill>'
  const styles = (fill: string, more = ''): string =>
    `<styleSheet><fills><fill><patternFill patternType="none"/></fill><fill>${fill}</fill><fill>${OTHER}</fill></fills>` +
    `<cellXfs><xf fillId="0"/><xf fillId="1"/><xf fillId="2"/></cellXfs>${more}</styleSheet>`
  const text = (ref: string, value: string, style = ''): string =>
    `<c r="${ref}" ${style} t="inlineStr"><is><t>${value}</t></is></c>`
  const row = (style = ''): string =>
    `<row r="3">${text('A3', SECRET, style)}${text('B3', 'open')}</row>`
  const book = (rows: string, more: Record<string, string> = {}, cols = '', names = '') => ({
    'xl/workbook.xml': `<workbook xmlns:r="r"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets>${names}</workbook>`,
    'xl/_rels/workbook.xml.rels':
      '<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': `<worksheet>${cols}<sheetData>${rows}</sheetData></worksheet>`,
    ...more,
  })
  const part = (label = 'client'): Record<string, string> => ({
    'xl/gxRedactions.json': JSON.stringify({
      version: 1,
      sheets: [
        {
          name: 'Data',
          marks: [
            { startRow: 2, endRow: 2, startColumn: 0, endColumn: 0, label, previousFill: null },
          ],
        },
      ],
    }),
  })
  const NAMES =
    '<definedNames><definedName name="_gxRedaction_1" hidden="1">"{""v"":1,""sheet"":0,""from"":[2,0],""to"":[2,0],""label"":""client""}"</definedName></definedNames>'

  it.each(['book.xlsx', 'book.xlsm', 'book.xls'])('reads the marks of %s', async (name) => {
    const file = book(row('s="1"'), { ...part(), ...TINTED })
    expect(await visible(name, file)).toBe('# Data\n{{client}} | open')
  })

  it('believes a mark without the colour while the record fits the sheets', async () => {
    const zip = new JSZip()
    for (const [path, xml] of Object.entries(book(row()))) zip.file(path, xml)
    const { files } = await JSZip.loadAsync(await zip.generateAsync({ type: 'uint8array' }))
    const parts = Object.fromEntries(
      ['xl/workbook.xml', 'xl/worksheets/sheet1.xml'].map((path) => {
        const { crc32 } = (files[path] as never as { _data: { crc32: number } })._data
        return [path, (crc32 >>> 0).toString(16).padStart(8, '0')]
      }),
    )
    const record = JSON.parse(part()['xl/gxRedactions.json']!)
    const noted = { 'xl/gxRedactions.json': JSON.stringify({ ...record, parts }) }
    expect(await visible('book.xlsx', book(row(), noted))).toBe('# Data\n{{client}} | open')
    const changed = row().replace('open', 'other')
    expect(await visible('book.xlsx', book(changed, noted))).toBe(PLACES_UNKNOWN)
  })

  const TINTED = { 'xl/styles.xml': styles(SOLID) }
  const area = (from: string, to: string) =>
    NAMES.replace('""from"":[2,0],""to"":[2,0]', `""from"":[${from}],""to"":[${to}]`)
  const SIGN = '<definedName name="_GXredactionPlacesUnknown" hidden="1">1</definedName>'

  it.each([
    ['the cell', row('s="1"'), '', NAMES],
    [
      'every cell of the area',
      row('s="1"') + `<row r="4"><c r="A4" s="1"/></row>`,
      '',
      area('2,0', '3,0'),
    ],
  ])(
    'trusts the names when the part is gone and %s has the colour',
    async (_, rows, cols, names) => {
      expect(await visible('book.xlsx', book(rows, TINTED, cols, names))).toMatch(
        /^# Data\n\{\{client\}\} \| /,
      )
    },
  )

  it.each([
    ['the cell has no colour', row(), {}, NAMES],
    ['our record is of other sheets and the cell has no colour', row(), part(), ''],
    [
      'only its row has the colour',
      row().replace('<row', '<row s="1" customFormat="1"'),
      TINTED,
      NAMES,
    ],
    ['a name points past the last sheet', row(), {}, NAMES.replace('""sheet"":0', '""sheet"":7')],
    ['the cell has another one', row('s="2"'), TINTED, NAMES],
    ['a name slid to an empty row', row(), TINTED, area('9,0', '9,0')],
    ['a part of the area has none', row('s="1"'), TINTED, area('2,0', '3,0')],
    ['its column is coloured and the cell is not', row('s="2"'), TINTED, NAMES],
    ['the file has the sign', row('s="1"'), TINTED, NAMES.replace('<definedName', `${SIGN}$&`)],
    [
      'the sign stands beside our record',
      row('s="1"'),
      part(),
      `<definedNames>${SIGN}</definedNames>`,
    ],
    [
      'a name points past the last sheet beside the sign',
      row(),
      {},
      NAMES.replace('""sheet"":0', '""sheet"":7').replace('<definedName', `${SIGN}$&`),
    ],
  ])('gives one line and no cell when %s', async (why, rows, more, names) => {
    const cols = why.startsWith('its column') ? '<cols><col min="1" max="1" style="1"/></cols>' : ''
    const file = book(rows, more, cols, names)
    expect(await visible('book.xlsx', file)).toBe(PLACES_UNKNOWN)
    const zip = new JSZip()
    for (const [path, xml] of Object.entries(file)) zip.file(path, xml)
    const bytes = await zip.generateAsync({ type: 'uint8array' })
    expect(markAt((await readMarkAreas(bytes))('Data'), 900_000, 9_000)).toBe('{{private}}')
    expect(await mayHideCells(bytes)).toBe(true)
  })

  const THEME = (accent: string): Record<string, string> => ({
    'xl/theme/theme1.xml':
      '<a:theme><a:themeElements><a:clrScheme>' +
      ['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5']
        .concat('accent6', 'hlink', 'folHlink')
        .map((slot) => `<a:${slot}><a:srgbClr val="${accent}"/></a:${slot}>`)
        .join('') +
      '</a:clrScheme></a:themeElements></a:theme>',
  })
  it.each([
    ['plain', styles(SOLID), {}],
    [
      'background only',
      styles('<patternFill patternType="solid"><bgColor rgb="FFE8E1F5"/></patternFill>'),
      {},
    ],
    [
      'theme',
      styles('<patternFill patternType="solid"><fgColor theme="4"/></patternFill>'),
      THEME('E8E1F5'),
    ],
    [
      'theme with a tint',
      styles('<patternFill patternType="solid"><fgColor theme="4" tint="0.5"/></patternFill>'),
      THEME('D1C3EB'),
    ],
    [
      'own palette',
      styles(
        '<patternFill patternType="solid"><fgColor indexed="1"/></patternFill>',
        '<colors><indexedColors><rgbColor rgb="00000000"/><rgbColor rgb="00E8E1F5"/></indexedColors></colors>',
      ),
      {},
    ],
    [
      'pattern',
      styles(
        '<patternFill patternType="gray125"><fgColor rgb="FFE8E1F5"/><bgColor rgb="FFE8E1F5"/></patternFill>',
      ),
      {},
    ],
  ])('takes the colour for a mark: %s', async (_name, xml, more) => {
    const text = await visible('book.xlsx', book(row('s="1"'), { 'xl/styles.xml': xml, ...more }))
    expect(text).toBe('# Data\n{{private}} | open')
  })

  it('takes the colour of a row or a column unless the cell has its own', async () => {
    const xml = { 'xl/styles.xml': styles(SOLID) }
    const inRow = `<row r="3" s="1" customFormat="1">${text('A3', SECRET)}${text('B3', 'open', 's="2"')}</row>`
    expect(await visible('book.xlsx', book(inRow, xml))).toBe('# Data\n{{private}} | open')
    const cols = '<cols><col min="1" max="1" style="1"/></cols>'
    expect(await visible('book.xlsx', book(row(), xml, cols))).toBe('# Data\n{{private}} | open')
  })

  it.each([
    ['part', { 'xl/gxRedactions.json': '{"version":1,"sheets":[{' }, ''],
    ['names', {}, NAMES.replace('""v"":1', '""v"":')],
    ['styles', { 'xl/styles.xml': '<styleSheet><fills><fill>' }, ''],
  ])('withholds every cell when the %s cannot be read', async (_name, more, names) => {
    expect(await visible('book.xlsx', book(row(), more, '', names))).toBe(
      '# Data\n{{private}} | {{private}}',
    )
  })

  it('reads our names only where they are names', async () => {
    const open: Record<string, string> = book(row().replace(SECRET, '_gxRedaction_1'))
    const names = [
      '<definedName name="x">"_gxRedaction_1"</definedName>',
      '<definedName name="x" comment="a > name=&apos;_gxRedaction_1&apos;">1</definedName>',
      "<definedName name='my_gxRedaction_1'>1</definedName>",
    ]
    open['xl/workbook.xml'] = open['xl/workbook.xml']!.replace(
      'name="Data"',
      'name="Audit_gxRedaction_2027"',
    ).replace('</workbook>', `<definedNames>${names.join('')}</definedNames></workbook>`)
    expect(await read('book.xlsx', open)).toBe('# Audit_gxRedaction_2027\n_gxRedaction_1 | open')
  })

  it.each([
    '<definedName name="_gxRedaction_1',
    '<definedName hidden="1 name="_gxRedaction_1">1</definedName>',
    "<x:definedName name = '_gxRedaction_1'>1</x:definedName>",
    '<definedName name="_gxRedaction_">1</definedName>',
  ])('takes every cell for hidden with a broken record: %s', async (name) => {
    const zip = new JSZip()
    for (const [path, xml] of Object.entries(book(row(), {}, '', name))) zip.file(path, xml)
    const marks = (await readMarkAreas(await zip.generateAsync({ type: 'uint8array' })))('Data')
    expect(markAt(marks, 2, 0)).toBe('{{private}}')
    expect(markAt(marks, 900_000, 9_000)).toBe('{{private}}')
  })

  it('withholds the formula of a cell without a stored value', async () => {
    const formula = `<row r="3"><c r="A3" s="1"><f>"${SECRET}"&amp;B3</f></c>${text('B3', 'open')}</row>`
    expect(await visible('book.xlsx', book(formula, { ...part(), ...TINTED }))).toBe(
      '# Data\n{{client}} | open',
    )
  })

  it('knows the marks and the columns of a sheet it cuts short', async () => {
    const rows = Array.from(
      { length: 4_000 },
      (_, i) =>
        `<row r="${i + 1}">${text(`A${i + 1}`, SECRET, i === 2 ? 's="1"' : '')}${text(`B${i + 1}`, 'open')}</row>`,
    ).join('')
    expect(rows.length).toBeGreaterThan(sheetXmlByteLimit(300))
    const cols = '<cols><col min="1" max="1" style="1"/></cols>'
    const cut = await read(
      'book.xlsx',
      book(rows, { ...part(), 'xl/styles.xml': styles(SOLID) }, cols),
      { maxChars: 300 },
    )
    expect(cut).toContain('{{client}} | open')
    expect(cut).toContain('{{private}} | open')
    expect(cut).not.toContain(SECRET)
  })
})

describe('docx', () => {
  it('withholds what is hidden in a file Word has saved, where only the border is left', async () => {
    const file = '../../docx-engine/tests/fixtures/word-saved-hidden-words.docx'
    const bytes = readFileSync(new URL(file, import.meta.url))
    const path = join(dir, 'by-word.docx')
    await writeFile(path, bytes)
    const text = (await parseFileToText(path)).text!
    expect(text).toMatch(/Call \{\{private\}\}/)
    expect(text.match(/\{\{private\}\}/g)!.length).toBeGreaterThanOrEqual(4)
    expect(text).not.toMatch(/SECR|4755/)
    expect((await parseFileToText(path, { includeHidden: true })).text).toContain('SECRET-CELL')

    const held = (await hiddenPassages('docx', bytes)).map((passage) => passage.held)
    for (const word of ['SECRET-CELL', 'SECRET-BOX', 'SECRET-HEAD', 'SECRET-NOTE', 'SECRET-REMARK'])
      expect(held).toContain(word)
    const zip = await JSZip.loadAsync(await withholdInDocx(bytes))
    for (const part of zip.file(/^word\/[^/]+\.xml$/))
      expect(await part.async('string'), part.name).not.toMatch(/SECR|4755/)
  })

  const MARK = '<w:rPr><w:b/><go:redact w:label="client"/></w:rPr>'
  const hidden = (content: string): string => `<w:r>${MARK}${content}</w:r>`
  const say = (text: string): string => `<w:r><w:t>${text}</w:t></w:r>`
  const doc = (body: string): Record<string, string> => ({
    'word/document.xml': `<w:document><w:body><w:p>${body}</w:p></w:body></w:document>`,
  })

  it('gives one marker for the runs of a span, with what they hold besides text', async () => {
    const span =
      hidden(`<w:t>${SECRET}</w:t><w:tab/>`) +
      hidden('<w:sym w:font="Wingdings" w:char="0041"/><w:br/>') +
      hidden('<w:t>more</w:t>')
    expect(await visible('a.docx', doc(say('To ') + span + say(' now')))).toBe('To {{client}} now')
  })

  it('keeps two spans apart, and calls one without a label private', async () => {
    const other = `<w:r><w:rPr><go:redact/></w:rPr><w:t>${SECRET}</w:t></w:r>`
    expect(await visible('a.docx', doc(hidden('<w:t>x</w:t>') + other + say('.')))).toBe(
      '{{client}}{{private}}.',
    )
  })

  it('does not take the border of a hidden run for its mark', async () => {
    const border = '<w:r><w:rPr><w:bdr w:val="single"/></w:rPr><w:t>open</w:t></w:r>'
    expect(await read('a.docx', doc(border))).toBe('open')
  })

  it('withholds a text box inside a hidden run', async () => {
    const box = `<w:pict><w:txbxContent><w:p>${say(SECRET)}</w:p></w:txbxContent></w:pict>`
    expect(await visible('a.docx', doc(say('open') + hidden(box)))).toContain('{{client}}')
  })

  it.each(['footnote', 'endnote'])('withholds in a %s', async (kind) => {
    const text = await visible('a.docx', {
      ...doc(say('Body')),
      [`word/${kind}s.xml`]: `<w:${kind}s><w:${kind} w:id="2"><w:p>${say('See ')}${hidden(`<w:t>${SECRET}</w:t>`)}</w:p></w:${kind}></w:${kind}s>`,
    })
    expect(text).toContain('See {{client}}')
  })
})

describe('pptx', () => {
  const MARK =
    '<a:extLst><a:ext uri="{9F1B2C3D-4E5F-4A6B-8C7D-9E0F1A2B3C4D}"><go:redact label="client"/></a:ext></a:extLst>'
  const run = (text: string, mark = ''): string =>
    `<a:r><a:rPr lang="en-US">${mark}</a:rPr><a:t>${text}</a:t></a:r>`
  const shape = (body: string, mark = ''): string =>
    `<p:sp><p:nvSpPr><p:nvPr><p:ph type="body"/></p:nvPr></p:nvSpPr><p:spPr>${mark}</p:spPr><p:txBody><a:p>${body}</a:p></p:txBody></p:sp>`
  const deck = (shapes: string, notes = ''): Record<string, string> => ({
    'ppt/slides/slide1.xml': `<p:sld><p:cSld><p:spTree>${shapes}</p:spTree></p:cSld></p:sld>`,
    'ppt/slides/_rels/slide1.xml.rels':
      '<Relationships><Relationship Id="n" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="/notes.xml"/></Relationships>',
    'notes.xml': `<p:notes><p:cSld><p:spTree>${notes}</p:spTree></p:cSld></p:notes>`,
  })

  it('gives one marker for the runs of a span', async () => {
    const body = run('To ') + run(SECRET, MARK) + run(' more', MARK) + run(' now')
    expect(await visible('a.pptx', deck(shape(body)))).toBe('## Slide 1\nTo {{client}} now')
  })

  it('keeps the marker of each paragraph and element, and joins runs over white space', async () => {
    const paragraphs = `${run('a', MARK)}\n  ${run('b', MARK)}</a:p><a:p>${run(SECRET, MARK)}`
    expect(await visible('a.pptx', deck(shape(paragraphs)))).toBe(
      '## Slide 1\n{{client}}\n{{client}}',
    )
    const shapes = shape(run(SECRET), MARK) + shape(run(SECRET), MARK)
    expect(await visible('a.pptx', deck(shapes))).toBe('## Slide 1\n{{client}}\n{{client}}')
  })

  it('withholds all of a hidden element', async () => {
    const shapes = shape(run(SECRET), MARK) + shape(run('open'))
    expect(await visible('a.pptx', deck(shapes))).toBe('## Slide 1\n{{client}}\nopen')
  })

  it('withholds in the notes', async () => {
    const notes = shape(run('Say ') + run(SECRET, MARK)) + shape(run(SECRET), MARK)
    expect(await visible('a.pptx', deck(shape(run('open')), notes))).toBe(
      '## Slide 1\nopen\n### Notes\nSay {{client}}\n{{client}}',
    )
  })

  it('reads the alternative that has the mark', async () => {
    const shapes = `<mc:AlternateContent><mc:Choice>${shape(run(SECRET, MARK))}</mc:Choice><mc:Fallback>${shape(run(SECRET))}</mc:Fallback></mc:AlternateContent>`
    expect(await visible('a.pptx', deck(shapes))).toBe('## Slide 1\n{{client}}')
  })
})

describe('markdown', () => {
  const open = '<span class="redact-span" data-redaction="" data-label="client">'

  it.each(['a.md', 'a.markdown'])('withholds a span in %s', async (name) => {
    expect(
      await visible(name, `# T\n\nTo ${open}**${SECRET}** x</span> now <span>y</span>\n`),
    ).toBe('# T\n\nTo {{client}} now <span>y</span>\n')
  })

  it.each([
    ['a span inside', `${open}<span>a</span> ${SECRET}</span> now`, '{{client}} now'],
    ['a closing tag in code', `${open}a \`</span>\` ${SECRET}</span> now`, '{{client}} now'],
    ['no label', `<SPAN title=">" data-redaction>${SECRET}</SPAN > now`, '{{private}} now'],
    ['no closing tag', `a ${open}b\n\n${SECRET}`, 'a {{client}}'],
    [
      'an open tag without an end',
      `a <span data-label="x data-redaction>${SECRET}`,
      'a {{private}}',
    ],
  ])('with %s', async (_name, source, text) => {
    expect(await visible('a.md', source)).toBe(text)
  })

  it.each([
    'a <span title="data-redaction">b</span>',
    '<span class=data-redaction>Visible</span>',
    "<span title='data-redaction' class = data-redaction id=x>b</span>",
    'Write data-redaction here <span>b</span>',
    '<span data-redaction-x="1" x-data-redaction>b</span>',
  ])('leaves a file without marks as it is: %s', async (source) => {
    expect(await read('a.md', source)).toBe(source)
  })

  it('reads a mark and a label without quotes', async () => {
    const source = `a <span class=x data-redaction data-label=client>${SECRET}</span> b`
    expect(await visible('a.md', source)).toBe('a {{client}} b')
  })
})

describe('html', () => {
  it.each([
    [
      'element',
      `<p data-gx-redact="client">${SECRET}<b>x</b></p><p>y</p>`,
      '<p data-gx-redact="client">{{client}}</p><p>y</p>',
    ],
    [
      'attribute',
      `<meta content="${SECRET}" data-gx-redact-content="key"><p>y</p>`,
      '<meta content="{{key}}" data-gx-redact-content="key"><p>y</p>',
    ],
    [
      'attribute without quotes',
      `<p title=${SECRET} data-gx-redact-title="client">a</p><p>y</p>`,
      '<p title={{client}} data-gx-redact-title="client">a</p><p>y</p>',
    ],
    [
      'script literal',
      `<script>const k = /*gx:redact:key*/"${SECRET}"; go()</script>`,
      '<script>const k = /*gx:redact:key*/"{{key}}"; go()</script>',
    ],
    [
      'list item without an end tag',
      `<ul><li data-gx-redact="a">${SECRET}<li>y</ul>`,
      '<ul><li data-gx-redact="a">{{a}}<li>y</ul>',
    ],
  ])('withholds: %s', async (_name, source, text) => {
    expect(await visible('a.html', source)).toBe(text)
    expect(await visible('a.htm', source)).toBe(text)
  })

  it.each([
    [
      'no end tag',
      `<i>a</i><div data-gx-redact="client">b<p>${SECRET}</p>`,
      '<i>a</i><div data-gx-redact="client">{{client}}',
    ],
    [
      'ended by another element',
      `<p data-gx-redact="a">b<div>${SECRET}</div></p>`,
      '<p data-gx-redact="a">{{a}}',
    ],
    ['no value', `<i>a</i><p data-gx-redact>${SECRET}</p>`, '<i>a</i>{{private}}'],
    ['upper case', `<i>a</i><p DATA-GX-REDACT="a">${SECRET}</p>`, '<i>a</i>{{private}}'],
    [
      'a start tag cut off',
      `<i>a</i><p title="${SECRET}" data-gx-redact-title="a`,
      '<i>a</i>{{private}}',
    ],
    [
      'the attribute in another case',
      `<i>a</i><p TITLE="${SECRET}" data-gx-redact-title="a">b</p>`,
      '<i>a</i>{{private}}',
    ],
    [
      'a value without quotes that goes on',
      `<i>a</i><p title=a=${SECRET} data-gx-redact-title="a">b</p>`,
      '<i>a</i>{{a}}',
    ],
    ['a script value cut off', `<script>a(/*gx:redact:key*/"${SECRET}`, '<script>{{private}}'],
    [
      'a template literal with parts',
      `<script>a(/*gx:redact:key*/\`\${\`b\`}${SECRET}\`)</script>`,
      '<script>',
    ],
    ['a mark where no cell may be', `<i>a</i><td data-gx-redact="a">${SECRET}</td>`, '{{private}}'],
    ['a mark in a comment', `<i>a</i><!-- <p data-gx-redact="a">${SECRET}</p> -->`, '<i>a</i>{{'],
    ['a style', `<style>a{b:/*gx:redact:key*/"${SECRET}"}</style>`, '<style>{{private}}'],
    ['a tag cut off in a value', `<i>a</i><p title="data-gx-redact ${SECRET}`, '<i>a</i>{{'],
  ])('withholds the rest of the file with %s', async (_name, source, text) => {
    expect(await visible('a.html', source)).toContain(text)
  })

  it.each([
    '<p>Use data-gx-redact</p><p>More</p>',
    '<p>1 < 2 data-gx-redact="a", gx:redact:key and /*gx:redact:key*/"x"</p><p>More</p>',
    '<p title="data-gx-redact" class=data-gx-redact-x>a</p><p>More</p>',
    '<!-- data-gx-redact --><p>&lt;p data-gx-redact="a"&gt;</p><p>More</p>',
    '<script>const a = "data-gx-redact", b = "gx:redact:key"; if (a<b) go()</script><p>More</p>',
    '<td title="data-gx-redact">a</td><p>More</p>',
  ])('leaves a page that only names the mark as it is: %s', async (source) => {
    expect(await read('a.html', source)).toBe(source)
  })

  it('reads a large page', async () => {
    const source = '<p>data-gx-redact</p>'.repeat(150_000)
    expect(await read('a.html', source, { maxChars: source.length })).toBe(source)
  }, 60_000)
})
