import { createHash } from 'node:crypto'
import { lstat, mkdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { copyFileExclusive } from './copy-file'
import type { atomicWriteFile as writeAtomic } from './atomic-write'

export const ASSET_MANIFEST_FILENAME = '.genoffice-assets.json'

export interface OwnedAssetRecord {
  name: string
  sha256: string
}

export interface OwnedAssetManifest {
  version: 1
  files: OwnedAssetRecord[]
  /** Document file name -> app-owned files referenced by its last successful save. */
  documents: Record<string, string[]>
  /** Newly created files stay protected until their owning document successfully saves. */
  pending: Record<string, string[]>
}

export interface AssetRewrite {
  from: string
  to: string
}

export interface ReconcileResult {
  deleted: string[]
  preserved: string[]
  errors: string[]
}

export interface PreparedSaveAsAssets {
  targetDocumentPath: string
  text: string
  imageSources: string[]
  rewrites: AssetRewrite[]
  created: OwnedAssetRecord[]
  /** named in the text, but the target folder already has another file of that name */
  unresolved?: string[]
}

const SHA256_RE = /^[a-f0-9]{64}$/
const manifestLocks = new Map<string, Promise<void>>()

function emptyManifest(): OwnedAssetManifest {
  return {
    version: 1,
    files: [],
    documents: Object.create(null) as Record<string, string[]>,
    pending: Object.create(null) as Record<string, string[]>,
  }
}

export function assetsDirFor(documentPath: string): string {
  return join(dirname(resolve(documentPath)), 'assets')
}

export function manifestPathFor(documentPath: string): string {
  return join(assetsDirFor(documentPath), ASSET_MANIFEST_FILENAME)
}

export function documentKey(documentPath: string): string {
  return basename(resolve(documentPath))
}

export function errorCode(error: unknown): string {
  return (error as NodeJS.ErrnoException | null)?.code ?? ''
}

export function isSafeAssetName(name: string): boolean {
  return (
    name.length > 0 &&
    name.length <= 180 &&
    name !== '.' &&
    name !== '..' &&
    name !== ASSET_MANIFEST_FILENAME &&
    basename(name) === name &&
    !name.includes('/') &&
    !name.includes('\\') &&
    !name.includes('\0')
  )
}

function replaceControlCharacters(value: string): string {
  return [...value].map((character) => (character.charCodeAt(0) < 32 ? '_' : character)).join('')
}

export function sanitizeAssetName(input: string): string {
  // path.win32.basename reads a leading <letter>: as a drive prefix and
  // strips it before the sanitizer ever sees the colon (a:b.png ->
  // b.png on Windows, a_b.png elsewhere). Replace colons first so the
  // sanitizer - not the platform's path semantics - decides what a
  // colon becomes, identically on every platform.
  const raw = basename(input.replace(/\\/g, '/').replace(/:/g, '_'))
  const rawExt = extname(raw)
  const ext = /^\.[a-z0-9]{1,10}$/i.test(rawExt) ? rawExt.toLowerCase() : ''
  const maxStem = 140 - ext.length
  const stem =
    replaceControlCharacters(raw.slice(0, raw.length - rawExt.length))
      .replace(/[/\\:*?"<>|#%]+/g, '_')
      .replace(/\s+/g, '_')
      .replace(/^\.+/, '')
      .slice(0, maxStem)
      .replace(/[. ]+$/g, '') || 'image'
  const name = `${stem}${ext}`
  return name === ASSET_MANIFEST_FILENAME ? `image-${name}` : name
}

export function nameWithSuffix(name: string, suffix: number): string {
  if (suffix === 0) return name
  const ext = extname(name)
  return `${basename(name, ext)}-${suffix}${ext}`
}

function normalizedManifest(value: unknown): OwnedAssetManifest {
  if (!value || typeof value !== 'object') throw new Error('asset manifest is not an object')
  const raw = value as {
    version?: unknown
    files?: unknown
    documents?: unknown
    pending?: unknown
  }
  if (raw.version !== 1 || !Array.isArray(raw.files)) {
    throw new Error('asset manifest has an unsupported format')
  }

  const files: OwnedAssetRecord[] = []
  const seen = new Set<string>()
  for (const item of raw.files) {
    if (!item || typeof item !== 'object') throw new Error('asset manifest has a bad file entry')
    const { name, sha256 } = item as { name?: unknown; sha256?: unknown }
    if (
      typeof name !== 'string' ||
      !isSafeAssetName(name) ||
      typeof sha256 !== 'string' ||
      !SHA256_RE.test(sha256) ||
      seen.has(name)
    ) {
      throw new Error('asset manifest has an unsafe file entry')
    }
    seen.add(name)
    files.push({ name, sha256 })
  }

  const documents = Object.create(null) as Record<string, string[]>
  if (raw.documents !== undefined) {
    if (!raw.documents || typeof raw.documents !== 'object' || Array.isArray(raw.documents)) {
      throw new Error('asset manifest has bad document references')
    }
    for (const [key, names] of Object.entries(raw.documents as Record<string, unknown>)) {
      if (!isSafeAssetName(key) || !Array.isArray(names)) {
        throw new Error('asset manifest has unsafe document references')
      }
      const unique = new Set<string>()
      for (const name of names) {
        if (typeof name !== 'string' || !isSafeAssetName(name)) {
          throw new Error('asset manifest has unsafe document references')
        }
        unique.add(name)
      }
      documents[key] = [...unique].sort()
    }
  }

  const pending = Object.create(null) as Record<string, string[]>
  if (raw.pending !== undefined) {
    if (!raw.pending || typeof raw.pending !== 'object' || Array.isArray(raw.pending)) {
      throw new Error('asset manifest has bad pending references')
    }
    for (const [key, names] of Object.entries(raw.pending as Record<string, unknown>)) {
      if (!isSafeAssetName(key) || !Array.isArray(names)) {
        throw new Error('asset manifest has unsafe pending references')
      }
      const unique = new Set<string>()
      for (const name of names) {
        if (typeof name !== 'string' || !isSafeAssetName(name)) {
          throw new Error('asset manifest has unsafe pending references')
        }
        unique.add(name)
      }
      pending[key] = [...unique].sort()
    }
  }

  return {
    version: 1,
    files: files.sort((a, b) => a.name.localeCompare(b.name)),
    documents,
    pending,
  }
}

async function assertSafeManifestFile(path: string): Promise<void> {
  try {
    const info = await lstat(path)
    if (!info.isFile() || info.isSymbolicLink()) {
      throw new Error('asset manifest path must be a real file')
    }
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') throw error
  }
}

export async function withManifestLock<T>(documentPath: string, run: () => Promise<T>): Promise<T> {
  const key = manifestPathFor(documentPath)
  const previous = manifestLocks.get(key) ?? Promise.resolve()
  let release!: () => void
  const gate = new Promise<void>((resolveGate) => {
    release = resolveGate
  })
  const queued = previous.catch(() => {}).then(() => gate)
  manifestLocks.set(key, queued)
  await previous.catch(() => {})
  try {
    return await run()
  } finally {
    release()
    if (manifestLocks.get(key) === queued) manifestLocks.delete(key)
  }
}

export async function sha256File(path: string): Promise<string> {
  return createHash('sha256')
    .update(await readFile(path))
    .digest('hex')
}

export function mergeOwnedRecord(
  manifest: OwnedAssetManifest,
  documentPath: string,
  record: OwnedAssetRecord,
): void {
  const existing = manifest.files.find((file) => file.name === record.name)
  if (existing && existing.sha256 !== record.sha256) {
    throw new Error('asset manifest already owns a different file with this name')
  }
  if (!existing) manifest.files.push(record)
  const key = documentKey(documentPath)
  manifest.pending[key] = [...new Set([...(manifest.pending[key] ?? []), record.name])].sort()
}

function decodeLocalSource(source: string): string | null {
  const trimmed = source.trim()
  if (
    !trimmed ||
    trimmed.includes('\0') ||
    trimmed.includes('?') ||
    trimmed.includes('#') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('\\') ||
    /^[a-zA-Z]:[\\/]/.test(trimmed) ||
    /^[a-z][a-z0-9+.-]*:/i.test(trimmed)
  ) {
    return null
  }
  try {
    return decodeURIComponent(trimmed)
  } catch {
    return null
  }
}

function isPathInside(root: string, candidate: string): boolean {
  const fromRoot = relative(root, candidate)
  return (
    fromRoot.length > 0 &&
    fromRoot !== '..' &&
    !fromRoot.startsWith(`..${sep}`) &&
    !isAbsolute(fromRoot)
  )
}

export async function resolveSafeRelativeImagePath(
  documentPath: string,
  source: string,
  options?: { decoded?: boolean },
): Promise<string | null> {
  const decoded = options?.decoded ? source : decodeLocalSource(source)
  if (!decoded || decoded.includes('\0')) return null
  const documentDir = dirname(resolve(documentPath))
  const candidate = resolve(documentDir, decoded.replace(/[\\/]/g, sep))
  if (!isPathInside(documentDir, candidate)) return null
  try {
    const [realDocumentDir, realCandidate, info] = await Promise.all([
      realpath(documentDir),
      realpath(candidate),
      stat(candidate),
    ])
    if (!info.isFile() || !isPathInside(realDocumentDir, realCandidate)) return null
    return realCandidate
  } catch {
    return null
  }
}

export function ownedNameForSource(source: string): string | null {
  const decoded = decodeLocalSource(source)
  if (!decoded) return null
  const parts = decoded
    .replace(/\\/g, '/')
    .split('/')
    .filter((part) => part && part !== '.')
  if (
    parts.length !== 2 ||
    parts[0]!.toLowerCase() !== 'assets' ||
    parts.some((part) => part === '..') ||
    !isSafeAssetName(parts[1]!)
  ) {
    return null
  }
  return parts[1]!
}

export function isInDocDir(target: string, dir: string, separator: string = sep): boolean {
  if (target === dir) return false
  const prefix = dir.endsWith(separator) ? dir : dir + separator
  return target.startsWith(prefix)
}

export function createManifestStore(
  format: 'html' | 'markdown',
  atomicWriteFile: typeof writeAtomic,
) {
  async function existingAssetsDir(documentPath: string): Promise<string | null> {
    const assetsDir = assetsDirFor(documentPath)
    try {
      const info = await lstat(assetsDir)
      if (!info.isDirectory() || info.isSymbolicLink()) {
        throw new Error(`${format} assets path must be a real directory`)
      }
      return assetsDir
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return null
      throw error
    }
  }

  async function ensureAssetsDir(documentPath: string): Promise<string> {
    const existing = await existingAssetsDir(documentPath)
    if (existing) return existing
    const assetsDir = assetsDirFor(documentPath)
    await mkdir(assetsDir, { recursive: true })
    const info = await lstat(assetsDir)
    if (!info.isDirectory() || info.isSymbolicLink()) {
      throw new Error(`${format} assets path must be a real directory`)
    }
    return assetsDir
  }

  async function readManifestUnlocked(documentPath: string): Promise<OwnedAssetManifest> {
    const assetsDir = await existingAssetsDir(documentPath)
    if (!assetsDir) return emptyManifest()
    const manifestPath = join(assetsDir, ASSET_MANIFEST_FILENAME)
    try {
      await assertSafeManifestFile(manifestPath)
      return normalizedManifest(JSON.parse(await readFile(manifestPath, 'utf8')))
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return emptyManifest()
      if (error instanceof SyntaxError) {
        throw new Error('asset manifest is invalid JSON', { cause: error })
      }
      throw error
    }
  }

  async function writeManifestUnlocked(
    documentPath: string,
    manifest: OwnedAssetManifest,
  ): Promise<void> {
    const assetsDir = await ensureAssetsDir(documentPath)
    const normalized = normalizedManifest(manifest)
    const text = `${JSON.stringify(normalized, null, 2)}\n`
    const manifestPath = join(assetsDir, ASSET_MANIFEST_FILENAME)
    await assertSafeManifestFile(manifestPath)
    await atomicWriteFile(manifestPath, Buffer.from(text, 'utf8'))
  }

  async function addOwnedRecord(documentPath: string, record: OwnedAssetRecord): Promise<void> {
    await withManifestLock(documentPath, async () => {
      const manifest = await readManifestUnlocked(documentPath)
      mergeOwnedRecord(manifest, documentPath, record)
      await writeManifestUnlocked(documentPath, manifest)
    })
  }

  async function createOwnedAsset(
    documentPath: string,
    preferredName: string,
    create: (target: string) => Promise<void>,
  ): Promise<string> {
    const assetsDir = await ensureAssetsDir(documentPath)
    const base = sanitizeAssetName(preferredName)
    for (let suffix = 0; suffix < 100_000; suffix++) {
      const name = nameWithSuffix(base, suffix)
      const target = join(assetsDir, name)
      try {
        await create(target)
      } catch (error) {
        if (errorCode(error) === 'EEXIST') continue
        throw error
      }
      try {
        await addOwnedRecord(documentPath, { name, sha256: await sha256File(target) })
        return `assets/${name}`
      } catch (error) {
        await rm(target, { force: true }).catch(() => {})
        throw error
      }
    }
    throw new Error(`${format} asset name space exhausted`)
  }

  async function copyImageIntoOwnedAssets(
    documentPath: string,
    sourcePath: string,
  ): Promise<string> {
    return createOwnedAsset(documentPath, basename(sourcePath), (target) =>
      copyFileExclusive(sourcePath, target),
    )
  }

  async function writeImageIntoOwnedAssets(
    documentPath: string,
    preferredName: string,
    bytes: Buffer,
  ): Promise<string> {
    return createOwnedAsset(documentPath, preferredName, (target) =>
      writeFile(target, bytes, { flag: 'wx' }),
    )
  }

  async function readOwnedAssetManifest(documentPath: string): Promise<OwnedAssetManifest | null> {
    try {
      const assetsDir = await existingAssetsDir(documentPath)
      if (!assetsDir) return null
      return await readManifestUnlocked(documentPath)
    } catch {
      return null
    }
  }

  return {
    existingAssetsDir,
    ensureAssetsDir,
    readManifestUnlocked,
    writeManifestUnlocked,
    copyImageIntoOwnedAssets,
    writeImageIntoOwnedAssets,
    readOwnedAssetManifest,
  }
}
