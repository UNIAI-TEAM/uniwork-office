import { parse, type DefaultTreeAdapterTypes as T } from 'parse5'
import {
  decodeHtmlImageSource,
  encodeHtmlAttributeReplacement,
  scanCssAssetValues,
  markdownAssetDestinations,
} from '@genoffice/electron-utils/asset-markup'

interface ImageSourceRange {
  start: number
  end: number
  source: string
  quote?: '"' | "'" | null
}
function isElement(node: T.Node): node is T.Element {
  return 'tagName' in node && typeof node.tagName === 'string'
}

function attributeRange(
  html: string,
  element: T.Element,
  key: 'src' | 'style',
): ImageSourceRange | null {
  const attributes = element.attrs.filter((attribute) => attribute.name.toLowerCase() === key)
  const location = element.sourceCodeLocation?.attrs?.[key]
  if (attributes.length !== 1 || !location) return null
  const raw = html.slice(location.startOffset, location.endOffset)
  const equals = raw.indexOf('=')
  if (equals < 0) return null
  let cursor = equals + 1
  while (/\s/.test(raw[cursor] ?? '')) cursor += 1
  if (cursor >= raw.length) return null
  const quote = raw[cursor] === '"' ? '"' : raw[cursor] === "'" ? "'" : null
  let start: number
  let end: number
  if (quote) {
    start = cursor + 1
    end = raw.indexOf(quote, start)
    if (end < 0) return null
  } else {
    start = cursor
    end = cursor
    while (end < raw.length) {
      const character = raw[end]!
      if (
        /\s/.test(character) ||
        character === '>' ||
        (character === '/' && raw[end + 1] === '>')
      ) {
        break
      }
      end += 1
    }
    if (start === end) return null
  }
  return {
    start: location.startOffset + start,
    end: location.startOffset + end,
    source: attributes[0]!.value,
    quote,
  }
}

/** Locate source values in the original HTML. Editing these ranges preserves the rest of the file. */
function resourceRanges(html: string, legacy: boolean): ImageSourceRange[] {
  const ranges: ImageSourceRange[] = []
  // Without scripting, the pictures of a noscript fallback are elements too.
  const document = parse(html, { sourceCodeLocationInfo: true, scriptingEnabled: false })
  const addCss = (start: number, end: number, attribute?: ImageSourceRange) => {
    for (const m of scanCssAssetValues(html.slice(start, end))) {
      const source = attribute
        ? decodeHtmlImageSource(m.source)
        : { source: m.source, ambiguous: false }
      if (!source.ambiguous)
        ranges.push({
          ...m,
          source: source.source,
          start: start + m.start,
          end: start + m.end,
          ...(attribute ? { quote: attribute.quote } : {}),
        })
    }
  }
  const visit = (node: T.Node, renderedText: boolean) => {
    if (isElement(node)) {
      if (node.tagName === 'img') {
        const img = attributeRange(html, node, 'src')
        if (img) ranges.push(img)
      }
      const style = node.sourceCodeLocation?.attrs?.style && attributeRange(html, node, 'style')
      if (style) addCss(style.start, style.end, style)
      if (node.tagName === 'style') {
        for (const child of node.childNodes) {
          const loc = child.sourceCodeLocation
          if (child.nodeName === '#text' && loc) addCss(loc.startOffset, loc.endOffset)
        }
        return
      }
      if (node.tagName === 'template') {
        visit((node as T.Template).content, false)
        return
      }
      if (['script', 'textarea', 'title', 'noscript', 'pre', 'code'].includes(node.tagName))
        renderedText = false
    }
    if (legacy && renderedText && node.nodeName === '#text') {
      const loc = node.sourceCodeLocation
      if (loc) {
        const text = html.slice(loc.startOffset, loc.endOffset)
        if (text.includes('!['))
          for (const m of markdownAssetDestinations(text)) {
            ranges.push({
              start: loc.startOffset + m.start,
              end: loc.startOffset + m.end,
              source: m.source,
            })
          }
      }
    }
    if ('childNodes' in node) for (const child of node.childNodes) visit(child, renderedText)
  }
  visit(document, true)
  return ranges.sort((a, b) => a.start - b.start)
}

export function inspectHtmlAssets(html: string, legacy = true) {
  const ranges = /<img[\s/>]|style\s*=|url\s*\(|!\[/i.test(html) ? resourceRanges(html, legacy) : []
  return {
    sources: ranges.map((r) => r.source),
    rewrite: (rewrites: ReadonlyMap<string, string>) => {
      if (!rewrites.size) return html
      let cursor = 0
      const pieces: string[] = []
      for (const range of ranges) {
        const value = rewrites.get(range.source)
        if (value === undefined || value === range.source || range.start < cursor) continue
        pieces.push(
          html.slice(cursor, range.start),
          range.quote === undefined ? value : encodeHtmlAttributeReplacement(value, range.quote),
        )
        cursor = range.end
      }
      if (!cursor) return html
      pieces.push(html.slice(cursor))
      return pieces.join('')
    },
  }
}

export function rewriteHtmlAssets(html: string, rewrites: ReadonlyMap<string, string>) {
  return rewrites.size ? inspectHtmlAssets(html).rewrite(rewrites) : html
}
