import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildBlankDocx } from '@genoffice/docx-engine'
import { mayHideCells } from '@genoffice/file-parse/xlsx-hidden'
import JSZip from 'jszip'
import { beforeAll, describe, expect, it } from 'vitest'
import { xlsxSidecarPath } from '../src/resources'
import { run, tempDir, type CapturedRun } from './helpers'
import { book, cells } from './xlsx-helpers'

const SECRET = 'SECRET-4711'

const codes = (result: CapturedRun): string[] =>
  (result.json().warnings ?? []).map(({ code }: { code: string }) => code)

async function rewrite(path: string, part: string, edit: (text: string) => string): Promise<void> {
  const zip = await JSZip.loadAsync(readFileSync(path))
  zip.file(part, edit((await zip.file(part)?.async('string')) ?? ''))
  writeFileSync(path, await zip.generateAsync({ type: 'nodebuffer' }))
}

/** Puts the checksums of the sheets into the record, as a save of the app does. */
async function note(path: string): Promise<void> {
  const zip = await JSZip.loadAsync(readFileSync(path))
  const sheets = Object.keys(zip.files).filter((part) => /^xl\/worksheets\/[^/]+\.xml$/.test(part))
  const parts = Object.fromEntries(
    ['xl/workbook.xml', ...sheets].map((part) => {
      const { crc32 } = (zip.files[part] as never as { _data: { crc32: number } })._data
      return [part, (crc32 >>> 0).toString(16).padStart(8, '0')]
    }),
  )
  await rewrite(path, 'xl/gxRedactions.json', (record) =>
    JSON.stringify({ ...JSON.parse(record), parts }),
  )
}

describe.skipIf(!xlsxSidecarPath())('a workbook with hidden cells', () => {
  let path = ''
  beforeAll(async () => {
    const dir = tempDir()
    path = await book(dir, [
      ['Name', 'Code'],
      ['open', SECRET],
      [SECRET, 'x {{city}}'],
    ])
    const ops = join(dir, 'ops.json')
    writeFileSync(
      ops,
      JSON.stringify([{ op: 'format_range', range: 'A3', format: { fillColor: '#E8E1F5' } }]),
    )
    expect(
      (await run(['sheet', 'apply', path, '--ops', ops, '--out', path, '--force'])).stderr,
    ).toBe('')
    const { name } = (await run(['info', path, '--json'])).json().detail.sheets[0]
    await rewrite(path, 'xl/gxRedactions.json', () =>
      JSON.stringify({
        version: 1,
        sheets: [
          {
            name,
            marks: [
              {
                startRow: 1,
                endRow: 1,
                startColumn: 1,
                endColumn: 1,
                label: 'client',
                previousFill: null,
              },
            ],
          },
        ],
      }),
    )
    await note(path)
  }, 60_000)

  it('withholds them in CSV, and says so', async () => {
    const out = join(tempDir(), 'book.csv')
    const result = await run(['convert', path, '--to', 'csv', '--out', out, '--json'])
    expect(readFileSync(out, 'utf-8')).toBe(
      '\ufeffName,Code\r\nopen,{{client}}\r\n{{private}},x {{city}}\r\n',
    )
    expect(result.json().detail.hidden).toBe(2)
    expect(JSON.stringify(result.json().warnings)).toContain('hidden_withheld')
  })

  it('withholds them in a read', async () => {
    const result = await run(['sheet', 'read', path, '--json'])
    expect(result.stdout).not.toContain(SECRET)
    expect(codes(result)).toEqual(['hidden_withheld'])
    const beside = await run(['sheet', 'read', path, '--range', 'A1:A2', '--json'])
    expect(codes(beside)).toEqual([])
    expect(result.json().detail.rows).toEqual([
      ['Name', 'Code'],
      ['open', '{{client}}'],
      ['{{private}}', 'x {{city}}'],
    ])
  })

  const whole = (file: string) => cells(file, 'xl/worksheets/sheet1.xml')
  const apply = async (flag: string, what: unknown, ...more: string[]) => {
    const dir = tempDir()
    const input = join(dir, 'ops.json')
    writeFileSync(input, JSON.stringify(what))
    const out = join(dir, 'out.xlsx')
    const result = await run(['sheet', 'apply', path, flag, input, '--out', out, ...more, '--json'])
    return { result, out }
  }

  it.each([
    [{ op: 'set_cell', address: 'B2', value: '{{client}}' }],
    [
      {
        op: 'set_range',
        start: 'A1',
        values: [
          ['a', 'b'],
          ['c', '{{client}}'],
        ],
      },
    ],
    [{ op: 'clear_range', range: 'A3:B3' }],
    [{ op: 'copy_range', source: 'B2', target: 'D9' }],
    [{ op: 'set_formula', address: 'D9', formula: '=B2' }],
    [{ op: 'format_range', range: 'A3', format: { fillColor: null } }],
    [{ op: 'insert_rows', row: 1, count: 1 }],
    [{ op: 'delete_rows', row: 1, count: 1 }],
    [{ op: 'delete_cols', column: 'A', count: 1 }],
    [{ op: 'rename_sheet', name: 'Other' }],
  ])('refuses %j, which would lose or show them', async (op) => {
    const { result, out } = await apply('--ops', [op])
    expect(result.code).toBe(1)
    expect(result.stdout).toMatch(/withheld from the model|hidden from the AI/)
    expect(existsSync(out)).toBe(false)
  })

  it('refuses a cell list over them, and writes what is beside them', async () => {
    const refused = await apply('--cells', [{ cell: 'B2', value: '{{client}}' }])
    expect(refused.result.json().message).toContain('{{client}}')
    expect(existsSync(refused.out)).toBe(false)
    const cell = [{ cell: 'B3', value: 'new' }]
    for (const [flag, what] of [
      ['--cells', cell],
      ['--ops', [{ op: 'set_cell', address: 'B3', value: 'new' }]],
    ] as const) {
      const { result, out } = await apply(flag, what)
      expect(result.code, result.stdout).toBe(0)
      const written = await whole(out)
      expect(written.get('B2')!.value).toBe(SECRET)
      expect(written.get('A3')!.value).toBe(SECRET)
      expect(written.get('B3')!.value).toBe('new')
    }
  })

  it('knows a cell hidden by its colour alone, and a file that hides none', async () => {
    const zip = await JSZip.loadAsync(readFileSync(path))
    zip.remove('xl/gxRedactions.json')
    const bytes = await zip.generateAsync({ type: 'nodebuffer' })
    expect(await mayHideCells(bytes)).toBe(true)
    const colour = join(tempDir(), 'colour.xlsx')
    writeFileSync(colour, bytes)
    const ops = join(tempDir(), 'ops.json')
    writeFileSync(ops, JSON.stringify([{ op: 'set_cell', address: 'A3', value: 'x' }]))
    const result = await run(['sheet', 'apply', colour, '--ops', ops, '--json'])
    expect(result.json().message).toContain('{{private}}')
    expect(readFileSync(colour).equals(bytes)).toBe(true)
    expect(await mayHideCells(readFileSync(await book(tempDir(), [['a']])))).toBe(false)
  })

  it('keeps the other edits of a best-effort batch', async () => {
    const ops = [
      { op: 'set_cell', address: 'B2', value: 'x' },
      { op: 'set_cell', address: 'A1', value: 'Who' },
    ]
    const { result, out } = await apply('--ops', ops, '--best-effort')
    expect(result.json().detail.failures[0].index).toBe(0)
    const written = await whole(out)
    expect([written.get('A1')!.value, written.get('B2')!.value]).toEqual(['Who', SECRET])
  })

  it('fills in a template that hides the cell, and leaves it hidden', async () => {
    const dir = tempDir()
    const template = join(dir, 'template.xlsx')
    writeFileSync(template, readFileSync(path))
    const zip = await JSZip.loadAsync(readFileSync(path))
    for (const part of Object.keys(zip.files).filter((name) => /\.xml$/.test(name)))
      if ((await zip.file(part)!.async('string')).includes(SECRET))
        await rewrite(template, part, (xml) => xml.replaceAll(SECRET, 'Dear {{name}}'))
    await note(template)
    const out = join(dir, 'filled.xlsx')
    const data = join(dir, 'data.json')
    writeFileSync(data, JSON.stringify({ name: 'Ada' }))
    const none = await run(['merge', template, '--data', '{}', '--out', `${out}.x.xlsx`, '--json'])
    expect(none.json().detail.unresolved_placeholders).toHaveLength(3)
    expect(none.stdout).toContain('{{city}}')
    expect(none.stdout).not.toContain('name')
    const merged = await run(['merge', template, '--data', data, '--out', out, '--json'])
    expect(merged.code, merged.stdout).toBe(0)
    const written = await whole(out)
    expect(written.get('B2')!.value).toBe('Dear Ada')
    expect(written.get('A3')!.value).toBe('Dear Ada')
    const read = await run(['sheet', 'read', out, '--json'])
    expect(read.json().detail.rows).toEqual([
      ['Name', 'Code'],
      ['open', '{{client}}'],
      ['{{private}}', 'x {{city}}'],
    ])
  })
})

describe('a check of a workbook with hidden cells', () => {
  const mark = (row: number, column: number) => ({
    startRow: row,
    endRow: row,
    startColumn: column,
    endColumn: column,
    label: 'client',
    previousFill: null,
  })
  const NUMBER = '987654321012'
  const row = (r: number, cells: string) => `<row r="${r}">${cells}</row>`
  const sheet =
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<cols><col min="1" max="9" width="4" customWidth="1"/></cols><sheetData>' +
    row(1, '<c r="A1" t="inlineStr"><is><t>TODO: open</t></is></c>') +
    row(2, `<c r="B2" t="inlineStr"><is><t>TODO: ${SECRET}</t></is></c>`) +
    row(3, `<c r="B3" t="e"><f>1/0&amp;"${SECRET}"</f><v>#DIV/0!</v></c>`) +
    row(4, `<c r="B4"><f>'${SECRET}'!A1</f><v>1</v></c>`) +
    row(5, `<c r="C5" s="1"><v>${NUMBER}</v></c>`) +
    row(6, `<c r='D6' s='2' t="inlineStr"><is><t>TBD ${SECRET}</t></is></c>`) +
    '</sheetData><conditionalFormatting sqref="A9 B2:B4"><cfRule type="expression">' +
    `<formula>'${SECRET}'!A1=1</formula></cfRule></conditionalFormatting></worksheet>`
  const styles =
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<fonts><font><sz val="11"/></font></fonts><fills><fill><patternFill patternType="none"/></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FFE8E1F5"/></patternFill></fill></fills>' +
    '<cellXfs><xf numFmtId="0" fillId="0"/><xf numFmtId="1" fillId="0"/><xf numFmtId="0" fillId="1"/></cellXfs></styleSheet>'
  async function workbook(marks: string | null, names = ''): Promise<string> {
    const path = await book(tempDir(), [['x']])
    await rewrite(path, 'xl/worksheets/sheet1.xml', () => sheet)
    await rewrite(path, 'xl/styles.xml', () => styles)
    if (marks) await rewrite(path, 'xl/gxRedactions.json', () => marks)
    await rewrite(path, 'xl/workbook.xml', (xml) =>
      xml
        .replace(/<definedNames>[^]*?<\/definedNames>/, '')
        .replace('</sheets>', `</sheets>${names}`),
    )
    if (marks) await note(path)
    return path
  }
  const nameOf = async (path: string) =>
    /<sheet\b[^>]*name="([^"]*)"/.exec(
      await (await JSZip.loadAsync(readFileSync(path))).file('xl/workbook.xml')!.async('string'),
    )![1]!

  it('quotes no value, formula or number of them', async () => {
    const name = await nameOf(await workbook(null))
    const marks = [mark(1, 1), mark(2, 1), mark(3, 1), mark(4, 2)]
    const path = await workbook(JSON.stringify({ version: 1, sheets: [{ name, marks }] }))
    const result = await run(['sheet', 'check', path, '--json'])
    expect(result.code, result.stdout).toBe(0)
    expect(result.stdout).not.toContain(SECRET)
    expect(result.stdout).not.toContain(NUMBER)
    expect(codes(result)).toEqual(['hidden_withheld'])
    const { issues } = result.json().detail as { issues: { code: string; context?: string }[] }
    expect(issues.find((issue) => issue.code === 'placeholder_left')!.context).toBe(
      'A1 "TODO: open"',
    )
    expect(issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining(['formula_error', 'missing_sheet_ref', 'number_overflow']),
    )
  })

  it('quotes no cell when it is not known which are hidden', async () => {
    const path = await workbook(
      null,
      '<definedNames><definedName name="_gxRedactionPlacesUnknown" hidden="1">1</definedName></definedNames>',
    )
    const result = await run(['sheet', 'check', path, '--json'])
    expect(result.code, result.stdout).toBe(0)
    expect(result.stdout).not.toContain(SECRET)
    expect(result.stdout).not.toContain(NUMBER)
    expect(result.stdout).not.toContain('TODO: open')
    expect(codes(result)).toEqual(['hidden_withheld'])
  })
})

describe('a document with hidden words', () => {
  const hidden = (text: string) =>
    `<w:r><w:rPr><w:b/><go:redact xmlns:go="https://genspark.ai/genoffice/redaction/2026" w:label="client"/></w:rPr><w:t>${text}</w:t></w:r>`
  const say = (text: string) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`
  async function document(): Promise<string> {
    const path = join(tempDir(), 'letter.docx')
    writeFileSync(path, await buildBlankDocx())
    await rewrite(path, 'word/document.xml', (xml) =>
      xml.replace(
        '<w:p/>',
        `<w:p><w:pPr><w:outlineLvl w:val="0"/></w:pPr>${say('To ')}${hidden(SECRET)}${hidden(' more')}${say(' now')}</w:p>` +
          `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="100"/></w:tblGrid><w:tr><w:tc><w:p>${hidden(SECRET)}</w:p></w:tc></w:tr></w:tbl><w:p/>`,
      ),
    )
    return path
  }

  it('withholds them in Markdown, and says so', async () => {
    const out = join(tempDir(), 'letter.md')
    const result = await run(['convert', await document(), '--to', 'md', '--out', out, '--json'])
    const text = readFileSync(out, 'utf-8')
    expect(text).not.toContain(SECRET)
    expect(text).toContain('To ')
    expect(text.match(/\{\{client\}\}/g)).toHaveLength(2)
    expect(JSON.stringify(result.json().warnings)).toContain('hidden_withheld')
  })

  it('withholds them in a read, at the same positions', async () => {
    const path = await document()
    for (const args of [['--full'], ['--html'], ['--notes', '--header-footer']]) {
      const result = await run(['docs', 'read', path, ...args, '--json'])
      expect(result.stdout).not.toContain(SECRET)
      expect(result.json().detail.items[0].text).toBe('To {{client}} now')
      expect(result.json().detail.items[1].type).toBe('table')
    }
    const info = await run(['info', path, '--json'])
    expect(info.code).toBe(0)
    expect(info.json().detail.headings).toEqual([{ level: 1, text: 'To {{client}} now' }])
    expect(info.stdout).not.toContain(SECRET)
    expect(codes(info)).toEqual(['hidden_withheld'])
    expect(codes(await run(['docs', 'read', path, '--json']))).toEqual(['hidden_withheld'])
    const plain = join(tempDir(), 'plain.docx')
    writeFileSync(plain, await buildBlankDocx())
    expect(codes(await run(['docs', 'read', plain, '--json']))).toEqual([])
    expect(codes(await run(['info', plain, '--json']))).toEqual([])
  })

  it('checks without quoting them', async () => {
    const path = await document()
    const field = (instr: string) =>
      `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText>${instr}</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>`
    const end = '<w:r><w:fldChar w:fldCharType="end"/></w:r>'
    const heading = (level: number, text: string) =>
      `<w:p><w:pPr><w:outlineLvl w:val="${level}"/></w:pPr>${text}</w:p>`
    await rewrite(path, 'word/document.xml', (xml) =>
      xml.replace('To </w:t>', 'TODO: </w:t>').replace(
        '</w:tbl><w:p/>',
        `</w:tbl><w:p><w:pPr><w:pStyle w:val="TOC1"/></w:pPr>${field('TOC \\o')}${hidden(SECRET)}<w:r><w:tab/><w:t>1</w:t></w:r></w:p>` +
          `<w:p><w:pPr><w:pStyle w:val="TOC1"/></w:pPr>${say('old')}<w:r><w:tab/><w:t>2</w:t></w:r>${end}</w:p>` +
          heading(0, `${say('A ')}${hidden(SECRET)}`) +
          heading(2, `${say('B ')}${hidden(SECRET)}`) +
          `<w:p>${hidden('lorem ipsum')}</w:p>` +
          // "preserve" also stands in the XML around the hidden name, as an attribute value
          [SECRET, 'preserve']
            .map((name) =>
              hidden(name).replace(
                /<w:t>.*<\/w:t>/,
                `<w:fldChar w:fldCharType="begin"/><w:instrText>REF ${name}</w:instrText><w:fldChar w:fldCharType="end"/>`,
              ),
            )
            .map((ref) => `<w:p><w:r><w:t xml:space="preserve">See </w:t></w:r>${ref}</w:p>`)
            .join(''),
      ),
    )
    const result = await run(['docs', 'check', path, '--json'])
    expect(result.code, result.stdout).toBe(0)
    expect(result.stdout).not.toContain(SECRET)
    expect(codes(result)).toEqual(['hidden_withheld'])
    const found = result.json().detail.issues as { code: string; context?: string }[]
    const quoted = (code: string) => found.find((issue) => issue.code === code)
    expect(quoted('placeholder_left')!.context).toBe('#0 "TODO: [withheld] now"')
    expect(quoted('heading_skip')!.context).toBe('B [withheld]')
    expect(JSON.stringify(quoted('toc_stale'))).toContain('A [withheld]')
    const refs = found.filter((issue) => issue.code === 'broken_ref')
    expect(refs).toHaveLength(2)
    for (const ref of refs)
      expect(ref).toMatchObject({ message: expect.stringContaining('bookmark "[withheld]"') })
  })

  const apply = async (path: string, ops: unknown[], ...more: string[]) => {
    const dir = tempDir()
    writeFileSync(join(dir, 'ops.json'), JSON.stringify(ops))
    const out = join(dir, 'out.docx')
    const args = ['docs', 'apply', path, '--ops', join(dir, 'ops.json'), '--out', out]
    return { result: await run([...args, ...more, '--json']), out }
  }
  const written = async (file: string, part = 'word/document.xml') =>
    (await JSZip.loadAsync(readFileSync(file))).file(part)!.async('string')
  const rewritten = (html: string, block = 0) => ({
    op: 'replace_blocks',
    startBlockIndex: block,
    endBlockIndex: block,
    html,
  })

  it.each([
    ['the paragraph written back', rewritten('<p>To {{client}} now, please</p>'), []],
    ['a table', rewritten('<table><tr><td>{{client}}</td></tr></table>', 1), []],
    ['a tracked change', rewritten('<p>To {{client}} then</p>'), ['--track']],
    ['a deletion', { op: 'deleteBlocks', target: { blockIndexes: [0] } }, []],
    ['a dry run', rewritten('<p>x</p>'), ['--dry-run']],
  ])('refuses %s, and says which', async (_name, op, more) => {
    const { result, out } = await apply(await document(), [op], ...more)
    expect(result.code, result.stdout).toBe(1)
    expect(result.json().message).toContain('{{client}}')
    expect(result.json().message).toMatch(/\(block [01], private placeholder/)
    expect(result.stdout).not.toContain(SECRET)
    expect(existsSync(out)).toBe(false)
  })

  it('writes beside the hidden words, and drops only the op that loses them', async () => {
    const path = await document()
    const beside = [
      { op: 'findReplace', find: 'To', replace: 'For' },
      { op: 'setFont', target: { blockIndexes: [0] }, bold: true },
      { op: 'insert_content', afterBlockIndex: 1, html: '<p>after</p>' },
    ]
    const kept = await apply(path, beside)
    expect(kept.result.code, kept.result.stdout).toBe(0)
    const xml = await written(kept.out)
    expect(xml).toContain('For ')
    expect(xml.split(SECRET)).toHaveLength(3)
    expect(xml).toContain('after')

    const ops = [beside[0], rewritten('<p>{{client}}</p>'), beside[2]]
    const partial = await apply(path, ops, '--best-effort')
    expect(partial.result.json().status).toBe('partial')
    expect(partial.result.json().detail.failures).toMatchObject([
      { index: 1, op: 'replace_blocks', reason: 'op_rejected' },
    ])
    const rest = await written(partial.out)
    expect(rest).toContain('For ')
    expect(rest).toContain('after')
    expect(rest.split(SECRET)).toHaveLength(3)
    const stopped = await apply(path, ops, '--stop-on-error')
    expect(stopped.result.json().detail.batch).toEqual({
      total: 3,
      applied: 1,
      failed: 1,
      skipped: 1,
    })
  })

  it('merges into the paragraphs, and leaves a table that holds them', async () => {
    const path = await document()
    await rewrite(path, 'word/document.xml', (xml) =>
      xml
        .replace('</w:tbl><w:p/>', `</w:tbl><w:p>${say('Dear {{name}}')}</w:p>`)
        .replace('<w:tc><w:p>', `<w:tc><w:p>${say('{{name}} ')}`),
    )
    const dir = tempDir()
    writeFileSync(join(dir, 'data.json'), JSON.stringify({ name: 'Ada', client: 'x' }))
    const out = join(dir, 'out.docx')
    const args = ['merge', path, '--data', join(dir, 'data.json'), '--out', out]
    const result = await run([...args, '--json'])
    expect(result.code, result.stdout).toBe(0)
    const xml = await written(out)
    expect(xml).toContain('Dear Ada')
    expect(xml.split(SECRET)).toHaveLength(3)
    expect(xml).toContain('{{name}}')
    expect(JSON.stringify(result.json())).toContain('split_placeholder')
  })

  it('names no placeholder that is hidden itself', async () => {
    const path = await document()
    await rewrite(path, 'word/document.xml', (xml) =>
      xml.replace('To </w:t>', 'To {{open}} </w:t>').replaceAll(SECRET, `{{${SECRET}}}`),
    )
    const args = [
      'merge',
      path,
      '--data',
      '{"x":1}',
      '--out',
      join(tempDir(), 'out.docx'),
      '--force',
    ]
    for (const more of [[], ['--strict']]) {
      const result = await run([...args, ...more, '--json'])
      expect(result.stdout).toContain('{{open}}')
      expect(result.stdout).toContain('[withheld]')
      expect(result.stdout).not.toContain(SECRET)
    }
  })

  it('answers for a comment without quoting them', async () => {
    const op = { op: 'add_comment', blockIndex: 0, comment: 'hi' }
    const { result } = await apply(await document(), [op])
    expect(result.code, result.stdout).toBe(0)
    expect(result.stdout).toContain('To {{client}} now')
    expect(result.stdout).not.toContain(SECRET)
  })

  it('copies no hidden heading into a table of contents', async () => {
    const { result, out } = await apply(await document(), [
      { op: 'insertToc', afterBlockIndex: -1 },
    ])
    expect(result.code, result.stdout).toBe(1)
    expect(result.json().message).toContain('{{client}}')
    expect(result.stdout).not.toContain(SECRET)
    expect(existsSync(out)).toBe(false)
  })

  it('refuses a header that would lose them', async () => {
    const path = await document()
    const first = await apply(path, [{ op: 'set_header_footer', kind: 'header', text: 'HEAD' }])
    expect(first.result.code, first.result.stdout).toBe(0)
    const zip = await JSZip.loadAsync(readFileSync(first.out))
    const part = Object.keys(zip.files).find((name) => /word\/header\d*\.xml/.test(name))!
    await rewrite(first.out, part, (xml) =>
      xml.replace(/<w:r>(?:(?!<\/w:r>)[^])*HEAD[^]*?<\/w:r>/, hidden(SECRET)),
    )
    expect(await written(first.out, part)).toContain(SECRET)
    const ops = [{ op: 'set_header_footer', kind: 'header', text: '{{client}} Ltd' }]
    const { result, out } = await apply(first.out, ops)
    expect(result.code, result.stdout).toBe(1)
    expect(result.json().message).toContain('(header, private placeholder {{client}})')
    expect(existsSync(out)).toBe(false)
  })

  it('says which targets keep the whole words', async () => {
    const help = await run(['help', 'convert'])
    expect(help.stdout).toContain('keep the whole words')
  })
})

describe('a deck with hidden words', () => {
  const mark =
    '<a:extLst><a:ext uri="{9F1B2C3D-4E5F-4A6B-8C7D-9E0F1A2B3C4D}" xmlns:go="https://genspark.ai/genoffice/redaction/2026"><go:redact label="client"/></a:ext></a:extLst>'
  const run1 = (text: string, more = '') =>
    `<a:r><a:rPr lang="en-US">${more}</a:rPr><a:t>${text}</a:t></a:r>`
  const textbox = (text: string) => ({
    op: 'addElement',
    target: { slide: 0 },
    kind: 'textbox',
    offset: { x: 914400, y: 914400, cx: 914400, cy: 914400 },
    paragraphs: [{ runs: [{ text }] }],
  })
  let path = ''
  beforeAll(async () => {
    const dir = tempDir()
    const ops = join(dir, 'ops.json')
    writeFileSync(ops, JSON.stringify([textbox('FIRST'), textbox('SECOND'), textbox('THIRD')]))
    path = join(dir, 'deck.pptx')
    const created = await run(['create', '--type', 'pptx', '--ops', ops, '--out', path, '--json'])
    expect(created.code, created.stdout).toBe(0)
    await rewrite(path, 'ppt/slides/slide1.xml', (xml) =>
      xml
        .replace(
          /<a:r>(?:(?!<\/a:r>)[^])*FIRST<\/a:t><\/a:r>/,
          run1('To ') + run1(SECRET, mark) + run1('more', mark),
        )
        .replace(
          /<\/p:spPr>((?:(?!<\/p:spPr>)[^])*)(SECOND|THIRD)/g,
          (_all, between: string) => `${mark}</p:spPr>${between}${SECRET}`,
        ),
    )
  })
  const elements = async (file: string) =>
    (await run(['slides', 'read', file, '--full', '--json'])).json().detail.pages[0].elements as {
      id: string
      text?: string
    }[]
  const apply = async (ops: unknown[], ...more: string[]) => {
    const dir = tempDir()
    writeFileSync(join(dir, 'ops.json'), JSON.stringify(ops))
    const out = join(dir, 'out.pptx')
    const args = ['slides', 'apply', path, '--ops', join(dir, 'ops.json'), '--out', out]
    return { result: await run([...args, ...more, '--json']), out }
  }

  it('withholds them in a read, each at its place', async () => {
    const read = await run(['slides', 'read', path, '--full', '--json'])
    expect(read.code, read.stdout).toBe(0)
    expect(read.stdout).not.toContain(SECRET)
    expect(codes(read)).toEqual(['hidden_withheld'])
    const texts = (await elements(path)).map((element) => element.text)
    expect(texts).toContain('To {{client}}')
    expect(texts.filter((text) => text === '{{client}}')).toHaveLength(2)
  })

  it('audits the layout without quoting them', async () => {
    const result = await run(['slides', 'audit', path, '--json'])
    expect(result.code, result.stdout).toBe(0)
    expect(result.stdout).toContain('Overlap')
    expect(result.stdout).not.toContain(SECRET.slice(0, 6))
    expect(result.stdout).not.toContain('To ')
    const { issues, slides } = result.json().detail
    expect(issues.filter(({ code }: { code: string }) => code === 'overlap')).toHaveLength(3)
    expect(slides[0].issues).toHaveLength(issues.length)
  })

  it('refuses to write over them, and drops only the op that would', async () => {
    const [first, second] = (await elements(path)).filter(({ text }) => text?.includes('{{'))
    const over = {
      op: 'setText',
      target: { slide: 0, el: first!.id },
      paragraphs: [{ runs: [{ text: 'To {{client}} now' }] }],
    }
    const remove = { op: 'deleteElement', target: { slide: 0, el: second!.id } }
    for (const op of [over, remove, { op: 'deleteSlide', target: { slide: 0 } }]) {
      const { result, out } = await apply([{ op: 'addBlankSlide', target: { slide: 0 } }, op])
      expect(result.code, result.stdout).toBe(1)
      expect(result.json().message).toContain('op 1')
      expect(result.json().message).toContain('{{client}}')
      expect(result.stdout).not.toContain(SECRET)
      expect(existsSync(out)).toBe(false)
    }
    const { result, out } = await apply([over, textbox('new')], '--best-effort')
    expect(result.json().detail.failures).toMatchObject([{ index: 0, op: 'setText' }])
    const texts = (await elements(out)).map((element) => element.text)
    expect(texts).toContain('To {{client}}')
    expect(texts).toContain('new')
  })

  it('merges into the slides, and leaves notes that hold them', async () => {
    const dir = tempDir()
    const deck = join(dir, 'notes.pptx')
    writeFileSync(
      join(dir, 'ops.json'),
      JSON.stringify([{ op: 'setNotes', target: { slide: 0 }, text: 'NOTE' }, textbox('{{name}}')]),
    )
    const ops = ['--ops', join(dir, 'ops.json'), '--out', deck, '--json']
    expect((await run(['slides', 'apply', path, ...ops])).code).toBe(0)
    await rewrite(deck, 'ppt/notesSlides/notesSlide1.xml', (xml) =>
      xml.replace(
        /<a:r>(?:(?!<\/a:r>)[^])*NOTE<\/a:t><\/a:r>/,
        run1('{{name}} ') + run1(SECRET, mark),
      ),
    )
    writeFileSync(join(dir, 'data.json'), JSON.stringify({ name: 'Ada' }))
    const out = join(dir, 'out.pptx')
    const data = ['--data', join(dir, 'data.json'), '--out', out, '--json']
    expect((await run(['merge', deck, ...data])).code).toBe(0)
    const read = await run(['slides', 'read', out, '--full', '--json'])
    expect(read.stdout).not.toContain(SECRET)
    expect(read.stdout).toContain('Ada')
    expect(read.json().detail.pages[0].notes).toBe('{{name}} {{client}}')
  })

  it('names no placeholder that is hidden itself', async () => {
    const deck = join(tempDir(), 'deck.pptx')
    writeFileSync(deck, readFileSync(path))
    await rewrite(deck, 'ppt/slides/slide1.xml', (xml) =>
      xml.replace('To ', 'To {{open}} ').replaceAll(SECRET, `{{${SECRET}}}`),
    )
    const out = join(tempDir(), 'out.pptx')
    const result = await run(['merge', deck, '--data', '{"x":1}', '--out', out, '--json'])
    expect(result.stdout).toContain('{{open}}')
    expect(result.stdout).toContain('[withheld]')
    expect(result.stdout).not.toContain(SECRET)
  })

  it('refuses to build a slide again that holds them', async () => {
    const dir = tempDir()
    const spec = join(dir, 'page.json')
    writeFileSync(
      spec,
      JSON.stringify({
        elements: [
          {
            type: 'text',
            x: 80,
            y: 80,
            w: 600,
            h: 80,
            paragraphs: [{ runs: [{ text: 'x' }] }],
          },
        ],
      }),
    )
    const out = join(dir, 'out.pptx')
    const result = await run([
      'slides',
      'replace',
      path,
      '--slide',
      '0',
      '--spec',
      spec,
      '--out',
      out,
      '--json',
    ])
    expect(result.code, result.stdout).toBe(1)
    expect(result.json().message).toContain('{{client}}')
    expect(existsSync(out)).toBe(false)
  })
})
