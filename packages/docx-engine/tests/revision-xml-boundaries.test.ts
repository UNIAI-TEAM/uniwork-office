import { describe, expect, it } from 'vitest'
import { applyTrackedChangesXml, readTrackedChangeRecords } from '../src/revision-xml'
import { parseCorePropertiesXml } from '../src/doc-properties'

const run = (text: string) => `<w:r><w:t>${text}</w:t></w:r>`

describe('revision XML boundaries', () => {
  it('restores a nested shifted table at its new position without missing its siblings', () => {
    const table = (name: string, restored: boolean, nested = '') => {
      const mark = '<w:tcPr><w:cellIns w:author="A"/></w:tcPr>'
      const cell = (s: string, added = false, child = '') =>
        '<w:tc>' + (added ? mark : '') + '<w:p>' + run(s) + '</w:p>' + child + '</w:tc>'
      const row = (a: string, b: string) => '<w:tr>' + a + b + '</w:tr>'
      return (
        '<w:tbl>' +
        (restored
          ? row(cell(name, false, nested), cell('kept'))
          : row(cell('', true), cell('kept')) + row(cell(name, false, nested), cell('', true))) +
        '</w:tbl>'
      )
    }
    const body = (restored: boolean) =>
      table('first', restored) +
      table('outer', restored, table('inner', restored)) +
      table('last', restored)
    expect(applyTrackedChangesXml(body(false), 'reject')).toEqual({
      xml: body(true),
      applied: 8,
      remaining: 0,
    })
  })

  it('selects the named reviewer and id, preserving the bytes of the other review', () => {
    const target = `<w:ins w:author = 'R&amp;D > West' w:id = '9'>${run('A')}</w:ins>`
    const other = `<w:ins w:author='note w:id="9"' w:id="10">${run('B')}</w:ins>`
    const xml = `<w:p>${other}${target}</w:p>`
    expect(readTrackedChangeRecords(xml)).toEqual([
      { kind: 'ins', author: 'note w:id="9"', id: '10' },
      { kind: 'ins', author: 'R&D > West', id: '9' },
    ])
    expect(applyTrackedChangesXml(xml, 'reject', { ids: ['9'] }).xml).toBe(`<w:p>${other}</w:p>`)
    expect(applyTrackedChangesXml(xml, 'accept', { author: 'r&d > west' }).xml).toBe(
      `<w:p>${other}${run('A')}</w:p>`,
    )
  })

  it('leaves undated or invalid dates pending under a strict before filter', () => {
    const dated = `<w:ins w:id="1" w:date="2026-02-03T00:00:00Z">${run('A')}</w:ins>`
    const unclear = `<w:ins w:id="2" w:date="unknown">${run('B')}</w:ins>`
    const all = `<w:p>${dated}${unclear}</w:p>`
    expect(applyTrackedChangesXml(all, 'reject', { before: '2026-03-01' }).xml).toBe(
      `<w:p>${unclear}</w:p>`,
    )
    expect(applyTrackedChangesXml(all, 'reject', { before: 'unknown' }).xml).toBe(all)
  })

  it('merges a marked break into a self-closing blank and preserves the earlier blank', () => {
    const body =
      '<w:p/><w:p><w:pPr><w:rPr><w:del w:id="1"></w:del></w:rPr></w:pPr>' +
      run('last') +
      '</w:p><w:p w:rsidR="0020"/>'
    expect(applyTrackedChangesXml(body, 'accept').xml).toBe('<w:p/><w:p>' + run('last') + '</w:p>')
  })

  it('accepts an explicitly closed row deletion just as a self-closing marker', () => {
    const row = '<w:tr><w:trPr><w:del w:id="8"></w:del></w:trPr><w:tc><w:p/></w:tc></w:tr>'
    const kept = '<w:tr><w:tc><w:p/></w:tc></w:tr>'
    expect(applyTrackedChangesXml('<w:tbl>' + row + kept + '</w:tbl>', 'accept').xml).toBe(
      '<w:tbl>' + kept + '</w:tbl>',
    )
  })

  it('keeps the other side of a move range with the same id during a reviewer filter', () => {
    const side = (name: string, author: string) =>
      `<w:${name}RangeStart w:id="4" w:author="${author}"/><w:${name} w:id="6" w:author="${author}">${run(name)}</w:${name}><w:${name}RangeEnd w:id="4"/>`
    const keep = side('moveTo', 'B')
    expect(
      applyTrackedChangesXml('<w:p>' + side('moveFrom', 'A') + keep + '</w:p>', 'accept', {
        author: 'A',
      }).xml,
    ).toBe('<w:p>' + keep + '</w:p>')
  })

  it('decodes an authored numeric ampersand exactly once in text and reviewer names', () => {
    expect(
      parseCorePropertiesXml(
        '<cp:coreProperties><dc:title>Guide &#38;lt;A&#38;gt;</dc:title></cp:coreProperties>',
      ).title,
    ).toBe('Guide &lt;A&gt;')
    const change = '<w:ins w:author="Guide &#38;lt;A&#38;gt;" w:id="5">' + run('x') + '</w:ins>'
    expect(readTrackedChangeRecords(change)[0]?.author).toBe('Guide &lt;A&gt;')
  })
})
