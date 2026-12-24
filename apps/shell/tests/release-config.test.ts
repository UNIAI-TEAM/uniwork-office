import { existsSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { elf64Header } from './fixtures/elf-header'

const require = createRequire(import.meta.url)
const shellRoot = resolve(import.meta.dirname, '..')
const shellPackage = JSON.parse(readFileSync(resolve(shellRoot, 'package.json'), 'utf-8')) as {
  version: string
}

// The upstream product / company names; nothing a user sees may carry them.
const BRAND = /gen[\s._-]?office|gen[\s._-]?spark/i

interface BuilderConfig {
  appId: string
  productName: string
  artifactName: string
  copyright: string
  publish?: unknown
  extraMetadata?: {
    version?: string
    uniworkReleaseFeed?: {
      owner?: string
      repo?: string
      manifest?: string
      channel: string
    }
  }
  fileAssociations: { ext: string; name: string; description?: string; rank?: string }[]
  nsis: Record<string, unknown>
  mac: Record<string, unknown> & {
    fileAssociations?: BuilderConfig['fileAssociations']
    target: { target: string; arch: string[] }[]
    extraResources: { from: string; to: string }[]
  }
  dmg: Record<string, unknown>
  win: { extraResources: { from: string; to: string }[] }
  linux: {
    target: { target: string; arch: string[] }[]
    publish?: unknown
    maintainer: string
    vendor: string
    extraResources: { from: string; to: string }[]
  }
  deb: Record<string, unknown>
  appImage?: Record<string, unknown>
  protocols: { name: string; schemes: string[] }[]
  beforePack: (context: { electronPlatformName: string }) => Promise<void>
}

/**
 * Loads the real packaging config with the given environment. The fs stubs only
 * matter for beforePack: every packaging input exists and the CLI bundle already
 * carries `bakedCliVersion`, so the release-version check is what runs.
 */
function loadConfig(env: Record<string, string | undefined>, bakedCliVersion = ''): BuilderConfig {
  const configModule = { exports: {} as Record<string, unknown> }
  runInNewContext(readFileSync(resolve(shellRoot, 'electron-builder.cjs'), 'utf8'), {
    module: configModule,
    __dirname: shellRoot,
    // a fresh context has no WHATWG globals; the config validates URLs with it
    URL,
    process: { platform: 'linux', arch: 'x64', env, execPath: '/usr/bin/node' },
    require: (id: string) => {
      if (id === './package.json') return shellPackage
      if (id === 'node:child_process') {
        return {
          execFileSync: () => {
            throw new Error('no rebuild expected')
          },
        }
      }
      if (String(id).endsWith('prepare-libreoffice.cjs')) {
        const actual = require(id)
        return {
          ...actual,
          isPackValid: () => true,
          ensureLibreOfficePack: async () => '/stub/libreoffice',
        }
      }
      if (id === 'node:fs') {
        return {
          ...require(id),
          existsSync: () => true,
          readFileSync: (path: string, encoding: string) => {
            if (String(path).endsWith('xlsx-sidecar')) return elf64Header()
            if (String(path).endsWith('genoffice.cjs')) {
              return `const __cliAppVersion = ${JSON.stringify(bakedCliVersion)};\n`
            }
            if (String(path).endsWith('THIRD-PARTY-NOTICES.txt')) {
              return '@embedpdf/pdfium\nCopyright 2014 PDFium Authors\nApache License\ntesseract.js-core\ntessdata_fast\nLeptonica\nPNG Reference Library License\nJean-loup Gailly\nIndependent JPEG Group\nGIFLIB\nSam Leffler\nGoogle Inc.\nOpenLibm\nLibreOffice 26.8.2.2\nMozilla Public License Version 2.0\nhttps://downloadarchive.documentfoundation.org/libreoffice/old/26.8.2.2/src/\nBitstream Vera\n'
            }
            return require('node:fs').readFileSync(path, encoding as BufferEncoding)
          },
        }
      }
      return require(id)
    },
  })
  return configModule.exports as unknown as BuilderConfig
}

function withVersion(config: BuilderConfig, version: string): BuilderConfig {
  config.extraMetadata = { ...(config.extraMetadata ?? {}), version }
  return config
}

describe('installer identity', () => {
  const config = loadConfig({})

  it('names the app, its uninstall entry and shortcuts UniWork Office', () => {
    // NSIS derives the uninstall DisplayName and the shortcut names from
    // productName unless nsis.uninstallDisplayName / shortcutName override them
    expect(config.productName).toBe('UniWork Office')
    expect(config.appId).toBe('com.uniwork.office')
    expect(config.nsis.uninstallDisplayName).toBeUndefined()
    expect(config.nsis.shortcutName).toBeUndefined()
    expect(config.copyright).not.toMatch(BRAND)
  })

  it('registers file associations under neutral type names', () => {
    for (const association of [
      ...config.fileAssociations,
      ...(config.mac.fileAssociations ?? []),
    ]) {
      expect(association.name).not.toMatch(BRAND)
      expect(association.description ?? '').not.toMatch(BRAND)
    }
  })

  it('offers every type as an alternate handler: macOS must not make the app the default silently', () => {
    expect(config.fileAssociations.length).toBeGreaterThan(0)
    for (const association of [
      ...config.fileAssociations,
      ...(config.mac.fileAssociations ?? []),
    ]) {
      expect(association.rank, association.ext).toBe('Alternate')
    }
  })

  it('keeps plain local packaging on its usual names, signing and no update feed', () => {
    expect(config.artifactName).toBe('UniWork-Office-${version}-${arch}.${ext}')
    expect(config.nsis.artifactName).toBeUndefined()
    expect(config.mac.artifactName).toBeUndefined()
    expect(config.mac.identity).toBeUndefined()
    expect(config.mac.notarize).toBe(true)
    expect(config.dmg.sign).toBe(true)
    expect(config.publish).toBeUndefined()
  })

  it('takes any other HTTPS update URL as a generic feed on the latest channel', () => {
    const config = loadConfig({ UNIWORK_UPDATE_URL: 'https://updates.example/office/' })
    expect(config.publish).toEqual([
      { provider: 'generic', url: 'https://updates.example/office', channel: 'latest' },
    ])
  })
})

describe('dev / beta release builds', () => {
  it('use the download-server names with the unsigned label on Windows and mac', () => {
    const config = loadConfig({ UNIWORK_RELEASE_CHANNEL: 'dev' })
    expect(config.nsis.artifactName).toBe(
      'UniWork-Office_${version}_unsigned_win32_${arch}-setup.${ext}',
    )
    expect(config.mac.artifactName).toBe('UniWork-Office_${version}_unsigned_darwin_${arch}.${ext}')
  })

  it('name the Linux packages for the download server and drop the rpm', () => {
    const config = loadConfig({ UNIWORK_RELEASE_CHANNEL: 'beta', CSC_LINK: 'file:///cert.p12' })
    // no unsigned label (the apt repository is signed), x64 spelled out (${arch} would be amd64 / x86_64)
    expect(config.deb.artifactName).toBe('UniWork-Office_${version}_linux_x64.${ext}')
    expect(config.appImage?.artifactName).toBe('UniWork-Office_${version}_linux_x64.${ext}')
    expect(config.linux.target.map((entry) => entry.target)).toEqual(['AppImage', 'deb'])
    expect(config.deb.packageName).toBe('uniwork-office')
    expect(`${config.linux.maintainer} ${config.linux.vendor}`).not.toMatch(BRAND)
    expect(loadConfig({}).linux.target.map((entry) => entry.target)).toEqual([
      'AppImage',
      'deb',
      'rpm',
    ])
  })

  it('ship the apt keyring in every Linux build and the channel source only when UNIWORK_APT_SOURCE=true', async () => {
    const aptEntries = (config: BuilderConfig) =>
      config.linux.extraResources.filter((entry) => entry.to.startsWith('apt/')).map((e) => e.to)
    const keyring = 'apt/uniwork-office-archive-keyring.gpg'
    expect(aptEntries(loadConfig({}))).toEqual([keyring])
    // the repository is not live: the flag is off, so a release build registers no source
    const sourcesFile = resolve(shellRoot, 'build/apt/uniwork-office.sources')
    rmSync(sourcesFile, { force: true })
    for (const flag of [undefined, '', 'false', '1', 'TRUE']) {
      const env = { UNIWORK_RELEASE_CHANNEL: 'dev', UNIWORK_APT_SOURCE: flag }
      const version = `${shellPackage.version}-dev.1`
      const config = withVersion(loadConfig(env, version), version)
      expect(aptEntries(config), String(flag)).toEqual([keyring])
      await config.beforePack({ electronPlatformName: 'linux' })
      expect(existsSync(sourcesFile), String(flag)).toBe(false)
    }
    // the flag alone, without a release channel, ships nothing either
    expect(aptEntries(loadConfig({ UNIWORK_APT_SOURCE: 'true' }))).toEqual([keyring])
    for (const channel of ['dev', 'beta']) {
      const version = `${shellPackage.version}-${channel}.1`
      const env = { UNIWORK_RELEASE_CHANNEL: channel, UNIWORK_APT_SOURCE: 'true' }
      const config = withVersion(loadConfig(env, version), version)
      expect(aptEntries(config)).toEqual([keyring, 'apt/uniwork-office.sources'])
      await config.beforePack({ electronPlatformName: 'linux' })
      // deb822: the managed marker first, the channel as suite, the shipped keyring as Signed-By
      expect(readFileSync(sourcesFile, 'utf8')).toBe(
        [
          '# managed by uniwork-office',
          'Types: deb',
          'URIs: https://uniworkos.com/downloads/office/apt',
          `Suites: ${channel}`,
          'Components: main',
          'Architectures: amd64',
          'Signed-By: /usr/share/keyrings/uniwork-office-archive-keyring.gpg',
          '',
        ].join('\n'),
      )
    }
    rmSync(sourcesFile, { force: true })
  })

  it('declare every sign-in callback scheme for the Linux desktop entry', () => {
    const schemes = (config: BuilderConfig) => config.protocols.flatMap((entry) => entry.schemes)
    expect(schemes(loadConfig({ UNIWORK_RELEASE_CHANNEL: 'dev' }))).toEqual([
      'uniwork',
      'uniwork-office',
      'uniwork-office-dev',
    ])
    expect(schemes(loadConfig({}))).toEqual(['uniwork', 'uniwork-office'])
  })

  it('publish nothing and build only the mac dmgs', () => {
    const config = loadConfig({ UNIWORK_RELEASE_CHANNEL: 'dev', GH_TOKEN: 'token' })
    expect(config.publish).toBeNull()
    expect(config.mac.target.map((entry) => entry.target)).toEqual(['dmg'])
    expect(loadConfig({}).mac.target.map((entry) => entry.target)).toEqual(['dmg', 'zip'])
  })

  it('treat empty signing variables as unset', () => {
    const env: Record<string, string | undefined> = {
      UNIWORK_RELEASE_CHANNEL: 'dev',
      CSC_LINK: '',
      CSC_KEY_PASSWORD: '',
      CSC_NAME: '',
      APPLE_ID: '',
      APPLE_APP_SPECIFIC_PASSWORD: '',
      APPLE_TEAM_ID: '',
    }
    const config = loadConfig(env)
    // electron-builder would take CSC_LINK="" as a certificate path
    for (const key of ['CSC_LINK', 'CSC_KEY_PASSWORD', 'CSC_NAME', 'APPLE_ID']) {
      expect(key in env).toBe(false)
    }
    expect(config.mac.identity).toBe('-')
    expect(config.mac.artifactName).toBe('UniWork-Office_${version}_unsigned_darwin_${arch}.${ext}')
  })

  it('ad-hoc sign the mac app without hardened runtime, notarization or dmg signing', () => {
    const config = loadConfig({ UNIWORK_RELEASE_CHANNEL: 'beta' })
    expect(config.mac.identity).toBe('-')
    expect(config.mac.hardenedRuntime).toBe(false)
    expect(config.mac.notarize).toBe(false)
    expect(config.dmg.sign).toBe(false)
  })

  it('drop the unsigned label and keep real signing once a certificate is configured', () => {
    const config = loadConfig({
      UNIWORK_RELEASE_CHANNEL: 'dev',
      CSC_LINK: 'file:///cert.p12',
      GENOFFICE_WIN_SIGN_MODE: 'test',
    })
    expect(config.nsis.artifactName).toBe('UniWork-Office_${version}_win32_${arch}-setup.${ext}')
    expect(config.mac.artifactName).toBe('UniWork-Office_${version}_darwin_${arch}.${ext}')
    expect(config.mac.identity).toBeUndefined()
    expect(config.mac.notarize).toBe(true)
  })

  it('refuse stable and unknown channels', () => {
    expect(() => loadConfig({ UNIWORK_RELEASE_CHANNEL: 'stable' })).toThrow(/dev, beta/)
    expect(() => loadConfig({ UNIWORK_RELEASE_CHANNEL: 'nightly' })).toThrow(/dev, beta/)
  })

  it('read their update feed from the GitHub releases of the repository UNIWORK_UPDATE_URL names', () => {
    const config = loadConfig({
      UNIWORK_RELEASE_CHANNEL: 'dev',
      UNIWORK_UPDATE_URL: 'https://github.com/UNIAI-TEAM/uniwork-office/',
    })
    expect(config.publish).toEqual([
      { provider: 'github', owner: 'UNIAI-TEAM', repo: 'uniwork-office', channel: 'dev' },
    ])
    const beta = loadConfig({
      UNIWORK_RELEASE_CHANNEL: 'beta',
      UNIWORK_UPDATE_URL: 'https://github.com/UNIAI-TEAM/uniwork-office',
    })
    expect(beta.publish).toEqual([
      { provider: 'github', owner: 'UNIAI-TEAM', repo: 'uniwork-office', channel: 'beta' },
    ])
  })

  it('read the self-hosted generic feed from the channel directory of UNIWORK_UPDATE_URL', () => {
    const base = 'https://uniworkos.com/downloads/office/update'
    for (const channel of ['dev', 'beta']) {
      const config = loadConfig({
        UNIWORK_RELEASE_CHANNEL: channel,
        UNIWORK_UPDATE_URL: `${base}/`,
      })
      expect(config.publish).toEqual([{ provider: 'generic', url: `${base}/${channel}`, channel }])
      // the mac app reads the release list of the same server
      expect(config.extraMetadata?.uniworkReleaseFeed).toEqual({
        manifest: 'https://uniworkos.com/downloads/office/releases.json',
        channel,
      })
      expect(config.mac.publish).toBeNull()
    }
  })

  it('keep stable on its own directory and the default latest channel file', () => {
    const base = 'https://uniworkos.com/downloads/office/update'
    expect(loadConfig({ UNIWORK_UPDATE_URL: base }).publish).toEqual([
      { provider: 'generic', url: `${base}/stable`, channel: 'latest' },
    ])
    // another generic URL stays the prefix as given
    expect(loadConfig({ UNIWORK_UPDATE_URL: `${base}/x` }).publish).toEqual([
      { provider: 'generic', url: `${base}/x`, channel: 'latest' },
    ])
  })

  it('bake no feed into the unsigned mac app (Squirrel.Mac needs a signed one)', () => {
    const config = loadConfig({
      UNIWORK_RELEASE_CHANNEL: 'dev',
      UNIWORK_UPDATE_URL: 'https://github.com/UNIAI-TEAM/uniwork-office',
    })
    expect(config.mac.publish).toBeNull()
    expect(config.mac.target.map((entry) => entry.target)).toEqual(['dmg'])
  })

  it('name the release repository and channel for the mac update notice', () => {
    const config = loadConfig({
      UNIWORK_RELEASE_CHANNEL: 'beta',
      UNIWORK_UPDATE_URL: 'https://github.com/UNIAI-TEAM/uniwork-office/',
    })
    expect(config.extraMetadata?.uniworkReleaseFeed).toEqual({
      owner: 'UNIAI-TEAM',
      repo: 'uniwork-office',
      channel: 'beta',
    })
    // no feed without a github URL or outside a release build
    for (const env of [
      { UNIWORK_RELEASE_CHANNEL: 'dev' },
      { UNIWORK_RELEASE_CHANNEL: 'dev', UNIWORK_UPDATE_URL: 'https://updates.example/office' },
      { UNIWORK_UPDATE_URL: 'https://github.com/UNIAI-TEAM/uniwork-office' },
    ]) {
      expect(loadConfig(env).extraMetadata?.uniworkReleaseFeed).toBeUndefined()
    }
  })

  it('refuse an update URL that is not a plain HTTPS base URL', () => {
    for (const url of [
      'http://github.com/UNIAI-TEAM/uniwork-office',
      'https://user:pass@github.com/UNIAI-TEAM/uniwork-office',
      'https://github.com/UNIAI-TEAM/uniwork-office?x=1',
    ]) {
      expect(() => loadConfig({ UNIWORK_RELEASE_CHANNEL: 'dev', UNIWORK_UPDATE_URL: url })).toThrow(
        /UNIWORK_UPDATE_URL/,
      )
    }
  })

  it('labels an opt-in ARM release without attaching the x64 apt source or binary feed', () => {
    const cfg = loadConfig({
      GENOFFICE_LINUX_ARM64: '1',
      UNIWORK_RELEASE_CHANNEL: 'dev',
      UNIWORK_APT_SOURCE: 'true',
      UNIWORK_UPDATE_URL: 'https://github.com/UNIAI-TEAM/uniwork-office',
    })
    expect(cfg.deb.artifactName).toBe('UniWork-Office_${version}_linux_arm64.${ext}')
    expect(cfg.appImage?.artifactName).toBe(cfg.deb.artifactName)
    expect(cfg.linux.target).toEqual([
      { target: 'AppImage', arch: ['arm64'] },
      { target: 'deb', arch: ['arm64'] },
    ])
    expect(cfg.linux.extraResources.some((r) => r.to.endsWith('.sources'))).toBe(false)
    expect(cfg.linux.publish).toBeNull()
  })

  it('require the <shell version>-<channel>.<n> version at packaging time', async () => {
    const good = `${shellPackage.version}-dev.7`
    await expect(
      withVersion(loadConfig({ UNIWORK_RELEASE_CHANNEL: 'dev' }, good), good).beforePack({
        electronPlatformName: 'linux',
      }),
    ).resolves.toBeUndefined()

    for (const bad of [shellPackage.version, `${shellPackage.version}-beta.7`, '9.9.9-dev.1']) {
      await expect(
        withVersion(loadConfig({ UNIWORK_RELEASE_CHANNEL: 'dev' }, bad), bad).beforePack({
          electronPlatformName: 'linux',
        }),
      ).rejects.toThrow(/release builds need version/)
    }
  })
})

describe('Windows sidecar target', () => {
  const sidecarSource = (config: BuilderConfig) =>
    config.win.extraResources.find((entry) => entry.to === 'native/xlsx-sidecar.exe')?.from

  it('defaults to the MinGW cross-compile output', () => {
    expect(sidecarSource(loadConfig({}))).toContain('/target/x86_64-pc-windows-gnu/release/')
  })

  it('takes the MSVC output on a Windows build host', () => {
    expect(
      sidecarSource(loadConfig({ GENOFFICE_WIN_SIDECAR_TARGET: 'x86_64-pc-windows-msvc' })),
    ).toContain('/target/x86_64-pc-windows-msvc/release/')
  })

  it('refuses other targets', () => {
    expect(() => loadConfig({ GENOFFICE_WIN_SIDECAR_TARGET: 'i686-pc-windows-msvc' })).toThrow(
      /GENOFFICE_WIN_SIDECAR_TARGET/,
    )
  })
})

describe('bundled LibreOffice converter pack', () => {
  it('adds extraResources libreoffice per platform and respects winArm64 BCJ filter', () => {
    const x64Config = loadConfig({})
    expect(x64Config.mac.extraResources).toContainEqual({
      from: 'build/.cache/libreoffice-26.8.2.2/darwin-${arch}/libreoffice',
      to: 'libreoffice',
    })
    expect(x64Config.win.extraResources).toContainEqual({
      from: 'build/.cache/libreoffice-26.8.2.2/win32-x64/libreoffice',
      to: 'libreoffice',
    })
    expect(x64Config.linux.extraResources).toContainEqual({
      from: 'build/.cache/libreoffice-26.8.2.2/linux-${arch}/libreoffice',
      to: 'libreoffice',
    })

    const arm64Env: Record<string, string | undefined> = { GENOFFICE_WIN_ARM64: '1' }
    const arm64Config = loadConfig(arm64Env)
    expect(arm64Env.ELECTRON_BUILDER_7Z_FILTER).toBe('BCJ')
    expect(arm64Config.win.extraResources).toContainEqual({
      from: 'build/.cache/libreoffice-26.8.2.2/win32-arm64/libreoffice',
      to: 'libreoffice',
    })
  })
})
