import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { XMLValidator } from 'fast-xml-parser'
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { declareRedactMarks, restoreRedactMarks } from '../src/redact-marks'
import { parseDocx, saveDocx } from '../src/index'
import { withheldRuns } from '../src/withheld'
import { buildDocx } from './helpers/build-docx'
import { packageXmlProblems, xmlProblem } from './helpers/strict-xml'

/**
 * Word drops the element that carries the label and keeps the border. A run with
 * exactly that border is withheld again when the file is opened.
 */

/** saved by Word 16: the hidden word was split by language, no proofing and tracked changes */
const WORD_FILE = readFileSync(join(__dirname, 'fixtures/word-saved-hidden-words.docx'))
const MARK = '<go:redact w:label="private"/>'
const BDR = '<w:bdr w:val="single" w:sz="6" w:space="0" w:color="6B4FC0"/>'
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
const r = (rPr: string, text = 'x') => `<w:r><w:rPr>${rPr}</w:rPr><w:t>${text}</w:t></w:r>`
const restored = (inner: string) => restoreRedactMarks(`<w:p ${W}>${inner}</w:p>`)

const textOf = (bytes: Uint8Array, name: string) =>
  JSZip.loadAsync(bytes).then((zip) => zip.file(name)!.async('string'))

const keepAll = (parsed: Awaited<ReturnType<typeof parseDocx>>) =>
  parsed.blocks
    .filter((block) => !block.hidden)
    .map(({ docxIndex }) => ({ kind: 'original' as const, docxIndex: docxIndex! }))

describe('a run with exactly the border of a withheld word', () => {
  it.each([
    ['as Word writes it', BDR],
    ['in another order and case', '<w:bdr w:color="6b4fc0" w:sz="6" w:val="Single"/>'],
    [
      'with attributes Word adds',
      '<w:bdr w:val="single" w:sz="6" w:space="1" w:color="6B4FC0" w:themeColor="accent1" w:shadow="0"/>',
    ],
    [
      'in single quotes and with an end tag',
      "<w:bdr w:val='single' w:sz='6' w:color='6B4FC0'></w:bdr>",
    ],
  ])('%s is marked', (_, bdr) => {
    expect(restored(r(`<w:b/>${bdr}<w:lang w:val="de-DE"/>`))).toContain(`${bdr}${MARK}<w:lang`)
  })

  it.each([
    ['another width', r('<w:bdr w:val="single" w:sz="4" w:color="6B4FC0"/>')],
    ['another line', r('<w:bdr w:val="double" w:sz="6" w:color="6B4FC0"/>')],
    ['another colour', r('<w:bdr w:val="single" w:sz="6" w:color="6B4FC1"/>')],
    ['the mark of a paragraph', `<w:pPr><w:rPr>${BDR}</w:rPr></w:pPr>${r('<w:b/>')}`],
    [
      'what a tracked change replaced',
      r(`<w:b/><w:rPrChange w:id="1"><w:rPr>${BDR}</w:rPr></w:rPrChange>`),
    ],
    ['a comment', `<!-- ${r(BDR)} -->`],
    ['the colour of letters', r('<w:color w:val="6B4FC0"/>')],
    ['a run that is marked', r(`${BDR}<go:redact w:label="client"/>`)],
  ])('%s is left as it is', (_, inner) => {
    expect(restored(inner)).toBe(`<w:p ${W}>${inner}</w:p>`)
  })

  it('a style is no run', () => {
    const style = `<w:styles ${W}><w:style><w:rPr>${BDR}</w:rPr></w:style></w:styles>`
    expect(restoreRedactMarks(style)).toBe(style)
  })
})

describe('the declaration on the root of a part', () => {
  it('extends the lists that are there, and is made once', () => {
    const MC = 'http://schemas.openxmlformats.org/markup-compatibility/2006'
    const xml = `<?xml version="1.0"?><w:hdr ${W} xmlns:mc="${MC}" mc:Ignorable="w14 w15">${r(BDR + MARK)}</w:hdr>`
    const once = declareRedactMarks(xml)
    expect(once).toContain('mc:Ignorable="w14 w15 go"')
    expect(once.match(/xmlns:mc=/g)).toHaveLength(1)
    expect(XMLValidator.validate(once)).toBe(true)
    expect(once).toMatch(/<w:\w+ [^>]*xmlns:go=/)
    expect(declareRedactMarks(once)).toBe(once)
  })

  const MC = 'http://schemas.openxmlformats.org/markup-compatibility/2006'
  const W14 = 'xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"'
  const GO = 'https://genspark.ai/genoffice/redaction/2026'
  const roots: Array<[string, string, string]> = [
    ['blanks around =', '', `xmlns:mc = "${MC}" ${W14} mc:Ignorable\n= "w14"`],
    ['single quotes', '', `xmlns:mc='${MC}' ${W14} mc:Ignorable = 'w14'`],
    ['another prefix for the namespace', '', `xmlns:ve="${MC}" ${W14} ve:Ignorable="w14"`],
    [
      'two prefixes for it',
      '',
      `xmlns:ve="${MC}" xmlns:mc="${MC}" ${W14} mc:Ignorable="w14" ve:PreserveElements="w14:x"`,
    ],
    ['the prefix taken by another namespace', '', `xmlns:mc="urn:other" mc:Ignorable="x"`],
    ['the mark declared, with blanks', '', `xmlns:go = "${GO}" xmlns:mc="${MC}"`],
    ['a comment with a tag before it', '<!-- <example/> -->\n', `xmlns:mc="${MC}"`],
    ['a processing instruction before it', '<?x <a b="c">?><!---->', `data-x="a > b" ${W14}`],
  ]
  it.each(roots)('is made well-formed on a root with %s', (_, before, attrs) => {
    const xml = `\uFEFF<?xml version="1.0"?>\r\n${before}<w:hdr ${W} ${attrs}>${r(BDR)}</w:hdr>`
    expect(xmlProblem(xml)).toBe(null)
    const out = restoreRedactMarks(xml)
    expect(xmlProblem(out)).toBe(null)
    expect(out).toContain(MARK)
    expect(out).toContain(before)
    expect(out).toMatch(/<w:hdr [^]*:Ignorable\s*=\s*["'](?:w14 )?go["']/)
    expect(declareRedactMarks(out)).toBe(out)
  })

  it.each(roots)(
    'a file whose parts have a root with %s is saved whole',
    async (_, before, attrs) => {
      const zip = await JSZip.loadAsync(
        await buildDocx({
          bodyXml: `<w:p>${r(BDR)}</w:p><w:p/>`,
          headerXml: `<w:p>${r(BDR)}</w:p>`,
        }),
      )
      for (const [name, tag] of [
        ['word/document.xml', 'w:document'],
        ['word/header1.xml', 'w:hdr'],
      ] as const) {
        const xml = await zip.file(name)!.async('string')
        zip.file(
          name,
          xml.replace(`<${tag} `, () => `${before}<${tag} ${attrs} `),
        )
      }
      const bytes = await zip.generateAsync({ type: 'uint8array' })
      expect(await packageXmlProblems(bytes)).toEqual([])
      const saved = await saveDocx(await parseDocx(bytes), [{ kind: 'original', docxIndex: 0 }])
      expect(await packageXmlProblems(saved)).toEqual([])
      for (const name of ['word/document.xml', 'word/header1.xml'])
        expect(withheldRuns(await textOf(saved, name)), name).toHaveLength(1)
    },
  )
})

describe('a file Word has saved', () => {
  const PARTS = {
    'word/document.xml': ['SECR', 'E', 'T', '-', '47', '55', '1', '1', 'SECRET-CELL', 'SECRET-BOX'],
    'word/header1.xml': ['SECRET-HEAD'],
    'word/footnotes.xml': ['SECRET-NOTE'],
    'word/comments.xml': ['SECRET-REMARK'],
  }

  it('has lost every mark', async () => {
    for (const name of Object.keys(PARTS))
      expect(await textOf(WORD_FILE, name), name).not.toContain('redact')
  })

  it('gets them back on a save, in every part, also when nothing else changed', async () => {
    const parsed = await parseDocx(WORD_FILE)
    const saved = await saveDocx(parsed, keepAll(parsed))
    for (const [name, words] of Object.entries(PARTS)) {
      const xml = await textOf(saved, name)
      expect(
        withheldRuns(xml).map(({ held }) => held),
        name,
      ).toEqual(words)
      // Word opens no file with an element it does not know in a part that does not say so
      expect(/mc:Ignorable="([^"]*)"/.exec(xml)?.[1]?.split(' '), name).toContain('go')
      expect(XMLValidator.validate(xml)).toBe(true)
      expect(xml).toMatch(/<w:\w+ [^>]*xmlns:go=/)
    }
    expect(withheldRuns(await textOf(saved, 'word/document.xml'))[2]!.struck).toBe(true)
  })
})

it('a file without that border keeps its bytes', async () => {
  const bytes = await buildDocx({
    bodyXml: `<w:p>${r('<w:bdr w:val="single" w:sz="4" w:space="0" w:color="FF0000"/>')}</w:p>`,
  })
  const parsed = await parseDocx(bytes)
  expect(await saveDocx(parsed, keepAll(parsed))).toBe(bytes)
})

it('a header that holds a mark says so on its root after a save', async () => {
  const bytes = await buildDocx({
    bodyXml: '<w:p><w:r><w:t>a</w:t></w:r></w:p><w:p><w:r><w:t>b</w:t></w:r></w:p>',
    headerXml: `<w:p>${r(BDR + MARK.replace('go:redact', 'go:redact xmlns:go="https://genspark.ai/genoffice/redaction/2026"'))}</w:p>`,
  })
  const parsed = await parseDocx(bytes)
  const saved = await saveDocx(parsed, [{ kind: 'original', docxIndex: 0 }])
  expect(await textOf(saved, 'word/header1.xml')).toMatch(/<w:hdr [^>]*mc:Ignorable="go"/)
})
