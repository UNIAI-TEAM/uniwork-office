import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import {
  extractDocumentImageSources,
  resolveSafeRelativeImagePath,
  scanCssUrls,
} from './asset-lifecycle'
import { decodeHtmlImageSource } from '@genoffice/electron-utils/asset-markup'
import { inspectHtmlAssets } from '../shared/html-asset-references'
import { ASSET_SNIFF_BYTES, sniffBinaryAssetMime } from './asset-mime'

/**
 * Single-file HTML export: a copy of the document with every local image
 * reference (img src and CSS url()) inlined as a data URL, so the exported
 * file opens anywhere without the sibling assets/ folder. The working
 * document is never rewritten — inlining happens only at export time (a
 * saved document deliberately keeps images in assets/: megabyte base64
 * lines make the source and AI edits fragile).
 */
export interface SingleFileHtmlResult {
  html: string
  /** references replaced with data URLs (occurrences, not unique sources) */
  inlined: number
  /** local-looking references that could not be resolved and were left as-is */
  skipped: string[]
}

/**
 * Suggested base name for the export. The working file is `<name>.html`, and
 * the save dialog anchors a bare name in the last-used folder — usually the
 * document's own — so the plain name would land on the open document and be
 * refused. A re-export of an exported copy does not stack suffixes.
 */
export function singleFileExportBaseName(name: string): string {
  return `${name.replace(/\.single$/i, '')}.single`
}

/** a reference the browser resolves elsewhere: any scheme (http:, data:, …) or scheme-relative */
function isExternalRef(source: string): boolean {
  return /^[a-z][a-z0-9+.-]*:/i.test(source) || source.startsWith('//')
}

async function readAsDataUrl(documentPath: string, source: string): Promise<string | null> {
  const target = await resolveSafeRelativeImagePath(documentPath, source)
  if (!target) return null
  let bytes: Buffer
  try {
    bytes = await readFile(target)
  } catch {
    return null
  }
  // content decides the type; SVG is text and has no binary signature
  const mime =
    sniffBinaryAssetMime(bytes.subarray(0, ASSET_SNIFF_BYTES)) ??
    (extname(target).toLowerCase() === '.svg' ? 'image/svg+xml' : null)
  if (!mime?.startsWith('image/')) return null
  return `data:${mime};base64,${bytes.toString('base64')}`
}

export async function inlineImagesForSingleFile(
  text: string,
  documentPath: string | null,
): Promise<SingleFileHtmlResult> {
  // an unsaved document has no assets/ to resolve against — its images are already data URLs
  if (!documentPath) return { html: text, inlined: 0, skipped: [] }
  const document = inspectHtmlAssets(text, false)
  const candidates = new Set(document.sources.filter((source) => source && !isExternalRef(source)))
  const dataBySource = new Map<string, string>()
  const skipped = new Set<string>()
  for (const source of candidates) {
    const data = await readAsDataUrl(documentPath, source)
    if (data) dataBySource.set(source, data)
    else skipped.add(source)
  }
  // Pictures a script writes stay as they are; name them so the export says what is missing.
  const handlers = text.match(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*')/gi) ?? []
  const scripts = [
    ...(text.match(/<script\b[\s\S]*?<\/script/gi) ?? []),
    ...handlers.map((handler) => decodeHtmlImageSource(handler).source),
  ].join('\n')
  for (const source of extractDocumentImageSources(scripts)) {
    if (source && !isExternalRef(source)) skipped.add(source)
  }
  for (const { source } of scanCssUrls(scripts)) {
    // url(...) in a script can also be a plain function call: only a real file counts
    if (await resolveSafeRelativeImagePath(documentPath, source)) skipped.add(source)
  }
  if (dataBySource.size === 0) return { html: text, inlined: 0, skipped: [...skipped] }
  return {
    html: document.rewrite(dataBySource),
    inlined: document.sources.filter((s) => dataBySource.has(s)).length,
    skipped: [...skipped],
  }
}
