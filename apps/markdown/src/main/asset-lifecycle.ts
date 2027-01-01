import { createHash } from 'node:crypto'
import { lstat, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, relative, resolve } from 'node:path'
import {
  createAssetLifecycle,
  documentKey,
  errorCode,
  isInDocDir,
  isSafeAssetName,
  manifestPathFor,
  mergeOwnedRecord,
  sha256File,
  withManifestLock,
  type ReconcileResult,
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
  extractMarkdownImageSources,
  rewriteMarkdownImageSources,
} from '@genoffice/electron-utils/asset-markup'
import { resolveSafeRelativeImagePath } from '@genoffice/electron-utils/owned-assets'

export { resolveSafeRelativeImagePath }

/** The picture types an AI run can save (renderer/ai/tools.ts sniffImageExt), and nothing else. */
const AI_RUN_IMAGE_EXTS = new Set(['png', 'jpg', 'gif'])

/**
 * Names this document's discards dropped (manifest path -> document -> names). A redo may only
 * put back a file this window's own undo discarded: a name that never left this document's
 * pending set is refused. The memory lives with the process, like the renderer's kept bytes, so
 * a restart has nothing to restore anyway.
 */
const discardedAssetNames = new Map<string, Map<string, Set<string>>>()

function discardedAssetNamesFor(documentPath: string): Set<string> {
  const manifestKey = manifestPathFor(documentPath)
  let byDocument = discardedAssetNames.get(manifestKey)
  if (!byDocument) {
    byDocument = new Map()
    discardedAssetNames.set(manifestKey, byDocument)
  }
  const document = documentKey(documentPath)
  let names = byDocument.get(document)
  if (!names) {
    names = new Set()
    byDocument.set(document, names)
  }
  return names
}

function rememberDiscardedAssetNames(documentPath: string, names: Iterable<string>): void {
  const discarded = discardedAssetNamesFor(documentPath)
  for (const name of names) discarded.add(name)
}

function carryDiscardedAssetNames(oldDocumentPath: string, newDocumentPath: string): void {
  const byDocument = discardedAssetNames.get(manifestPathFor(oldDocumentPath))
  const names = byDocument?.get(documentKey(oldDocumentPath))
  if (!byDocument || !names || names.size === 0) return
  byDocument.delete(documentKey(oldDocumentPath))
  rememberDiscardedAssetNames(newDocumentPath, names)
}

/**
 * The realpath of an image target served from the vault wiki root — the same
 * root {@link resolveWikiLinks} walks (no second definition), so a cross-folder
 * picture embed `![[attachments/x.png]]` that resolves also renders. A target
 * must sit under the root lexically and after realpath resolution (a symlink
 * out of the vault is refused); `null` = refuse the serve.
 */
export async function resolveSafeVaultImagePath(
  root: string,
  target: string,
): Promise<string | null> {
  const vaultRoot = resolve(root)
  if (!isInDocDir(target, vaultRoot)) return null
  try {
    const [realRoot, realCandidate, info] = await Promise.all([
      realpath(vaultRoot),
      realpath(target),
      stat(target),
    ])
    if (!info.isFile() || !isInDocDir(realCandidate, realRoot)) return null
    return realCandidate
  } catch {
    return null
  }
}

/**
 * Whether the vault-root picture rule may apply at all. The md-asset protocol cannot tell
 * which window asked, so one bound UniWork working copy among the open documents turns the
 * rule off for every request: a document the user did not author must never show pictures
 * from the local notes folder, and only the own-directory rule serves it.
 */
export function vaultRootServesPictures(
  openDocs: Iterable<string>,
  isBound: (path: string) => boolean,
): boolean {
  for (const doc of openDocs) if (isBound(doc)) return false
  return true
}

/**
 * The user rolled back an AI run: drop the pending files that run saved, by name. Only names that
 * are still pending for this document go; a file the user inserted or one already saved with the
 * document is not in `names` or no longer pending, so it stays. Anything that is not a plain file
 * name is ignored — including a leading-dot name, which `restoreOwnedAssetFiles` refuses, so a
 * name a redo could never put back is never deleted by that same run's own roll back.
 */
export async function discardPendingOwnedAssetNames(
  documentPath: string,
  names: readonly string[],
): Promise<ReconcileResult> {
  const plain = names.filter(
    (name) =>
      name !== '' && name === basename(name) && !name.includes('\0') && !name.startsWith('.'),
  )
  if (plain.length === 0) return { deleted: [], preserved: [], errors: [] }
  return resolvePendingOwnedAssets(documentPath, plain)
}

/**
 * Redo of an AI run whose pictures an undo discarded: put each file back under the very name the
 * run's markup points at. A file that is still there with the same bytes counts as restored; a
 * different file under that name is never touched (the redo then stays refused). Restored files
 * are pending again, so a later undo or Roll back can drop them like the first time.
 *
 * Only this window's own assets are accepted (a name its discard dropped, or one the manifest
 * still owns) and only the picture types an AI run can save, so a stray renderer cannot make the
 * app adopt a file it never created. The whole call — every name it carries — runs inside the
 * manifest lock the discard holds for its whole body: an undo's discard that is still running is
 * either finished first (the file then really comes back) or still holding the lock (this restore
 * waits). Taking the lock per name would let a discard land between two names of one call, delete
 * a picture it had already put back, and still be answered with that name in `restored`.
 */
export async function restoreOwnedAssetFiles(
  documentPath: string,
  files: ReadonlyArray<{ name: string; base64: string }>,
): Promise<{ restored: string[]; errors: string[] }> {
  const result = { restored: [] as string[], errors: [] as string[] }
  try {
    await withManifestLock(documentPath, async () => {
      for (const { name, base64 } of files) {
        if (!isSafeAssetName(name) || name.startsWith('.')) {
          result.errors.push(`${name}: not a plain file name`)
          continue
        }
        if (!AI_RUN_IMAGE_EXTS.has(extname(name).slice(1).toLowerCase())) {
          result.errors.push(`${name}: not a picture an AI run can save`)
          continue
        }
        try {
          const bytes = Buffer.from(base64, 'base64')
          const sha256 = createHash('sha256').update(bytes).digest('hex')
          const manifest = await readManifestUnlocked(documentPath)
          const own =
            discardedAssetNamesFor(documentPath).has(name) ||
            manifest.files.some((file) => file.name === name)
          if (!own) throw new Error('not a file this document discarded or owns')
          const assetsDir = await ensureAssetsDir(documentPath)
          const target = join(assetsDir, name)
          let created = false
          try {
            await writeFile(target, bytes, { flag: 'wx' })
            created = true
          } catch (error) {
            if (errorCode(error) !== 'EEXIST') throw error
            const info = await lstat(target)
            if (!info.isFile() || info.isSymbolicLink()) {
              throw new Error('not a plain file', { cause: error })
            }
            if ((await sha256File(target)) !== sha256) {
              throw new Error('a different file has this name', { cause: error })
            }
          }
          try {
            mergeOwnedRecord(manifest, documentPath, { name, sha256 })
            await writeManifestUnlocked(documentPath, manifest)
          } catch (error) {
            // a file this call created must not stay behind with no record owning it
            if (created) await rm(target, { force: true }).catch(() => {})
            throw error
          }
          result.restored.push(name)
        } catch (error) {
          result.errors.push(`${name}: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
    })
  } catch (error) {
    // only a name already handled above can throw inside the lock, so this keeps `restored`
    // honest about what was written and still resolves rather than rejecting the IPC call
    result.errors.push(error instanceof Error ? error.message : String(error))
  }
  return result
}

const lifecycle = createAssetLifecycle({
  format: 'markdown',
  atomicWriteFile,
  onDiscard: rememberDiscardedAssetNames,
  onRename: carryDiscardedAssetNames,
})
const { ensureAssetsDir, readManifestUnlocked, writeManifestUnlocked, resolvePendingOwnedAssets } =
  lifecycle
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
} = lifecycle

/**
 * The file a picture path may be read from: inside an open document's folder,
 * or in the vault. The canvas and the DOCX export share this one check, so
 * the export embeds exactly the pictures the canvas shows.
 */
export async function resolveServedImagePath(
  target: string,
  documents: Iterable<string>,
  vaultRoot: string | null,
): Promise<string | null> {
  for (const doc of documents) {
    const dir = resolve(dirname(doc))
    // isInDocDir handles filesystem-root docs ("/", "C:\") whose dir
    // already ends in a separator — dir + sep would 403 every sibling.
    if (!isInDocDir(target, dir)) continue
    const safe = await resolveSafeRelativeImagePath(doc, relative(dir, target), { decoded: true })
    if (safe) return safe
  }
  // a cross-folder embed resolves through the vault root the wiki resolver
  // walks, so the picture next to the note (vault attachments/ from a
  // nested note, the Obsidian layout) renders too: the same root decides,
  // realpath-resolved so a symlink escape is refused
  return vaultRoot === null ? null : resolveSafeVaultImagePath(vaultRoot, target)
}
