import { describe, expect, it } from 'vitest'
import {
  applySectionSettings,
  parseDocx,
  readSections,
  readSectionSettings,
  saveDocx,
  sectionSettingsFromXml,
} from '../src'
import { buildDocx } from './helpers/build-docx'

describe('editing explicit section columns', () => {
  const history =
    '<w:sectPrChange w:id="7" w:author="E"><w:sectPr><w:cols w:num="4" w:sep="1"/><w:bidi/></w:sectPr></w:sectPrChange>'
  const cols =
    "<w:cols w:equalWidth='off' x:keep='outer'><w:col w:w='2400' w:space='0' x:keep='first'></w:col><w:col w:w='3400'/><w:col w:w='2500' w:space='33'/></w:cols>"
  const base =
    '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:gutter="0"/>' +
    cols +
    history +
    '</w:sectPr>'

  it('stages, resizes and clears on fresh saves without touching omitted attributes or history', async () => {
    let bytes = await buildDocx({
      bodyXml: '<w:p/>',
      sectPrXml: base,
      docRootExtraAttrs: 'xmlns:x="urn:column-test"',
    })
    for (const sep of [true, false]) {
      const parsed = await parseDocx(bytes)
      const before = readSectionSettings(parsed)
      expect(before.colSpaces).toEqual([0, null])
      expect(before.bidi).toBeUndefined()
      expect(readSections(parsed)[0]!.sectPrXml).toContain(history)
      bytes = await saveDocx(parsed, [{ kind: 'original', docxIndex: 0 }], {
        section: { ...before, colSep: sep, colWidths: [2450, 3400, 2450], colSpaces: undefined },
      })
      const reopened = await parseDocx(bytes)
      expect(readSectionSettings(reopened)).toMatchObject({
        columns: 3,
        colWidths: [2450, 3400, 2450],
        colSpaces: [0, null],
        colSep: sep,
      })
      expect(reopened.internal.documentXml).toContain(
        cols
          .replace("x:keep='outer'>", "x:keep='outer' w:sep=\"" + (sep ? 1 : 0) + '">')
          .replace("w:w='2400'", "w:w='2450'")
          .replace("w:w='2500'", "w:w='2450'") + history,
      )
    }
  })

  it('changes only requested gap attributes and preserves explicit false spelling', () => {
    const xml = base.replace("x:keep='outer'", "w:sep='off' x:keep='outer'")
    const s = sectionSettingsFromXml(xml)
    expect(s.colSep).toBe(false)
    const save = applySectionSettings(xml, { ...s, colWidths: undefined, colSpaces: [null, 730] })
    expect(save).toContain(
      cols
        .replace("x:keep='outer'", "w:sep='off' x:keep='outer'")
        .replace(" w:space='0'", '')
        .replace("w:w='3400'", 'w:w=\'3400\' w:space="730"') + history,
    )
  })

  it('inherits the existing equal gap when staging widths without a spacing request', () => {
    const xml = base.replace(cols, '<w:cols w:num="2" w:space="333"/>')
    expect(
      applySectionSettings(xml, {
        ...sectionSettingsFromXml(xml),
        colSpace: undefined,
        colWidths: [2400, 3600],
      }),
    ).toContain('<w:col w:w="2400" w:space="333"/><w:col w:w="3600"/>')
  })

  it('edits an intermediate section with a tracked prior layout without touching the final section', async () => {
    const breakXml = '<w:p><w:pPr>' + base + '</w:pPr></w:p>'
    const parsed = await parseDocx(
      await buildDocx({
        bodyXml: breakXml + '<w:p/>',
        docRootExtraAttrs: 'xmlns:x="urn:column-test"',
      }),
    )
    const [first, last] = readSections(parsed)
    expect(first!.sectPrXml).toBe(base)
    const staged = applySectionSettings(first!.sectPrXml, { ...first!.settings, colSep: true })
    const saved = await saveDocx(parsed, [
      { kind: 'xml', xml: breakXml.replace(base, staged) },
      { kind: 'original', docxIndex: 1 },
    ])
    const reopened = readSections(await parseDocx(saved))
    expect(reopened[0]!.settings).toMatchObject({ colSep: true, colSpaces: [0, null] })
    expect(reopened[0]!.sectPrXml).toContain(history)
    expect(reopened[1]!.sectPrXml).toBe(last!.sectPrXml)
  })

  it('adds a new live rule before tracked history without borrowing its old layout', () => {
    const xml = base.replace(cols, '')
    const s = sectionSettingsFromXml(xml)
    expect(s.columns).toBe(1)
    expect(s.colSep).toBeUndefined()
    expect(applySectionSettings(xml, { ...s, columns: 2, colSep: true })).toContain(
      '<w:cols w:num="2" w:space="720" w:sep="1"/>' + history,
    )
  })
})
