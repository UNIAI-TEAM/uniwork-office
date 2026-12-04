import { loadDocxZip } from './zip-load'
import { parseStyles } from './parse-styles'
import {
  mergeDefaultFontsXml,
  upsertStyleXml,
  type DefaultFonts,
  type StyleUpsert,
} from './style-upsert'
import type { ParsedDoc } from './types'
import { readThemeFormat, THEME_PART_PATH, type ThemeFormat } from './theme'

/** Resolve live style inheritance without reparsing the document body or its media. */
export async function previewFontSettings(
  parsed: ParsedDoc,
  upserts: StyleUpsert[],
  defaults?: DefaultFonts,
) {
  const zip = await loadDocxZip(parsed.internal.originalBytes)
  let xml =
    (await zip.file('word/styles.xml')?.async('string')) ??
    '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"></w:styles>'
  for (const up of upserts) xml = upsertStyleXml(xml, up)
  if (defaults) xml = mergeDefaultFontsXml(xml, defaults)
  zip.file('word/styles.xml', xml)
  return parseStyles(zip, parsed.themeColors, parsed.themeFonts)
}

/** Read the document's own theme effects through the ordinary DOCX load gate. */
export async function readDocxThemeFormat(bytes: Uint8Array): Promise<ThemeFormat | null> {
  const zip = await loadDocxZip(bytes)
  const xml = await zip.file(THEME_PART_PATH)?.async('string')
  return xml ? readThemeFormat(xml) : null
}
