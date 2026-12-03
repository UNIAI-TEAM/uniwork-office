import { describe, expect, it } from 'vitest'
import {
  buildThemeXml,
  editedThemeXml,
  readThemeColors,
  readThemeFonts,
  readThemeFormat,
} from '../src/theme'

describe('ordinary saved design themes', () => {
  it('repairs an incomplete theme before applying a saved look', () => {
    const original =
      '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Report"><a:themeElements/></a:theme>'
    const written = editedThemeXml(original, {
      fonts: { major: 'Georgia', minor: 'Arial' },
      colors: { accent1: '123456' },
    })
    expect(readThemeFonts(written)).toMatchObject({ major: 'Georgia', minor: 'Arial' })
    expect(readThemeColors(written)?.accent1).toBe('123456')
    expect(readThemeFormat(written)?.xml).toContain('a:fillStyleLst')
    expect(written.indexOf('<a:clrScheme')).toBeLessThan(written.indexOf('<a:fontScheme'))
    expect(written.indexOf('<a:fontScheme')).toBeLessThan(written.indexOf('<a:fmtScheme'))
  })

  it('preserves authored effects and extensions while changing only selected fonts and colors', () => {
    const original = buildThemeXml({ major: 'Arial', minor: 'Calibri' }, {}).replace(
      '</a:theme>',
      '<a:extLst><a:ext uri="report-extension"/></a:extLst></a:theme>',
    )
    const written = editedThemeXml(original, {
      fonts: { major: 'Georgia', minor: 'Calibri' },
      colors: { dk1: '123456', lt1: 'FFFFFA' },
    })
    expect(readThemeFormat(written)).toEqual(readThemeFormat(original))
    expect(written).toContain('<a:ext uri="report-extension"/>')
    expect(readThemeColors(written)).toMatchObject({ dk1: '123456', lt1: 'FFFFFA' })
    expect(readThemeFonts(written)).toMatchObject({ major: 'Georgia', minor: 'Calibri' })
  })

  it('keeps the complete ordinary theme byte-identical without edits', () => {
    const original = buildThemeXml({ major: 'Arial', minor: 'Calibri' }, {})
    expect(editedThemeXml(original, {})).toBe(original)
  })
})
