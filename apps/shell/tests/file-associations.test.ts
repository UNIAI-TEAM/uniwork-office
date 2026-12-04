import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { LAUNCHABLE_EXTS } from '../src/main/launch-paths'
import { OFFICE_TYPES } from '../src/main/default-app'

const require = createRequire(import.meta.url)
// Inspect packaging metadata without downloading Electron or compiling OCR
// helpers (same approach as shell-new.test.ts).
function loadConfig(env: Record<string, string> = {}) {
  const configModule = { exports: {} as ReturnType<typeof require> }
  runInNewContext(readFileSync(resolve(import.meta.dirname, '../electron-builder.cjs'), 'utf8'), {
    module: configModule,
    __dirname: resolve(import.meta.dirname, '..'),
    process: { platform: 'linux', arch: 'x64', env },
    require: (id: string) =>
      id === 'node:fs' ? { ...require(id), existsSync: () => true } : require(id),
  })
  return configModule.exports
}
const config = loadConfig()
type Association = {
  ext: string
  name: string
  description?: string
  icon: string
  mimeType: string
  role: string
  rank: string
}

// Exercise the installed builder's real merge rule without constructing a
// packager or invoking any build hooks. Platform lists are appended, not overrides.
const { PlatformPackager } = require('app-builder-lib')
const associationsGetter = Object.getOwnPropertyDescriptor(
  PlatformPackager.prototype,
  'fileAssociations',
)!.get!
function effectiveAssociations(platform: 'win' | 'mac' | 'linux', build = config): Association[] {
  return associationsGetter.call({ config: build, platformSpecificBuildOptions: build[platform] })
}

describe('packaged file associations', () => {
  it.each(['mac', 'linux'] as const)(
    'declares every launchable format exactly once in the effective %s associations',
    (platform) => {
      const declaredExts = effectiveAssociations(platform).map((entry) => entry.ext)
      expect(new Set(declaredExts)).toEqual(new Set(LAUNCHABLE_EXTS))
      expect(declaredExts).toHaveLength(LAUNCHABLE_EXTS.length)
    },
  )

  it.each(['x64', 'arm64'])(
    'keeps TXT/JSON out of effective Windows %s default associations and preserves every other type',
    (arch) => {
      const build = loadConfig({ GENOFFICE_WIN_ARM64: arch === 'arm64' ? '1' : '0' })
      expect(build.win.target[0].arch).toEqual([arch])
      const declaredExts = effectiveAssociations('win', build).map((entry) => entry.ext)
      const defaults = LAUNCHABLE_EXTS.filter((ext) => ext !== 'txt' && ext !== 'json')
      expect(new Set(declaredExts)).toEqual(new Set(defaults))
      expect(declaredExts).toHaveLength(defaults.length)
    },
  )

  it('keeps all document metadata identical across the effective macOS/Linux architecture variants', () => {
    const variants = [
      loadConfig({ GENOFFICE_MAC_X64: '1' }),
      loadConfig({ GENOFFICE_LINUX_ARM64: '1' }),
    ]
    for (const build of variants) {
      expect(effectiveAssociations('mac', build)).toEqual(effectiveAssociations('mac'))
      expect(effectiveAssociations('linux', build)).toEqual(effectiveAssociations('mac'))
    }
    for (const entry of effectiveAssociations('mac')) expect(entry.rank).toBe('Alternate')
  })

  it.each([
    ['txt', 'Text Document', 'text/plain'],
    ['json', 'JSON Document', 'application/json'],
  ])('retains the %s label, MIME type and document icon for Open With', (ext, name, mimeType) => {
    for (const platform of ['mac', 'linux'] as const) {
      expect(effectiveAssociations(platform).find((entry) => entry.ext === ext)).toEqual({
        ext,
        name,
        description: name,
        role: 'Editor',
        rank: 'Alternate',
        icon: ext,
        mimeType,
      })
    }
    const icon = config.win.extraResources.find(
      (entry: { to: string }) => entry.to === `${ext}.ico`,
    )
    expect(icon, `Windows Open With icon for .${ext}`).toBeDefined()
    expect(readFileSync(resolve(import.meta.dirname, '..', icon.from)).subarray(0, 4)).toEqual(
      Buffer.from([0, 0, 1, 0]),
    )
  })

  it('keeps the explicit Make default action limited to the existing Office types', () => {
    expect(OFFICE_TYPES.map((entry) => entry.ext)).toEqual(['docx', 'xlsx', 'xlsm', 'xls', 'pptx'])
  })

  it('gives every association the mimeType the Linux desktop entry needs', () => {
    for (const association of effectiveAssociations('linux')) {
      expect(
        association.mimeType,
        `.${association.ext} declares no mimeType — the Linux target drops it`,
      ).toBeTruthy()
    }
  })

  it('registers the six OpenDocument formats as rank Alternate with plain descriptions and matching Linux MimeType entries', () => {
    const expectedOdf = [
      {
        ext: 'ods',
        name: 'OpenDocument Spreadsheet',
        description: 'OpenDocument Spreadsheet',
        role: 'Editor',
        rank: 'Alternate',
        icon: 'xlsx',
        mimeType: 'application/vnd.oasis.opendocument.spreadsheet',
      },
      {
        ext: 'ots',
        name: 'OpenDocument Spreadsheet Template',
        description: 'OpenDocument Spreadsheet Template',
        role: 'Editor',
        rank: 'Alternate',
        icon: 'xlsx',
        mimeType: 'application/vnd.oasis.opendocument.spreadsheet-template',
      },
      {
        ext: 'odt',
        name: 'OpenDocument Text',
        description: 'OpenDocument Text',
        role: 'Editor',
        rank: 'Alternate',
        icon: 'docx',
        mimeType: 'application/vnd.oasis.opendocument.text',
      },
      {
        ext: 'ott',
        name: 'OpenDocument Text Template',
        description: 'OpenDocument Text Template',
        role: 'Editor',
        rank: 'Alternate',
        icon: 'docx',
        mimeType: 'application/vnd.oasis.opendocument.text-template',
      },
      {
        ext: 'odp',
        name: 'OpenDocument Presentation',
        description: 'OpenDocument Presentation',
        role: 'Editor',
        rank: 'Alternate',
        icon: 'pptx',
        mimeType: 'application/vnd.oasis.opendocument.presentation',
      },
      {
        ext: 'otp',
        name: 'OpenDocument Presentation Template',
        description: 'OpenDocument Presentation Template',
        role: 'Editor',
        rank: 'Alternate',
        icon: 'pptx',
        mimeType: 'application/vnd.oasis.opendocument.presentation-template',
      },
    ]

    const repoRoot = resolve(import.meta.dirname, '../../..')
    const flatpakDesktop = readFileSync(
      resolve(repoRoot, 'packaging/flatpak/com.genoffice.app.desktop'),
      'utf8',
    )
    const nixRecipe = readFileSync(resolve(repoRoot, 'packaging/nix/genoffice.nix'), 'utf8')
    const flatpakMetainfo = readFileSync(
      resolve(repoRoot, 'packaging/flatpak/com.genoffice.app.metainfo.xml'),
      'utf8',
    )
    const flatpakMimes = (flatpakDesktop.match(/^MimeType=(.+)$/m)?.[1] ?? '')
      .split(';')
      .filter(Boolean)
    const nixMimes = (nixRecipe.match(/^\s*MimeType=(.+)$/m)?.[1] ?? '').split(';').filter(Boolean)

    for (const expected of expectedOdf) {
      expect(LAUNCHABLE_EXTS).toContain(expected.ext)
      const entry = config.fileAssociations.find(
        (item: { ext: string }) => item.ext === expected.ext,
      )
      expect(entry).toEqual(expected)
      expect(flatpakMimes).toContain(expected.mimeType)
      expect(nixMimes).toContain(expected.mimeType)
      expect(flatpakMetainfo).toContain(`<mediatype type="${expected.mimeType}" />`)
      expect(OFFICE_TYPES.some((t) => t.ext === expected.ext || t.mime === expected.mimeType)).toBe(
        false,
      )
    }
  })
})
