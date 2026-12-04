import { rewriteHtmlAssets } from '../../shared/html-asset-references'

export interface ImageRewrite {
  from: string
  to: string
}

export interface ImageRewriteAdoption {
  savedText: string
  liveText: string
}

export { rewriteHtmlAssets as rewriteDocumentImageSources } from '../../shared/html-asset-references'

export function adoptImageRewrites(
  textAtSave: string,
  liveText: string,
  rewrites: readonly ImageRewrite[] | undefined,
): ImageRewriteAdoption {
  const bySource = new Map((rewrites ?? []).map(({ from, to }) => [from, to]))
  return {
    savedText: rewriteHtmlAssets(textAtSave, bySource),
    liveText: rewriteHtmlAssets(liveText, bySource),
  }
}
