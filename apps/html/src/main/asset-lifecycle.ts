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
  extractHtmlAssetReferences,
  scanCssUrls,
  type CssUrlMatch,
} from '@genoffice/electron-utils/asset-markup'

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
} = createAssetLifecycle({ format: 'html', atomicWriteFile })
