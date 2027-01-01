import { lstat, readFile, readdir, rm, stat } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { parseFragment } from 'parse5'
import type { atomicWriteFile as writeAtomic } from './atomic-write'
import { copyFileExclusive } from './copy-file'
import {
  extractDocumentImageSources,
  inspectMarkdownImages,
  siblingImageSources,
} from './asset-markup'
import {
  assetsDirFor,
  createManifestStore,
  documentKey,
  errorCode,
  nameWithSuffix,
  ownedNameForSource,
  resolveSafeRelativeImagePath,
  sanitizeAssetName,
  sha256File,
  withManifestLock,
  type OwnedAssetRecord,
  type OwnedAssetManifest,
  type PreparedSaveAsAssets,
  type ReconcileResult,
} from './asset-manifest'
export {
  ASSET_MANIFEST_FILENAME,
  documentKey,
  errorCode,
  isSafeAssetName,
  isInDocDir,
  manifestPathFor,
  mergeOwnedRecord,
  resolveSafeRelativeImagePath,
  sha256File,
  withManifestLock,
  type OwnedAssetRecord,
  type OwnedAssetManifest,
  type AssetRewrite,
  type PreparedSaveAsAssets,
  type ReconcileResult,
} from './asset-manifest'

interface AssetOptions {
  format: 'html' | 'markdown'
  inspect?: typeof inspectMarkdownImages
  assetUrl?: (name: string) => string
  atomicWriteFile: typeof writeAtomic
  onDiscard?: (documentPath: string, names: Iterable<string>) => void
  onRename?: (oldDocumentPath: string, newDocumentPath: string) => void
}

function keepReferences(manifest: OwnedAssetManifest, keep: (name: string) => boolean): void {
  for (const byDocument of [manifest.documents, manifest.pending]) {
    for (const [document, names] of Object.entries(byDocument)) {
      const remaining = names.filter(keep)
      if (remaining.length) byDocument[document] = remaining
      else delete byDocument[document]
    }
  }
}

const IMAGE_FILE = /\.(png|jpe?g|gif|webp|bmp|svg|avif|ico|tiff?)$/i

const plain = (value: string) => value.normalize('NFC').toLowerCase()

/** A document's text as written and with its HTML, URL and script escapes decoded. */
function readableTexts(text: string): string[] {
  const characters = new Map<string, string>()
  const decoded = text
    .replace(/&(?:#x?[\da-f]+|[a-z][a-z\d]*);?=?/gi, (entity) => {
      let character = characters.get(entity)
      if (character === undefined) {
        // an attribute, where addresses stand, reads "&copycat" as plain text
        const [node] = parseFragment(`<a href="${entity}">`).childNodes
        character = (node && 'attrs' in node && node.attrs[0]?.value) || entity
        characters.set(entity, character)
      }
      return character
    })
    .replace(/(?:%[0-9a-f]{2})+/gi, (escaped) => {
      try {
        return decodeURIComponent(escaped)
      } catch {
        return escaped
      }
    })
    .replace(/\\/g, '')
    .replace(/\/(?:\.?\/)+/g, '/')
  return [plain(text), plain(decoded)]
}

const OUTSIDE_ADDRESS = /(?:[a-z][a-z\d+.-]*:)?\/\/[^\s"'<>()]+/gi

/** The text points at this file of the document's own assets folder, or embeds it by name. */
function showsFile(text: string, name: string): boolean {
  if (text.includes(`[[${name}`)) return true
  const address = `assets/${name}`
  for (let at = text.indexOf(address); at >= 0; at = text.indexOf(address, at + 1)) {
    const before = text.slice(Math.max(0, at - 3), at).replace(/\.\/$/, '')
    if (!/[\p{L}\p{N}_./-]$/u.test(before)) return true
  }
  return false
}

/** The name stands by itself: "data.png" does not name "a.png". */
function standsAlone(text: string, name: string): boolean {
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
    const around = [text[at - 1] ?? '', text[at + name.length] ?? '']
    if (!around.some((character) => /[\p{L}\p{N}_-]/u.test(character))) return true
  }
  return false
}

/**
 * Owned files whose name occurs anywhere in a document. Deleting a picture cannot be undone, so
 * cleanup keeps it for any mention: srcset, a link, a comment, a script string, a wiki embed.
 */
function mentionedAssets(text: string, ownedNames: ReadonlySet<string>): string[] {
  if (ownedNames.size === 0) return []
  const written = readableTexts(text)
  return [...ownedNames].filter((name) => written.some((value) => value.includes(plain(name))))
}

async function siblingReferences(
  documentPath: string,
  ownedNames: ReadonlySet<string>,
  includeCurrent = false,
): Promise<Set<string>> {
  const references = new Set<string>()
  if (ownedNames.size === 0) return references
  const documentDir = dirname(resolve(documentPath))
  const currentKey = documentKey(documentPath)
  try {
    for (const entry of await readdir(documentDir, { withFileTypes: true })) {
      if (
        !entry.isFile() ||
        (!includeCurrent && entry.name === currentKey) ||
        !/\.(?:html?|md|markdown)$/i.test(entry.name)
      ) {
        continue
      }
      const path = join(documentDir, entry.name)
      try {
        const info = await stat(path)
        // Refuse to load an unexpectedly huge sibling just for GC. Preserving
        // all candidates is the safe fallback when its references are unknown.
        if (info.size > 16 * 1024 * 1024) return new Set(ownedNames)
        const text = await readFile(path, 'utf8')
        const sources = siblingImageSources(text, /\.html?$/i.test(entry.name))
        if (!sources) return new Set(ownedNames)
        for (const source of sources) {
          const name = ownedNameForSource(source)
          if (name && ownedNames.has(name)) references.add(name)
        }
        for (const name of mentionedAssets(text, ownedNames)) references.add(name)
        if (references.size === ownedNames.size) return references
      } catch {
        return new Set(ownedNames)
      }
    }
  } catch {
    return new Set(ownedNames)
  }
  return references
}

const rememberedHashes = new Map<string, { mtimeMs: number; size: number; sha256: string }>()

/**
 * The hash of a file, read again only when its time or size changed. For deciding which records
 * are still ours; whatever deletes a file hashes it afresh.
 */
async function rememberedSha256(path: string, mtimeMs: number, size: number): Promise<string> {
  const known = rememberedHashes.get(path)
  if (known && known.mtimeMs === mtimeMs && known.size === size) return known.sha256
  const sha256 = await sha256File(path)
  if (rememberedHashes.size >= 2048) rememberedHashes.clear()
  rememberedHashes.set(path, { mtimeMs, size, sha256 })
  return sha256
}

export function createAssetLifecycle({
  format,
  atomicWriteFile,
  onDiscard,
  onRename,
  inspect = inspectMarkdownImages,
  assetUrl = (name) => `assets/${name}`,
}: AssetOptions) {
  const store = createManifestStore(format, atomicWriteFile)
  const { ensureAssetsDir, existingAssetsDir, readManifestUnlocked, writeManifestUnlocked } = store
  async function removeCreatedRecords(
    documentPath: string,
    created: readonly OwnedAssetRecord[],
  ): Promise<void> {
    if (created.length === 0) return
    await withManifestLock(documentPath, async () => {
      const manifest = await readManifestUnlocked(documentPath)
      const createdNames = new Set(created.map((record) => record.name))
      const key = documentKey(documentPath)
      manifest.pending[key] = (manifest.pending[key] ?? []).filter(
        (name) => !createdNames.has(name),
      )
      if (manifest.pending[key]!.length === 0) delete manifest.pending[key]
      const referenced = new Set([
        ...Object.values(manifest.documents).flat(),
        ...Object.values(manifest.pending).flat(),
      ])
      for (const name of await siblingReferences(documentPath, createdNames, true)) {
        referenced.add(name)
      }
      const ownedHashes = new Map(manifest.files.map(({ name, sha256 }) => [name, sha256]))
      const removeNames = new Set<string>()
      for (const record of created) {
        if (referenced.has(record.name)) continue
        if (ownedHashes.get(record.name) !== record.sha256) continue
        const path = join(assetsDirFor(documentPath), record.name)
        try {
          const info = await lstat(path)
          if (
            !info.isFile() ||
            info.isSymbolicLink() ||
            (await sha256File(path)) !== record.sha256
          ) {
            continue
          }
          await rm(path)
          removeNames.add(record.name)
        } catch (error) {
          if (errorCode(error) === 'ENOENT') removeNames.add(record.name)
        }
      }
      manifest.files = manifest.files.filter((file) => !removeNames.has(file.name))
      keepReferences(manifest, (name) => !removeNames.has(name))
      await writeManifestUnlocked(documentPath, manifest)
    })
  }

  async function prepareAssetsForSaveAs(
    sourceDocumentPath: string,
    targetDocumentPath: string,
    text: string,
    imageSources: readonly string[],
  ): Promise<PreparedSaveAsAssets> {
    const doc = inspect(text)
    const allImageSources = [...imageSources]
    const knownSources = new Set(allImageSources)
    for (const source of doc.sources) {
      if (knownSources.has(source)) continue
      knownSources.add(source)
      allImageSources.push(source)
    }
    if (resolve(dirname(sourceDocumentPath)) === resolve(dirname(targetDocumentPath))) {
      return {
        targetDocumentPath,
        text,
        imageSources: allImageSources,
        rewrites: [],
        created: [],
      }
    }

    let rewritten = text
    const unresolved: string[] = []
    const sourceManifest = await store.readOwnedAssetManifest(sourceDocumentPath).catch(() => null)
    const ownedNames = new Set(sourceManifest?.files.map((file) => file.name) ?? [])
    // A document from elsewhere has pictures beside it that no manifest lists.
    const beside = await readdir(assetsDirFor(sourceDocumentPath)).catch(() => [])
    const candidates = new Set([...ownedNames, ...beside.filter((name) => IMAGE_FILE.test(name))])
    if (format === 'html') {
      for (const source of extractDocumentImageSources(text)) {
        const name = ownedNameForSource(source)
        if (name) candidates.add(name)
      }
    }
    const created: OwnedAssetRecord[] = []
    const rewrites = new Map<string, string>()
    const targetAssetsDir = await ensureAssetsDir(targetDocumentPath)
    try {
      await withManifestLock(targetDocumentPath, async () => {
        const manifest = await readManifestUnlocked(targetDocumentPath)
        const reservedNames = new Set(manifest.files.map((file) => file.name))
        const copiedByRealPath = new Map<string, string>()
        for (const source of allImageSources) {
          if (rewrites.has(source)) continue
          const safeSource = await resolveSafeRelativeImagePath(sourceDocumentPath, source)
          if (!safeSource) continue
          const alreadyCopied = copiedByRealPath.get(safeSource)
          if (alreadyCopied) {
            rewrites.set(source, alreadyCopied)
            continue
          }

          const base = sanitizeAssetName(basename(safeSource))
          let copied: OwnedAssetRecord | null = null
          for (let suffix = 0; suffix < 100_000; suffix++) {
            const name = nameWithSuffix(base, suffix)
            if (reservedNames.has(name)) continue
            const target = join(targetAssetsDir, name)
            try {
              await copyFileExclusive(safeSource, target)
              copied = { name, sha256: await sha256File(target) }
              break
            } catch (error) {
              if (errorCode(error) === 'EEXIST') continue
              throw error
            }
          }
          if (!copied) throw new Error(`${format} asset name space exhausted`)
          created.push(copied)
          manifest.files.push(copied)
          reservedNames.add(copied.name)
          const authored = assetUrl(copied.name)
          copiedByRealPath.set(safeSource, authored)
          rewrites.set(source, authored)
        }
        if (rewrites.size) {
          rewritten = doc.rewrite(rewrites)
          const rewrittenDestinations = new Set(inspect(rewritten).sources)
          for (const destination of rewrites.values()) {
            if (!rewrittenDestinations.has(destination)) {
              throw new Error(
                `could not safely rewrite a ${format === 'html' ? 'HTML' : 'Markdown'} image during Save As`,
              )
            }
          }
        }
        // A srcset, link or script string keeps its text, so its picture needs the same name.
        const kept = doc
          .rewrite(new Map([...rewrites.keys()].map((source) => [source, 'rewritten'])))
          .replace(OUTSIDE_ADDRESS, '')
        const written = readableTexts(kept)
        for (const name of mentionedAssets(kept, candidates)) {
          const shown = written.some((value) => showsFile(value, plain(name)))
          if (!shown && !ownedNames.has(name)) continue
          if (!shown && !written.some((value) => standsAlone(value, plain(name)))) {
            unresolved.push(name)
            continue
          }
          const source = await resolveSafeRelativeImagePath(sourceDocumentPath, `assets/${name}`, {
            decoded: true,
          })
          if (!source) continue
          const target = join(targetAssetsDir, name)
          try {
            await copyFileExclusive(source, target)
          } catch (error) {
            if (errorCode(error) !== 'EEXIST') throw error
            if ((await sha256File(source)) === (await sha256File(target))) continue
            if (shown) {
              throw new Error(
                `the folder already has another picture named ${name}; save the copy in a different folder`,
                { cause: error },
              )
            }
            unresolved.push(name)
            continue
          }
          const record = { name, sha256: await sha256File(target) }
          created.push(record)
          manifest.files = manifest.files.filter((file) => file.name !== name)
          manifest.files.push(record)
        }
        if (created.length) {
          const key = documentKey(targetDocumentPath)
          manifest.pending[key] = [
            ...new Set([...(manifest.pending[key] ?? []), ...created.map((file) => file.name)]),
          ].sort()
        }
        await writeManifestUnlocked(targetDocumentPath, manifest)
      })
    } catch (error) {
      for (const record of created) {
        await rm(join(targetAssetsDir, record.name), { force: true }).catch(() => {})
      }
      throw error
    }

    const rewriteList = [...rewrites].map(([from, to]) => ({ from, to }))
    return {
      targetDocumentPath,
      text: rewritten,
      imageSources: allImageSources.map((source) => rewrites.get(source) ?? source),
      rewrites: rewriteList,
      created,
      ...(unresolved.length ? { unresolved } : {}),
    }
  }

  async function rollbackPreparedSaveAsAssets(plan: PreparedSaveAsAssets): Promise<void> {
    await removeCreatedRecords(plan.targetDocumentPath, plan.created)
  }

  async function pendingOwnedAssetsForDocument(documentPath: string): Promise<string[]> {
    try {
      return await withManifestLock(documentPath, async () => {
        const manifest = await readManifestUnlocked(documentPath)
        return [...(manifest.pending[documentKey(documentPath)] ?? [])]
      })
    } catch {
      return []
    }
  }

  async function resolvePendingOwnedAssets(
    documentPath: string,
    pendingAtOperationStart?: readonly string[],
  ): Promise<ReconcileResult> {
    const result: ReconcileResult = { deleted: [], preserved: [], errors: [] }
    try {
      return await withManifestLock(documentPath, async () => {
        const manifest = await readManifestUnlocked(documentPath)
        const key = documentKey(documentPath)
        const currentPending = manifest.pending[key] ?? []
        const requested = new Set(pendingAtOperationStart ?? currentPending)
        const pendingNames = new Set(currentPending.filter((name) => requested.has(name)))
        if (pendingNames.size === 0) return result
        manifest.pending[key] = currentPending.filter((name) => !pendingNames.has(name))
        if (manifest.pending[key]!.length === 0) delete manifest.pending[key]

        const assetsDir = await existingAssetsDir(documentPath)
        if (!assetsDir) return result
        const recordsByName = new Map(manifest.files.map((record) => [record.name, record]))
        const ownedNames = new Set(recordsByName.keys())
        const referenced = new Set([
          ...Object.values(manifest.documents).flat(),
          ...Object.values(manifest.pending).flat(),
        ])
        for (const name of await siblingReferences(documentPath, ownedNames, true)) {
          referenced.add(name)
        }

        const relinquished = new Set<string>()
        for (const name of pendingNames) {
          const record = recordsByName.get(name)
          if (!record) continue
          const path = join(assetsDir, name)
          try {
            const info = await lstat(path)
            if (
              !info.isFile() ||
              info.isSymbolicLink() ||
              (await sha256File(path)) !== record.sha256
            ) {
              relinquished.add(name)
              result.preserved.push(name)
              continue
            }
            if (referenced.has(name)) {
              result.preserved.push(name)
              continue
            }
            await rm(path)
            relinquished.add(name)
            result.deleted.push(name)
          } catch (error) {
            if (errorCode(error) === 'ENOENT') {
              relinquished.add(name)
            } else {
              result.preserved.push(name)
              result.errors.push(
                `${name}: ${error instanceof Error ? error.message : String(error)}`,
              )
            }
          }
        }

        manifest.files = manifest.files.filter((record) => !relinquished.has(record.name))
        keepReferences(manifest, (name) => !relinquished.has(name))
        onDiscard?.(documentPath, pendingNames)
        await writeManifestUnlocked(documentPath, manifest)
        return result
      })
    } catch (error) {
      result.errors.push(error instanceof Error ? error.message : String(error))
      return result
    }
  }

  async function discardPendingOwnedAssets(documentPath: string): Promise<ReconcileResult> {
    return resolvePendingOwnedAssets(documentPath)
  }

  async function resolveSourcePendingAfterSaveAs(
    sourceDocumentPath: string,
    pendingAtSaveStart: readonly string[],
  ): Promise<ReconcileResult> {
    return resolvePendingOwnedAssets(sourceDocumentPath, pendingAtSaveStart)
  }

  async function reconcileOwnedAssets(
    documentPath: string,
    imageSources: readonly string[],
    options: { pendingNames?: readonly string[]; text?: string } = {},
  ): Promise<ReconcileResult> {
    const result: ReconcileResult = { deleted: [], preserved: [], errors: [] }
    try {
      return await withManifestLock(documentPath, async () => {
        const manifest = await readManifestUnlocked(documentPath)
        const key = documentKey(documentPath)
        // nothing owned and nothing noted for this document: no folder to look at, nothing to write
        if (!manifest.files.length && !manifest.documents[key] && !manifest.pending[key]) {
          return result
        }
        const assetsDir = await existingAssetsDir(documentPath)
        if (!assetsDir) return result
        const asRead = JSON.stringify(manifest)

        const validRecords: OwnedAssetRecord[] = []
        const relinquished = new Set<string>()
        for (const record of manifest.files) {
          const path = join(assetsDir, record.name)
          try {
            const info = await lstat(path)
            if (
              !info.isFile() ||
              info.isSymbolicLink() ||
              (await rememberedSha256(path, info.mtimeMs, info.size)) !== record.sha256
            ) {
              relinquished.add(record.name)
              result.preserved.push(record.name)
            } else {
              validRecords.push(record)
            }
          } catch (error) {
            if (errorCode(error) !== 'ENOENT') {
              relinquished.add(record.name)
              result.preserved.push(record.name)
              result.errors.push(
                `${record.name}: ${error instanceof Error ? error.message : String(error)}`,
              )
            }
          }
        }
        manifest.files = validRecords

        const ownedNames = new Set(validRecords.map((record) => record.name))
        keepReferences(manifest, (name) => ownedNames.has(name) && !relinquished.has(name))

        const currentReferences = new Set<string>()
        for (const source of imageSources) {
          const name = ownedNameForSource(source)
          if (name && ownedNames.has(name)) currentReferences.add(name)
        }
        for (const name of mentionedAssets(options.text ?? '', ownedNames)) {
          currentReferences.add(name)
        }
        if (currentReferences.size > 0) {
          manifest.documents[key] = [...currentReferences].sort()
        } else {
          delete manifest.documents[key]
        }
        const pendingToResolve = new Set(options.pendingNames ?? manifest.pending[key] ?? [])
        manifest.pending[key] = (manifest.pending[key] ?? []).filter(
          (name) => !pendingToResolve.has(name),
        )
        if (manifest.pending[key]!.length === 0) delete manifest.pending[key]

        const referenced = new Set([
          ...Object.values(manifest.documents).flat(),
          ...Object.values(manifest.pending).flat(),
        ])
        // the other documents of the folder only matter while something looks unused
        if (validRecords.some((record) => !referenced.has(record.name))) {
          for (const name of await siblingReferences(documentPath, ownedNames)) {
            referenced.add(name)
          }
        }
        const deleted = new Set<string>()
        for (const record of validRecords) {
          if (referenced.has(record.name)) continue
          const path = join(assetsDir, record.name)
          try {
            const info = await lstat(path)
            if (
              !info.isFile() ||
              info.isSymbolicLink() ||
              (await sha256File(path)) !== record.sha256
            ) {
              result.preserved.push(record.name)
              continue
            }
            await rm(path)
            rememberedHashes.delete(path)
            deleted.add(record.name)
            result.deleted.push(record.name)
          } catch (error) {
            if (errorCode(error) === 'ENOENT') {
              deleted.add(record.name)
            } else {
              result.errors.push(
                `${record.name}: ${error instanceof Error ? error.message : String(error)}`,
              )
            }
          }
        }
        manifest.files = manifest.files.filter((record) => !deleted.has(record.name))
        keepReferences(manifest, (name) => !deleted.has(name))
        if (JSON.stringify(manifest) !== asRead) {
          try {
            await writeManifestUnlocked(documentPath, manifest)
          } catch (error) {
            result.errors.push(error instanceof Error ? error.message : String(error))
          }
        }
        return result
      })
    } catch (error) {
      result.errors.push(error instanceof Error ? error.message : String(error))
      return result
    }
  }

  async function renameOwnedAssetDocument(
    oldDocumentPath: string,
    newDocumentPath: string,
  ): Promise<void> {
    if (resolve(dirname(oldDocumentPath)) !== resolve(dirname(newDocumentPath))) return
    const oldKey = documentKey(oldDocumentPath)
    const newKey = documentKey(newDocumentPath)
    // a redo after a rename still finds the names this document's discard dropped
    if (oldKey !== newKey) onRename?.(oldDocumentPath, newDocumentPath)
    await withManifestLock(newDocumentPath, async () => {
      const manifest = await readManifestUnlocked(newDocumentPath)
      const oldReferences = manifest.documents[oldKey]
      const oldPending = manifest.pending[oldKey]
      if ((!oldReferences && !oldPending) || oldKey === newKey) return
      if (oldReferences) {
        manifest.documents[newKey] = [
          ...new Set([...(manifest.documents[newKey] ?? []), ...oldReferences]),
        ].sort()
        delete manifest.documents[oldKey]
      }
      if (oldPending) {
        manifest.pending[newKey] = [
          ...new Set([...(manifest.pending[newKey] ?? []), ...oldPending]),
        ].sort()
        delete manifest.pending[oldKey]
      }
      await writeManifestUnlocked(newDocumentPath, manifest)
    })
  }

  return {
    ...store,
    prepareAssetsForSaveAs,
    rollbackPreparedSaveAsAssets,
    pendingOwnedAssetsForDocument,
    resolvePendingOwnedAssets,
    discardPendingOwnedAssets,
    resolveSourcePendingAfterSaveAs,
    reconcileOwnedAssets,
    renameOwnedAssetDocument,
  }
}
