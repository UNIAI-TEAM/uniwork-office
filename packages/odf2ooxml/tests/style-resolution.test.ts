import { expect, it } from 'vitest'
import { OdfStyles } from '../src/styles'
import { parseOdfXml } from '../src/xml'

function styles(common: string, automatic: string) {
  return new OdfStyles(
    parseOdfXml(`<office:automatic-styles>${automatic}</office:automatic-styles>`),
    parseOdfXml(`<office:styles>${common}</office:styles>`),
  )
}

it('looks up a parent in the family of the selected style', () => {
  const index = styles(
    '<style:style style:family="graphic" style:name="Base"><style:text-properties fo:font-size="40pt"/></style:style>' +
      '<style:style style:family="text" style:name="Base"><style:text-properties fo:font-size="16pt"/></style:style>',
    '<style:style style:family="text" style:name="Child" style:parent-style-name="Base"/>',
  )
  expect(index.textProps('Child', ['graphic', 'text'])?.sizePt).toBe(16)
})

it('resolves a common parent even when an automatic style has the same family and name', () => {
  const index = styles(
    '<style:style style:family="paragraph" style:name="Body"><style:text-properties fo:font-size="20pt"/></style:style>',
    '<style:style style:family="paragraph" style:name="Body" style:parent-style-name="Body"><style:text-properties fo:font-size="150%"/></style:style>',
  )
  expect(index.textProps('Body', ['paragraph'])?.sizePt).toBe(30)
})

it('replaces an entire column definition without retaining the old width', () => {
  const index = styles(
    '<style:style style:family="table-column" style:name="Grid"><style:table-column-properties style:column-width="3in"/></style:style>' +
      '<style:style style:family="table-column" style:name="Narrow"><style:table-column-properties style:column-width="1in"/></style:style>',
    '<style:style style:family="table-column" style:name="Grid" style:parent-style-name="Narrow"/>',
  )
  expect(index.columnWidthEmu('Grid')).toBe(914400)
})

it('keeps defaults separate from explicit span properties and never returns shared mutable results', () => {
  const index = styles(
    '<style:default-style style:family="paragraph"><style:text-properties fo:font-size="12pt"/><style:paragraph-properties fo:text-align="right"/></style:default-style>',
    '<style:style style:family="text" style:name="Mark"><style:text-properties fo:font-weight="bold"/></style:style>',
  )
  const full = index.textProps('Mark', ['text'])!
  const para = index.paraProps('Mark', ['text'])!
  full.sizePt = 99
  para.align = 'left'
  expect(index.textProps('Mark', ['text'], false)).toEqual({ bold: true })
  expect(index.textProps('Mark', ['text'])).toEqual({ bold: true, sizePt: 12 })
  expect(index.paraProps('Mark', ['text'])).toEqual({ align: 'right' })
})
