import { decodeXlsxEscapes, decodeXmlText } from './xlsx-escapes'

/// Mirrors the sidecar: raw CRLF folds first so `_x000D_` + LF (Excel's CR LF)
/// ends up as one line break.
export function decodeCellText(input: string): string {
  const text = decodeXmlText(input).replace(/\r\n?/g, '\n')
  return decodeXlsxEscapes(text).replace(/\r\n?/g, '\n')
}

export function parseSharedStringsXml(xml: string): string[] {
  return Array.from(xml.matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g), (entry) =>
    displayedString(entry[1] ?? ''),
  )
}

/** Plain and rich strings share visible text runs; rPh holds a separate pronunciation guide. */
export function displayedString(body: string): string {
  let text = ''
  for (const match of body.matchAll(
    /<rPh\b[^>]*?(?:\/>|>[\s\S]*?<\/rPh>)|<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g,
  )) {
    if (match[1]) text += decodeCellText(match[1])
  }
  return text
}
