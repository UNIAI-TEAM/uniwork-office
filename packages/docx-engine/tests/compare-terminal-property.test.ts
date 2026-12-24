import { it, expect } from 'vitest'
import JSZip from 'jszip'
import { parseDocx, compareDocuments, applyTrackedChangesXml } from '../src/index'
import { buildDocx } from './helpers/build-docx'

it('resolves both raw paragraph bodies of a terminal direct-format replacement', async () => {
  const body = (align: string, text: string) =>
    '<w:p><w:pPr><w:keepNext/><w:jc w:val="' +
    align +
    '"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>' +
    text +
    '</w:t></w:r></w:p>'
  const inputs = [body('center', 'Kept'), body('right', 'Other')]
  const [a, b] = await Promise.all(
    inputs.map(async (bodyXml) => parseDocx(await buildDocx({ bodyXml }))),
  )
  const compared = await compareDocuments(a!, b!, { author: 'A & B' })
  const zip = await JSZip.loadAsync(compared.bytes)
  const redline = await zip.file('word/document.xml')!.async('string')
  expect(redline.match(/<w:pPrChange\b/g)).toHaveLength(1)
  expect(redline).toContain('w:author="A &amp; B"')
  expect(redline).not.toContain('<w:rPr><w:ins')
  for (const [index, mode] of (['reject', 'accept'] as const).entries()) {
    const result = applyTrackedChangesXml(redline, mode)
    expect(result.remaining).toBe(0)
    expect(result.xml.match(/<w:body>([\s\S]*?)<w:sectPr/)?.[1]).toBe(inputs[index])
  }
})
