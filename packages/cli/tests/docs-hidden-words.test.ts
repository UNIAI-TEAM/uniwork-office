import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import JSZip from 'jszip'
import { expect, it } from 'vitest'
import { buildDocx } from '../../docx-engine/tests/helpers/build-docx'
import { run, tempDir } from './helpers'

/** Words withheld from the AI outside the body: one answer for the whole op, on the saved file. */

const SECRET = '13800138000'
const REDACT =
  '<go:redact xmlns:go="https://genspark.ai/genoffice/redaction/2026" w:label="client phone"/>'
const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
const AUTHOR = 'w:author="An" w:date="2027-01-01T00:00:00Z"'
const r = (text: string, rPr = '', tag = 'w:t') =>
  `<w:r>${rPr && `<w:rPr>${rPr}</w:rPr>`}<${tag} xml:space="preserve">${text}</${tag}></w:r>`
const p = (...runs: string[]) => `<w:p>${runs.join('')}</w:p>`
const del = (id: number, ...runs: string[]) =>
  `<w:del w:id="${id}" ${AUTHOR}>${runs.join('')}</w:del>`
const ins = (id: number, ...runs: string[]) =>
  `<w:ins w:id="${id}" ${AUTHOR}>${runs.join('')}</w:ins>`
const notes = (...runs: string[]) => ({
  extraRels:
    '<Relationship Id="rIdN" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/>',
  extraParts: [
    {
      path: 'word/footnotes.xml',
      xml: `<w:footnotes ${W_NS}><w:footnote w:id="2">${p('<w:r><w:footnoteRef/></w:r>', ...runs)}</w:footnote></w:footnotes>`,
      contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml',
    },
  ],
})

async function apply(options: Parameters<typeof buildDocx>[0], ...ops: unknown[]) {
  const dir = tempDir()
  const [input, opsPath, out] = ['in.docx', 'ops.json', 'out.docx'].map((name) => join(dir, name))
  writeFileSync(input!, await buildDocx(options))
  writeFileSync(opsPath!, JSON.stringify(ops))
  const flags = ['--ops', opsPath!, '--out', out!, '--json']
  const result = await run(['docs', 'apply', input!, ...flags])
  return { result: JSON.stringify(result), out: out! }
}

async function part(path: string, name: RegExp): Promise<string> {
  const zip = await JSZip.loadAsync(readFileSync(path))
  return zip.file(name)[0]!.async('string')
}

it('accept_changes refused in the body decides nothing in the header', async () => {
  const { result, out } = await apply(
    {
      bodyXml: p(r('Call '), del(1, r(SECRET, REDACT, 'w:delText'))),
      headerXml: p(ins(2, r('Draft'))),
    },
    { op: 'accept_changes', all: true },
  )
  expect(result).toContain('words withheld from the model')
  expect(result).not.toContain(SECRET)
  expect(existsSync(out)).toBe(false)
})

it('accept_changes refused in the header decides nothing in the body', async () => {
  const { result, out } = await apply(
    {
      bodyXml: p(r('Call '), ins(1, r('now'))),
      headerXml: p(del(2, r(SECRET, REDACT, 'w:delText'))),
    },
    { op: 'accept_changes', all: true },
  )
  expect(result).toMatch(/\(header\d*, private placeholder \{\{client phone\}\}\)/)
  expect(existsSync(out)).toBe(false)
})

it('reject_changes: a word lost in one note is not found in another', async () => {
  const move = (side: string, id: number, inner: string) =>
    `<w:move${side}RangeStart w:id="${id}" w:name="m1" ${AUTHOR}/><w:move${side} w:id="${id + 1}" ${AUTHOR}>${inner}</w:move${side}><w:move${side}RangeEnd w:id="${id}"/>`
  const apply2 = (from: string) => {
    const one = notes(
      r(' Ask '),
      move('From', 20, from),
      r(' or '),
      move('To', 30, r(SECRET, REDACT)),
    )
    const [part] = one.extraParts
    const second = `<w:footnote w:id="3">${p(r(' Or '), del(40, r(SECRET, REDACT, 'w:delText')))}</w:footnote>`
    part!.xml = part!.xml.replace('</w:footnotes>', `${second}</w:footnotes>`)
    return apply({ bodyXml: p(r('Text')), ...one }, { op: 'reject_changes', all: true })
  }
  const lost = await apply2(r(SECRET, '', 'w:delText'))
  expect(lost.result).toContain('(footnote 2, private placeholder {{client phone}})')
  expect(existsSync(lost.out)).toBe(false)
  const whole = await apply2(r(SECRET, REDACT, 'w:delText'))
  expect((await part(whole.out, /footnotes\.xml/)).split(REDACT)).toHaveLength(3)
})

it.each(['w:t', 'w:delText'])('a hidden word that was moved (%s) is decided', async (tag) => {
  const move = (side: string, id: number, inner: string) =>
    `<w:move${side}RangeStart w:id="${id}" w:name="m1" ${AUTHOR}/><w:move${side} w:id="${id + 1}" ${AUTHOR}>${inner}</w:move${side}><w:move${side}RangeEnd w:id="${id}"/>`
  const bodyXml = p(
    move('From', 20, r(SECRET, REDACT, tag)),
    r(' or '),
    move('To', 30, r(SECRET, REDACT)),
  )
  for (const op of ['accept_changes', 'reject_changes']) {
    const { result, out } = await apply({ bodyXml }, { op, all: true })
    expect(existsSync(out), result).toBe(true)
    expect((await part(out, /document\.xml$/)).split(SECRET)).toHaveLength(2)
  }
})

it('a body without a match is no refusal: the header is decided', async () => {
  const { result, out } = await apply(
    { bodyXml: p(r('Call')), headerXml: p(r(SECRET, REDACT), ins(2, r('Draft'))) },
    { op: 'accept_changes', all: true },
  )
  expect(result).toContain('1 in headers, footers and notes')
  const header = await part(out, /word\/header\d*\.xml/)
  expect(header).not.toContain('<w:ins')
  expect(header).toContain(REDACT)
})

it('findReplace over withheld words of a header changes the body neither', async () => {
  const op = { op: 'findReplace', replace: 'x', target: { scope: ['document', 'headers'] } }
  const options = { bodyXml: p(r('138 is a number')), headerXml: p(r('Ask '), r(SECRET, REDACT)) }
  const refused = await apply(options, { ...op, find: '138' })
  expect(refused.result).toContain('findReplace would take away words withheld from the model')
  expect(existsSync(refused.out)).toBe(false)
  const beside = await apply(options, { ...op, find: 'Ask' })
  expect(await part(beside.out, /word\/header\d*\.xml/)).toContain(SECRET)
})

it('edit_note on both sides of them keeps them withheld in the saved file', async () => {
  const { result, out } = await apply(
    {
      bodyXml: p(r('Text'), '<w:r><w:footnoteReference w:id="2"/></w:r>'),
      ...notes(r(' He asked '), r(SECRET, REDACT), r(' and he left')),
    },
    { op: 'edit_note', kind: 'footnote', id: '2', find: 'he', replace: 'she' },
    { op: 'edit_note', kind: 'footnote', id: '2', find: 'He', replace: 'She' },
  )
  const saved = await part(out, /word\/footnotes\.xml/)
  expect(result).not.toContain(SECRET)
  expect(saved).toContain('and she left')
  expect(saved).toContain('She asked')
  expect(saved).toMatch(new RegExp(`go:redact[^>]*/></w:rPr><w:t[^>]*>${SECRET}</w:t>`))
})

it.each([{}, { section: 0 }])(
  'a header line changed on both sides of them is refused, not written over (%j)',
  async (section) => {
    const header = {
      bodyXml: p(r('Text')),
      headerXml: p(r('Title')) + p(r('Call '), r(SECRET, REDACT), r(' now')),
    }
    const op = { op: 'set_header_footer', kind: 'header', ...section }
    const refused = await apply(header, { ...op, text: 'Title\nAsk {{client phone}} today' })
    expect(refused.result).toContain('set_header_footer would take away words withheld')
    expect(existsSync(refused.out)).toBe(false)
    // the line sent back as it was read stays as it is, and the other one changes
    const beside = await apply(header, { ...op, text: 'Name\nCall {{client phone}} now' })
    const saved = await part(beside.out, /word\/header\d*\.xml/)
    expect(saved).toContain('>Name<')
    expect(saved).toMatch(new RegExp(`go:redact[^>]*/>.*<w:t[^>]*>${SECRET}</w:t>`))
  },
)

it('a file Word has saved, where the border alone is left, is written by the same rule', async () => {
  const file = join(__dirname, '../../docx-engine/tests/fixtures/word-saved-hidden-words.docx')
  const dir = tempDir()
  const [opsPath, out] = ['ops.json', 'out.docx'].map((name) => join(dir, name))
  const findReplace = async (find: string, scope: string[]) => {
    const op = { op: 'findReplace', find, replace: 'Hello', target: { scope } }
    writeFileSync(opsPath!, JSON.stringify([op]))
    return JSON.stringify(
      await run(['docs', 'apply', file, '--ops', opsPath!, '--out', out!, '--json']),
    )
  }
  for (const [find, scope] of [
    ['CELL', 'document'],
    ['HEAD', 'headers'],
    ['REMARK', 'comments'],
  ]) {
    const answer = await findReplace(find!, [scope!])
    expect(answer, find).toContain('words withheld from the model')
    expect(existsSync(out!)).toBe(false)
  }
  await findReplace('Head', ['headers'])
  const header = await part(out!, /word\/header1\.xml/)
  expect(header).toContain('Hello')
  expect(header).toMatch(/<go:redact[^>]*\/><\/w:rPr><w:t>SECRET-HEAD</)
})
