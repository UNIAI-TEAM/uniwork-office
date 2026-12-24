import { net } from 'electron'

/**
 * Update notice for the mac release app. Its release builds ship dmgs only and
 * carry no electron-updater feed. It still learns about newer builds: the
 * release job bakes where the releases are listed and the release channel into
 * package.json (uniworkReleaseFeed), and the app points the user at the newer
 * dmg for its own arch, to install by hand. The list is releases.json on the
 * download server, or the releases of a GitHub repository for a build whose
 * UNIWORK_UPDATE_URL names one.
 */

export interface GithubReleaseFeed {
  owner: string
  repo: string
  channel: string
}

export interface ManifestReleaseFeed {
  /** https URL of releases.json; the dmgs sit in <channel>/<version>/ next to it */
  manifest: string
  channel: string
}

export type ReleaseFeed = GithubReleaseFeed | ManifestReleaseFeed

export interface MacRelease {
  version: string
  downloadUrl: string
}

const OWNER = /^[A-Za-z0-9-]+$/
const REPO = /^[A-Za-z0-9._-]+$/
const CHANNELS = ['dev', 'beta']
const MANIFEST = /^https:\/\/[a-z0-9.-]+(?:\/[A-Za-z0-9._-]+)*\/releases\.json$/
const REQUEST_TIMEOUT_MS = 30_000
// one page is plenty: dev builds are tagged a few times a week at most
const RELEASES_PER_PAGE = 30

/** The baked uniworkReleaseFeed value, or null when it is missing or malformed. */
export function parseReleaseFeed(value: unknown): ReleaseFeed | null {
  if (typeof value !== 'object' || value === null) return null
  const { owner, repo, manifest, channel } = value as Record<string, unknown>
  if (typeof channel !== 'string' || !CHANNELS.includes(channel)) return null
  if (typeof manifest === 'string') return MANIFEST.test(manifest) ? { manifest, channel } : null
  if (typeof owner !== 'string' || !OWNER.test(owner)) return null
  if (typeof repo !== 'string' || !REPO.test(repo)) return null
  return { owner, repo, channel }
}

/** x.y.z-<channel>.n -> [x, y, z, n]; null for any other shape or channel. */
export function channelVersion(version: string, channel: string): number[] | null {
  const match = /^(\d+)\.(\d+)\.(\d+)-([a-z]+)\.(\d+)$/.exec(version)
  if (!match || match[4] !== channel) return null
  return [match[1], match[2], match[3], match[5]].map(Number)
}

function newer(a: number[], b: number[]): boolean {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] > b[i]
  }
  return false
}

/**
 * The newest published release of the feed's channel above `current` that
 * carries a dmg for `arch`, or null. Releases come from the GitHub API, so
 * only the tag and the asset name are read, and the download URL is rebuilt
 * on the baked repository rather than taken from the response.
 */
export function pickMacRelease(
  releases: unknown,
  feed: GithubReleaseFeed,
  current: string,
  arch: string,
): MacRelease | null {
  const floor = channelVersion(current, feed.channel)
  if (floor === null || !Array.isArray(releases)) return null
  let best: { parts: number[]; release: MacRelease } | null = null
  for (const entry of releases as unknown[]) {
    if (typeof entry !== 'object' || entry === null) continue
    const { tag_name: tag, draft, assets } = entry as Record<string, unknown>
    if (draft === true || typeof tag !== 'string' || !tag.startsWith('v')) continue
    const version = tag.slice(1)
    const parts = channelVersion(version, feed.channel)
    if (parts === null || !newer(parts, floor)) continue
    if (best !== null && !newer(parts, best.parts)) continue
    const dmg = (Array.isArray(assets) ? (assets as unknown[]) : [])
      .map((asset) =>
        typeof asset === 'object' && asset !== null ? (asset as { name?: unknown }).name : null,
      )
      .find(
        (name): name is string =>
          typeof name === 'string' &&
          name.startsWith(`UniWork-Office_${version}_`) &&
          name.endsWith(`_darwin_${arch}.dmg`),
      )
    if (dmg === undefined) continue
    const downloadUrl =
      `https://github.com/${feed.owner}/${feed.repo}/releases/download/` +
      `${encodeURIComponent(tag)}/${encodeURIComponent(dmg)}`
    best = { parts, release: { version, downloadUrl } }
  }
  return best?.release ?? null
}

/**
 * The same from releases.json (schema 1, tools/release/release-manifest.mjs).
 * An entry counts only when its url is the place this feed keeps that file and
 * it carries a size and a sha256. Throws when the answer is no such manifest,
 * so a broken one never reads as "up to date".
 */
export function pickManifestRelease(
  manifest: unknown,
  feed: ManifestReleaseFeed,
  current: string,
  arch: string,
): (MacRelease & { size: number }) | null {
  const { schema, channels } = (manifest ?? {}) as { schema?: unknown; channels?: unknown }
  if (schema !== 1 || typeof channels !== 'object' || channels === null) {
    throw new Error('the release manifest cannot be read')
  }
  const entry = (channels as Record<string, { releases?: unknown } | null>)[feed.channel]
  if (entry === undefined) return null
  if (!Array.isArray(entry?.releases)) throw new Error('the release manifest cannot be read')
  const floor = channelVersion(current, feed.channel)
  if (floor === null) return null
  const base = feed.manifest.slice(0, -'/releases.json'.length)
  let best: { parts: number[]; release: MacRelease & { size: number } } | null = null
  for (const candidate of entry.releases as unknown[]) {
    const { version, assets } = (candidate ?? {}) as { version?: unknown; assets?: unknown }
    if (typeof version !== 'string' || !Array.isArray(assets)) continue
    const parts = channelVersion(version, feed.channel)
    if (parts === null || !newer(parts, floor)) continue
    if (best !== null && !newer(parts, best.parts)) continue
    for (const asset of assets as unknown[]) {
      const { file, url, size, sha256 } = (asset ?? {}) as Record<string, unknown>
      const names = ['', '_unsigned'].map(
        (label) => `UniWork-Office_${version}${label}_darwin_${arch}.dmg`,
      )
      if (typeof file !== 'string' || !names.includes(file)) continue
      const downloadUrl = `${base}/${feed.channel}/${version}/${file}`
      if (url !== downloadUrl) continue
      if (typeof size !== 'number' || !Number.isSafeInteger(size) || size <= 0) continue
      if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) continue
      best = { parts, release: { version, downloadUrl, size } }
    }
  }
  return best?.release ?? null
}

async function latestManifestRelease(
  feed: ManifestReleaseFeed,
  current: string,
  arch: string,
): Promise<MacRelease | null> {
  const response = await net.fetch(feed.manifest, {
    cache: 'no-store',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`the release manifest answered ${response.status}`)
  const release = pickManifestRelease(await response.json(), feed, current, arch)
  if (release === null) return null
  // The browser downloads the dmg, so this is the one check the app can make:
  // the file is there and has the size the manifest gives.
  const dmg = await net.fetch(release.downloadUrl, {
    method: 'HEAD',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  const length = dmg.headers.get('content-length')
  if (!dmg.ok || (length !== null && Number(length) !== release.size)) {
    throw new Error(`the dmg of ${release.version} is not the one the manifest lists`)
  }
  return { version: release.version, downloadUrl: release.downloadUrl }
}

/** Reads the feed's releases; throws when they cannot be reached or read. */
export async function latestMacRelease(
  feed: ReleaseFeed,
  current: string,
  arch: string,
): Promise<MacRelease | null> {
  if ('manifest' in feed) return latestManifestRelease(feed, current, arch)
  const url = `https://api.github.com/repos/${feed.owner}/${feed.repo}/releases?per_page=${RELEASES_PER_PAGE}`
  const response = await net.fetch(url, {
    headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
  })
  if (!response.ok) throw new Error(`GitHub releases answered ${response.status}`)
  return pickMacRelease(await response.json(), feed, current, arch)
}
