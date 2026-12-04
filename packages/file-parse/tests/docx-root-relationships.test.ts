import JSZip from 'jszip'
import { expect, it } from 'vitest'
import { docxToText } from '../src/docx'
it.each(['', 'r:'])('resolves Word relationship attributes with prefix "%s"', async (prefix) => {
  const zip = new JSZip()
  zip.file(
    '_rels/.rels',
    `<r:Relationships xmlns:r='http://schemas.openxmlformats.org/package/2006/relationships'><r:Relationship ${prefix}Id='main' ${prefix}Type='http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument' ${prefix}Target='parts/main&amp;body.xml'/></r:Relationships>`,
  )
  zip.file(
    'parts/main&body.xml',
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Relocated</w:t></w:r></w:p></w:body></w:document>',
  )
  expect(await docxToText(await zip.generateAsync({ type: 'uint8array' }))).toBe('Relocated')
})
