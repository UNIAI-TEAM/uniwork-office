import { expect, it } from 'vitest'
import JSZip from 'jszip'
import {
  customStyleSetUpserts,
  listStylesXml,
  parseDocx,
  readDocxStylesXml,
  saveDocx,
  styleCopyUpserts,
  upsertStyleXml,
  writeDocxStyles,
} from '../src'
import { buildDocx } from './helpers/build-docx'

const wrap = (s: string) =>
  '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
  s +
  '</w:styles>'
const empty = '<w:style w:type="table" w:styleId="Empty"/>'
const paired =
  '<w:style w:type="paragraph" w:styleId="Real"><w:name w:val="Real sibling"/></w:style>'
const xml = wrap(empty + paired)

it('ignores tag-looking comments and nested extension payloads, and reads quoted delimiters', () => {
  const attrs = `w:type='paragraph' w:styleId="S&#38;1" w:customStyle="on"`
  const style = `<w:style ${attrs}><!-- </w:style> --><w:name w:val="type > id"/><ext:data xmlns:ext="urn:test"><w:style w:styleId="Nested"/></ext:data></w:style>`
  const defs = wrap(style + empty)
  expect(listStylesXml(defs).map((s) => [s.styleId, s.name])).toEqual([
    ['S&1', 'type > id'],
    ['Empty', 'Empty'],
  ])
  expect(upsertStyleXml(defs, { styleId: 'S&1', remove: true })).toBe(wrap(empty))
})

it('lists each direct style, even an empty one before a named sibling', () => {
  expect(listStylesXml(xml).map((s) => [s.styleId, s.name, s.xml])).toEqual([
    ['Empty', 'Empty', empty],
    ['Real', 'Real sibling', paired],
  ])
})

it('edits and deletes the empty style without consuming its neighbor', () => {
  expect(upsertStyleXml(xml, { styleId: 'Empty', name: 'Renamed' })).toContain(paired)
  expect(upsertStyleXml(xml, { styleId: 'Empty', remove: true })).toBe(wrap(paired))
})

const source = wrap(
  '<w:style w:type="paragraph" w:styleId="P"><w:name w:val="Body"/><w:link w:val="T&amp;1"></w:link><w:rPr><w:b/></w:rPr></w:style>' +
    '<w:style w:type="character" w:styleId="T&amp;1"><w:name w:val="Writer\'s twin"/><w:link w:val="P"/></w:style>',
)
const target = wrap(
  '<w:style w:type="character" w:styleId="Decoy"><w:name w:val="Body"/></w:style>' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="A&amp;B"><w:name w:val="body"/></w:style>' +
    '<w:style w:type="table" w:styleId="T&amp;1"><w:name w:val="Unrelated"/></w:style>',
)

it('copies onto the typed destination default, keeping its identity, resolving a clashing twin on save', async () => {
  const zip = await JSZip.loadAsync(
    await buildDocx({
      bodyXml: '<w:p><w:pPr><w:pStyle w:val="A&amp;B"/></w:pPr><w:r><w:t>Content</w:t></w:r></w:p>',
    }),
  )
  zip.file('word/styles.xml', target)
  const bytes = await zip.generateAsync({ type: 'uint8array' })
  const ups = styleCopyUpserts(source, 'P', await readDocxStylesXml(bytes))
  const parsed = await parseDocx(bytes)
  const saved = await saveDocx(parsed, [{ kind: 'original', docxIndex: 0 }], { styleUpserts: ups })
  const actual = listStylesXml(await readDocxStylesXml(saved))
  expect(actual.map((s) => s.styleId)).toEqual(['Decoy', 'A&B', 'T&1', 'T&11'])
  expect(actual[1]).toMatchObject({ type: 'paragraph', isDefault: true, link: 'T&11' })
  expect(actual[3]).toMatchObject({ name: "Writer's twin", type: 'character', link: 'A&B' })
  expect((await parseDocx(saved)).styles.get('A&B')?.display?.bold).toBe(true)
  const removed = await writeDocxStyles(saved, [{ styleId: 'A&B', remove: true }])
  expect(listStylesXml(await readDocxStylesXml(removed)).map((s) => s.styleId)).toEqual([
    'Decoy',
    'T&1',
  ])
  expect((await parseDocx(removed)).blocks[0].styleId).toBeUndefined()
})

it('retains source order for unrelated new set members and establishes a missing typed default', () => {
  const set =
    '<w:style w:styleId="N" w:type="paragraph" w:default="1"><w:name w:val="Normal"/></w:style>' +
    paired
  const out = customStyleSetUpserts(set, wrap(empty)).reduce(upsertStyleXml, wrap(empty))
  expect(listStylesXml(out).map((s) => [s.styleId, s.isDefault])).toEqual([
    ['Empty', false],
    ['N', true],
    ['Real', false],
  ])
})

it('adds the first style after document defaults, preserving comments and an empty root', () => {
  const defaults = '<w:docDefaults/><!-- <w:style w:styleId="fake"/> -->'
  const up = {
    styleId: 'New',
    sourceXml: '<w:style w:styleId="New"><!-- source marker --></w:style>',
  }
  expect(upsertStyleXml(wrap(defaults), up)).toBe(wrap(defaults + up.sourceXml))
  expect(listStylesXml(upsertStyleXml('<w:styles/>', up)).map((s) => s.styleId)).toEqual(['New'])
})

it('keeps literal quotes in names and intervening Word children when stripping extension elements', () => {
  const raw =
    '<w:style w:type="paragraph" w:default = "1" w:styleId="S"><w:name w:val="Literal ext:thing=&#34;one&#34;"/><w:rPr><ext:x/><w:b/><ext:x></ext:x></w:rPr></w:style>'
  const [up] = styleCopyUpserts(wrap(raw), 'S', wrap(''))
  expect(up.sourceXml).toContain('<w:b/>')
  expect(listStylesXml(wrap(up.sourceXml!))[0].isDefault).toBe(false)
})

it('keeps each source definition when the target default shares another source style’s name', () => {
  const set =
    '<w:style w:type="paragraph" w:styleId="N" w:default="1"><w:name w:val="Normal"/><w:rPr><w:b/></w:rPr></w:style>' +
    paired
  const dst = wrap(
    '<w:style w:type="paragraph" w:styleId="Default" w:default="1"><w:name w:val="Real sibling"/></w:style>',
  )
  const out = customStyleSetUpserts(set, dst).reduce(upsertStyleXml, dst)
  const styles = listStylesXml(out)
  expect(styles.map((s) => s.styleId)).toEqual(['Default', 'Real'])
  expect(styles[0].xml).toContain('<w:b/>')
})

it('does not delete a character style owned by another linked pair', () => {
  const defs =
    '<w:style w:styleId="A"><w:link w:val="C"/></w:style>' +
    '<w:style w:styleId="B"><w:link w:val="C"/></w:style>' +
    '<w:style w:type="character" w:styleId="C"><w:link w:val="B"/></w:style>'
  const out = upsertStyleXml(wrap(defs), { styleId: 'A', remove: true })
  expect(listStylesXml(out).map((s) => [s.styleId, s.link])).toEqual([
    ['B', 'C'],
    ['C', 'B'],
  ])
})
