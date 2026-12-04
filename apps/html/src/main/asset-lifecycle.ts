import { inspectHtmlAssets } from '../shared/html-asset-references'
import {
  createAssetLifecycle,
  resolveSafeRelativeImagePath as resolveImage,
} from '@genoffice/electron-utils/owned-assets'
import { atomicWriteFile } from './atomic-write'

export {
  ASSET_MANIFEST_FILENAME,
  isInDocDir,
  type AssetRewrite,
  type OwnedAssetRecord,
  type OwnedAssetManifest,
  type PreparedSaveAsAssets,
  type ReconcileResult,
} from '@genoffice/electron-utils/owned-assets'

export {
  extractMarkdownImageSources as extractHtmlImageSources,
  rewriteMarkdownImageSources as rewriteHtmlImageSources,
  extractDocumentImageSources,
  rewriteDocumentImageSources,
  scanCssUrls,
  type CssUrlMatch,
} from '@genoffice/electron-utils/asset-markup'

export function extractHtmlAssetReferences(text: string): string[] {
  return [...new Set(inspectHtmlAssets(text).sources)]
}

export function resolveSafeRelativeImagePath(documentPath: string, source: string) {
  return resolveImage(documentPath, source)
}

export const {
  copyImageIntoOwnedAssets,
  writeImageIntoOwnedAssets,
  readOwnedAssetManifest,
  prepareAssetsForSaveAs,
  rollbackPreparedSaveAsAssets,
  pendingOwnedAssetsForDocument,
  discardPendingOwnedAssets,
  resolveSourcePendingAfterSaveAs,
  reconcileOwnedAssets,
  renameOwnedAssetDocument,
} = createAssetLifecycle({
  format: 'html',
  atomicWriteFile,
  inspect: inspectHtmlAssets,
  // These characters can terminate a CSS URL or an HTML attribute. Encode them in the URL only;
  // the file on disk keeps its original name, including international characters.
  assetUrl: (name) =>
    'assets/' + name.replace(/['()&]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()),
})
