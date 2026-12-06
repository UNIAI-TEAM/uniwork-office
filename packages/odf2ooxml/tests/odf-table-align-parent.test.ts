import JSZip from 'jszip'
import { expect, it } from 'vitest'
import { convertOdtToDocx } from '../src/index'

const namespaces = ['office', 'style', 'table', 'text']
  .map((n) => `xmlns:${n}="urn:oasis:names:tc:opendocument:xmlns:${n}:1.0"`)
  .join(' ')

function tableStyle(name: string, parent?: string, align?: string): string {
  const inherits = parent ? ` style:parent-style-name="${parent}"` : ''
  const props = align ? `<style:table-properties table:align="${align}"/>` : ''
  return `<style:style style:name="${name}" style:family="table"${inherits}>${props}</style:style>`
}

it('preserves inherited table alignment and explicit alignment resets in DOCX', async () => {
  const zip = new JSZip()
  zip.file('mimetype', 'application/vnd.oasis.opendocument.text')
  zip.file(
    'styles.xml',
    `<office:document-styles ${namespaces}><office:styles>${tableStyle('Center', undefined, 'center')}</office:styles></office:document-styles>`,
  )
  const styles =
    tableStyle('Child', 'Center') +
    tableStyle('Grandchild', 'Child') +
    tableStyle('End', 'Child', 'right') +
    tableStyle('Left', 'Child', 'left') +
    tableStyle('Margins', 'Child', 'margins') +
    tableStyle('Absent', 'NoSuchStyle')
  const names = ['Center', 'Grandchild', 'End', 'Left', 'Margins', 'Absent']
  const body = names
    .map(
      (name) =>
        `<table:table table:name="${name}" table:style-name="${name}"><table:table-column/><table:table-row><table:table-cell><text:p>${name}</text:p></table:table-cell></table:table-row></table:table>`,
    )
    .join('')
  zip.file(
    'content.xml',
    `<office:document-content ${namespaces}><office:automatic-styles>${styles}</office:automatic-styles><office:body><office:text>${body}</office:text></office:body></office:document-content>`,
  )
  const input = await zip.generateAsync({ type: 'uint8array' })
  const { docx } = await convertOdtToDocx(input)
  const output = await JSZip.loadAsync(docx)
  const xml = await output.file('word/document.xml')!.async('string')
  const tables = [...xml.matchAll(/<w:tbl>([\s\S]*?)<\/w:tbl>/g)].map((m) => m[1]!)
  expect(tables.map((t) => t.match(/<w:t[^>]*>([^<>]+)<\/w:t>/)?.[1])).toEqual(names)
  expect(tables.map((t) => t.match(/<w:jc w:val="([^"]+)"\/>/)?.[1])).toEqual([
    'center',
    'center',
    'right',
    undefined,
    undefined,
    undefined,
  ])
})
