import { describe, expect, it } from 'vitest'
import { markParagraphRevision } from '../src/patch'

const ATTRS = ' w:id="1" w:author="A" w:date="2026-01-01T00:00:00Z"'
const DEL = `<w:del${ATTRS}/>`
const RUN = '<w:r><w:t>x</w:t></w:r>'

describe('the revision record of a paragraph mark', () => {
  it('goes inside a self-closing rPr', () => {
    const xml = `<w:p><w:pPr><w:rPr/></w:pPr>${RUN}</w:p>`
    expect(markParagraphRevision(xml, 'del', ATTRS)).toBe(
      `<w:p><w:pPr><w:rPr>${DEL}</w:rPr></w:pPr>${RUN}</w:p>`,
    )
  })

  it('replaces a self-closing pPr instead of writing a second one', () => {
    const xml = `<w:p><w:pPr/>${RUN}</w:p>`
    expect(markParagraphRevision(xml, 'del', ATTRS)).toBe(
      `<w:p><w:pPr><w:rPr>${DEL}</w:rPr></w:pPr>${RUN}</w:p>`,
    )
  })
})
