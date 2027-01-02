import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildBlankDocx } from '@genoffice/docx-engine'
import JSZip from 'jszip'
import { beforeAll, describe, expect, it } from 'vitest'
import { xlsxSidecarPath } from '../src/resources'
import { run, tempDir } from './helpers'
import { book } from './xlsx-helpers'

const SECRET = 'SECRET-4711'

async function rewrite(path: string, part: string, edit: (text: string) => string): Promise<void> {
  const zip = await JSZip.loadAsync(readFileSync(path))
  zip.file(part, edit((await zip.file(part)?.async('string')) ?? ''))
  writeFileSync(path, await zip.generateAsync({ type: 'nodebuffer' }))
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
    expect(result.json().detail.rows).toEqual([
      ['Name', 'Code'],
      ['open', '{{client}}'],
      ['{{private}}', 'x {{city}}'],
    ])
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
    expect((await run(['info', path, '--json'])).stdout).not.toContain(SECRET)
  })
})

it('withholds the hidden words of a deck in a read', async () => {
  const dir = tempDir()
  const ops = join(dir, 'ops.json')
  const textbox = (text: string) => ({
    op: 'addElement',
    target: { slide: 0 },
    kind: 'textbox',
    offset: { x: 914400, y: 914400, cx: 914400, cy: 914400 },
    paragraphs: [{ runs: [{ text }] }],
  })
  writeFileSync(ops, JSON.stringify([textbox('FIRST'), textbox('SECOND')]))
  const path = join(dir, 'deck.pptx')
  const created = await run(['create', '--type', 'pptx', '--ops', ops, '--out', path, '--json'])
  expect(created.code, created.stdout).toBe(0)
  const mark =
    '<a:extLst><a:ext uri="{9F1B2C3D-4E5F-4A6B-8C7D-9E0F1A2B3C4D}" xmlns:go="https://genspark.ai/genoffice/redaction/2026"><go:redact label="client"/></a:ext></a:extLst>'
  const run1 = (text: string, more = '') =>
    `<a:r><a:rPr lang="en-US">${more}</a:rPr><a:t>${text}</a:t></a:r>`
  await rewrite(path, 'ppt/slides/slide1.xml', (xml) =>
    xml
      .replace(
        /<a:r>(?:(?!<\/a:r>)[^])*FIRST<\/a:t><\/a:r>/,
        run1('To ') + run1(SECRET, mark) + run1('more', mark),
      )
      .replace(
        /<\/p:spPr>((?:(?!<\/p:spPr>)[^])*)SECOND/,
        (_all, between: string) => `${mark}</p:spPr>${between}${SECRET}`,
      ),
  )
  const read = await run(['slides', 'read', path, '--full', '--json'])
  expect(read.code, read.stdout).toBe(0)
  expect(read.stdout).not.toContain(SECRET)
  const texts = read.json().detail.pages[0].elements.map((e: { text?: string }) => e.text)
  expect(texts).toContain('To {{client}}')
  expect(texts).toContain('{{client}}')
})
