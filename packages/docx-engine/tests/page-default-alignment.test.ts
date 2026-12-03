import { describe, expect, it } from 'vitest'
import { applySectionSettings, sectionSettingsFromXml } from '../src/index'

describe('ordinary page default alignment', () => {
  it('writes and clears alignment without changing header links or section protection', () => {
    const xml =
      '<w:sectPr><w:headerReference w:type="default" r:id="rId7"/>' +
      '<w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:bottom="1440" w:left="1440" w:right="1440" w:header="720" w:footer="720"/>' +
      '<w:cols w:space="720"/><w:formProt w:val="0"/><w:titlePg/><w:docGrid w:linePitch="360"/></w:sectPr>'
    const centered = applySectionSettings(xml, { ...sectionSettingsFromXml(xml), vAlign: 'center' })
    expect(centered).toContain('<w:formProt w:val="0"/><w:vAlign w:val="center"/><w:titlePg/>')
    expect(centered).toContain('<w:headerReference w:type="default" r:id="rId7"/>')
    expect(sectionSettingsFromXml(centered).vAlign).toBe('center')
    const top = applySectionSettings(centered, {
      ...sectionSettingsFromXml(centered),
      vAlign: 'top',
    })
    expect(top).toBe(xml)
  })
  it('preserves an unchanged paired alignment and replaces it exactly once', () => {
    const xml =
      '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:bottom="1440" w:left="1440" w:right="1440" w:header="720" w:footer="720"/>' +
      '<w:vAlign w:val="center"></w:vAlign><w:titlePg/></w:sectPr>'
    expect(applySectionSettings(xml, sectionSettingsFromXml(xml))).toBe(xml)
    const bottom = applySectionSettings(xml, { ...sectionSettingsFromXml(xml), vAlign: 'bottom' })
    expect(bottom.match(/<w:vAlign/g)).toHaveLength(1)
    expect(bottom).toContain('<w:vAlign w:val="bottom"/><w:titlePg/>')
  })
})
