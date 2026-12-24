import { describe, expect, it, vi } from 'vitest'

const netFetch = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({ net: { fetch: netFetch } }))

import {
  channelVersion,
  latestMacRelease,
  parseReleaseFeed,
  pickMacRelease,
  pickManifestRelease,
} from '../src/main/release-notifier'

/** Release lookup of the mac app (src/main/release-notifier.ts). */

const feed = { owner: 'UNIAI-TEAM', repo: 'uniwork-office', channel: 'dev' }
const dmg = (version: string, arch: string, label = '_unsigned') =>
  `UniWork-Office_${version}${label}_darwin_${arch}.dmg`
const release = (version: string, extra: Record<string, unknown> = {}) => ({
  tag_name: `v${version}`,
  draft: false,
  assets: [{ name: dmg(version, 'arm64') }, { name: dmg(version, 'x64') }],
  ...extra,
})

describe('parseReleaseFeed', () => {
  it('accepts a github owner / repo on dev or beta', () => {
    expect(parseReleaseFeed(feed)).toEqual(feed)
    expect(parseReleaseFeed({ ...feed, channel: 'beta' })).toEqual({ ...feed, channel: 'beta' })
  })

  it('refuses anything else', () => {
    for (const value of [
      undefined,
      null,
      'UNIAI-TEAM/uniwork-office',
      { ...feed, channel: 'latest' },
      { ...feed, owner: 'a/b' },
      { ...feed, repo: '../x' },
      { owner: 'UNIAI-TEAM', channel: 'dev' },
      { manifest: 'http://uniworkos.com/releases.json', channel: 'beta' },
      { manifest: 'https://user@uniworkos.com/releases.json', channel: 'beta' },
      { manifest: 'https://uniworkos.com/other.json', channel: 'beta' },
      { manifest: 'https://uniworkos.com/releases.json', channel: 'stable' },
    ]) {
      expect(parseReleaseFeed(value)).toBeNull()
    }
  })
})

describe('channelVersion', () => {
  it('reads x.y.z-<channel>.n of the given channel only', () => {
    expect(channelVersion('0.11.0-dev.12', 'dev')).toEqual([0, 11, 0, 12])
    expect(channelVersion('0.11.0-beta.1', 'dev')).toBeNull()
    expect(channelVersion('0.11.0', 'dev')).toBeNull()
  })
})

describe('pickMacRelease', () => {
  it('picks the newest release above the current version with a dmg for the arch', () => {
    const picked = pickMacRelease(
      [release('0.11.0-dev.2'), release('0.11.0-dev.10'), release('0.11.0-dev.3')],
      feed,
      '0.11.0-dev.1',
      'arm64',
    )
    expect(picked).toEqual({
      version: '0.11.0-dev.10',
      downloadUrl:
        'https://github.com/UNIAI-TEAM/uniwork-office/releases/download/v0.11.0-dev.10/' +
        dmg('0.11.0-dev.10', 'arm64'),
    })
  })

  it('compares the base version before the build number', () => {
    const picked = pickMacRelease(
      [release('0.12.0-dev.1'), release('0.11.0-dev.9')],
      feed,
      '0.11.0-dev.1',
      'x64',
    )
    expect(picked?.version).toBe('0.12.0-dev.1')
    expect(picked?.downloadUrl.endsWith(dmg('0.12.0-dev.1', 'x64'))).toBe(true)
  })

  it('accepts a signed dmg name too', () => {
    const picked = pickMacRelease(
      [release('0.11.0-dev.2', { assets: [{ name: dmg('0.11.0-dev.2', 'arm64', '') }] })],
      feed,
      '0.11.0-dev.1',
      'arm64',
    )
    expect(picked?.downloadUrl.endsWith('/UniWork-Office_0.11.0-dev.2_darwin_arm64.dmg')).toBe(true)
  })

  it('skips drafts, other channels, older builds and releases without the arch', () => {
    const releases = [
      release('0.11.0-dev.5', { draft: true }),
      release('0.11.0-beta.9'),
      release('0.11.0-dev.1'),
      release('0.10.0-dev.30'),
      release('0.11.0-dev.4', { assets: [{ name: dmg('0.11.0-dev.4', 'x64') }] }),
      release('0.11.0-dev.3', { assets: [{ name: dmg('0.11.0-dev.2', 'arm64') }] }),
      { tag_name: 'office-0.11.0-dev.6', assets: [{ name: dmg('0.11.0-dev.6', 'arm64') }] },
      'junk',
      null,
    ]
    expect(pickMacRelease(releases, feed, '0.11.0-dev.1', 'arm64')).toBeNull()
  })

  it('never builds the URL from response fields beyond the tag and asset name', () => {
    const picked = pickMacRelease(
      [
        release('0.11.0-dev.2', {
          html_url: 'https://evil.example/',
          assets: [
            {
              name: dmg('0.11.0-dev.2', 'arm64'),
              browser_download_url: 'https://evil.example/x.dmg',
            },
          ],
        }),
      ],
      feed,
      '0.11.0-dev.1',
      'arm64',
    )
    expect(picked?.downloadUrl.startsWith('https://github.com/UNIAI-TEAM/uniwork-office/')).toBe(
      true,
    )
  })

  it('returns null for a current version off the channel or a malformed answer', () => {
    expect(pickMacRelease([release('0.11.0-dev.2')], feed, '0.11.0', 'arm64')).toBeNull()
    expect(pickMacRelease({ message: 'rate limited' }, feed, '0.11.0-dev.1', 'arm64')).toBeNull()
  })
})

describe('releases.json on the download server', () => {
  const base = 'https://uniworkos.com/downloads/office'
  const own = { manifest: `${base}/releases.json`, channel: 'beta' }
  const asset = (version: string, arch: string, extra: Record<string, unknown> = {}) => {
    const file = dmg(version, arch, '')
    return {
      platform: 'darwin',
      arch,
      kind: 'dmg',
      file,
      url: `${base}/beta/${version}/${file}`,
      size: 1000,
      sha256: 'a'.repeat(64),
      signed: true,
      ...extra,
    }
  }
  const entry = (version: string, extra: Record<string, unknown> = {}) => ({
    version,
    assets: [asset(version, 'arm64', extra), asset(version, 'x64', extra)],
  })
  const manifest = (beta: unknown[], dev: unknown[] = []) => ({
    schema: 1,
    channels: { beta: { releases: beta }, dev: { releases: dev } },
  })
  const pick = (answer: unknown) => pickManifestRelease(answer, own, '1.0.0-beta.14', 'arm64')

  it('is a feed the app accepts', () => {
    expect(parseReleaseFeed(own)).toEqual(own)
  })

  it('gives the newest release of its own channel and arch', () => {
    const answer = manifest(
      [entry('1.0.0-beta.15'), entry('1.0.0-beta.16'), entry('1.0.0-beta.9')],
      [entry('1.0.0-dev.99'), entry('1.0.0-beta.99')],
    )
    expect(pick(answer)).toEqual({
      version: '1.0.0-beta.16',
      downloadUrl: `${base}/beta/1.0.0-beta.16/${dmg('1.0.0-beta.16', 'arm64', '')}`,
      size: 1000,
    })
    expect(pick(manifest([entry('1.0.0-beta.14')], [entry('1.0.0-dev.99')]))).toBeNull()
    expect(pick({ schema: 1, channels: {} })).toBeNull()
  })

  it('leaves out a dmg from another host or without a usable size or hash', () => {
    for (const extra of [
      { url: 'https://evil.example/x.dmg' },
      { url: `${base}/dev/1.0.0-beta.15/${dmg('1.0.0-beta.15', 'arm64', '')}` },
      { file: '../x.dmg' },
      { size: 0 },
      { size: '1000' },
      { sha256: 'short' },
      { sha256: undefined },
    ]) {
      expect(pick(manifest([entry('1.0.0-beta.15', extra)]))).toBeNull()
    }
    expect(pick(manifest([null, 'junk', { version: '1.0.0-beta.15' }]))).toBeNull()
  })

  it('refuses an answer that is no release manifest', () => {
    for (const answer of [
      null,
      'x',
      [],
      {},
      { schema: 2, channels: {} },
      { schema: 1, channels: { beta: null } },
    ]) {
      expect(() => pick(answer)).toThrow('cannot be read')
    }
  })

  function serve(head: { ok?: boolean; length?: string | null }): void {
    netFetch.mockReset()
    netFetch.mockImplementation((url: string, init?: { method?: string }) =>
      Promise.resolve(
        init?.method === 'HEAD'
          ? {
              ok: head.ok ?? true,
              headers: new Headers(head.length ? [['content-length', head.length]] : []),
            }
          : {
              ok: url === own.manifest,
              status: 404,
              json: async () => manifest([entry('1.0.0-beta.15')]),
            },
      ),
    )
  }

  it('offers the dmg only when the server has it in the size the manifest gives', async () => {
    const latest = () => latestMacRelease(own, '1.0.0-beta.14', 'arm64')
    serve({ length: '1000' })
    await expect(latest()).resolves.toEqual({
      version: '1.0.0-beta.15',
      downloadUrl: `${base}/beta/1.0.0-beta.15/${dmg('1.0.0-beta.15', 'arm64', '')}`,
    })
    serve({ length: null })
    await expect(latest()).resolves.toMatchObject({ version: '1.0.0-beta.15' })
    serve({ length: '999' })
    await expect(latest()).rejects.toThrow('not the one')
    serve({ ok: false })
    await expect(latest()).rejects.toThrow('not the one')
  })
})
