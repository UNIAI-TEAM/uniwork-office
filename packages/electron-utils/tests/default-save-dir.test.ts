import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('node:fs', async (load) => {
  const fs = await load<typeof import('node:fs')>()
  return { ...fs, accessSync: vi.fn(fs.accessSync) }
})

import {
  configuredDefaultSaveDir,
  peekDefaultSaveDir,
  readDefaultSaveDirSetting,
  resolveDefaultSaveDir,
  uniquePathIn,
} from '../src/index'

let root: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'genoffice-save-dir-'))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('uniquePathIn', () => {
  it('uses only the final name and numbers collisions inside the destination', () => {
    writeFileSync(join(root, 'Tổng hợp.docx'), '')
    writeFileSync(join(root, 'Tổng hợp-2.docx'), '')
    expect(uniquePathIn(root, 'other\\folder/Tổng hợp.docx')).toBe(join(root, 'Tổng hợp-3.docx'))
  })

  it.each(['', '.', '..', 'folder/', 'NUL.docx', 'draft:copy', 'notes.'])(
    'rejects an unusable final name: %j',
    (name) => expect(() => uniquePathIn(root, name)).toThrow(/file name/i),
  )
})

describe('readDefaultSaveDirSetting', () => {
  const settingsPath = () => join(root, 'app-settings.json')

  it('returns the configured absolute path', () => {
    writeFileSync(settingsPath(), JSON.stringify({ defaultSaveDir: '/some/where' }))
    expect(readDefaultSaveDirSetting(settingsPath())).toBe('/some/where')
  })

  it('returns null when the file is missing, corrupt, or the key is absent', () => {
    expect(readDefaultSaveDirSetting(settingsPath())).toBeNull()
    writeFileSync(settingsPath(), 'not json')
    expect(readDefaultSaveDirSetting(settingsPath())).toBeNull()
    writeFileSync(settingsPath(), JSON.stringify({ language: 'en' }))
    expect(readDefaultSaveDirSetting(settingsPath())).toBeNull()
  })

  it('rejects non-string and relative values', () => {
    writeFileSync(settingsPath(), JSON.stringify({ defaultSaveDir: 42 }))
    expect(readDefaultSaveDirSetting(settingsPath())).toBeNull()
    writeFileSync(settingsPath(), JSON.stringify({ defaultSaveDir: 'relative/dir' }))
    expect(readDefaultSaveDirSetting(settingsPath())).toBeNull()
  })
})

describe('resolveDefaultSaveDir', () => {
  it('uses the configured folder when it is usable (creating it on demand)', () => {
    const configured = join(root, 'custom', 'nested')
    const resolved = resolveDefaultSaveDir(configured, join(root, 'fallback'))
    expect(resolved).toBe(configured)
    expect(existsSync(configured)).toBe(true)
  })

  it('creates and returns the fallback when nothing is configured', () => {
    const fallback = join(root, 'Documents', 'UniWork Office')
    expect(resolveDefaultSaveDir(null, fallback)).toBe(fallback)
    expect(existsSync(fallback)).toBe(true)
  })

  it('degrades to the fallback when the configured folder is not writable', () => {
    const readOnly = join(root, 'read-only')
    mkdirSync(readOnly)
    const fallback = join(root, 'fallback')
    // Mode bits cannot deny writes on Windows or to root. Model that single
    // OS access check; the fallback directory is still created and probed.
    vi.mocked(accessSync).mockImplementationOnce(() => {
      throw Object.assign(new Error('permission denied'), { code: 'EACCES' })
    })
    expect(resolveDefaultSaveDir(readOnly, fallback)).toBe(fallback)
    expect(accessSync).toHaveBeenCalledWith(readOnly, constants.W_OK)
    expect(accessSync).toHaveBeenCalledWith(fallback, constants.W_OK)
    expect(existsSync(fallback)).toBe(true)
  })

  it('throws a descriptive error when the fallback itself is unusable', () => {
    const blocker = join(root, 'blocker')
    writeFileSync(blocker, 'x')
    expect(() => resolveDefaultSaveDir(null, blocker)).toThrow(/default save dir not usable/)
  })
})

describe('configuredDefaultSaveDir', () => {
  it('reads the setting from userData/app-settings.json and honors it', () => {
    const userData = join(root, 'userData')
    const documents = join(root, 'Documents')
    mkdirSync(userData, { recursive: true })
    const custom = join(root, 'my-files')
    writeFileSync(join(userData, 'app-settings.json'), JSON.stringify({ defaultSaveDir: custom }))
    const app = {
      getPath: (name: 'userData' | 'documents' | 'home') =>
        name === 'userData' ? userData : documents,
    }
    expect(configuredDefaultSaveDir(app)).toBe(custom)
  })

  it('uses the configured folder without looking up Documents', () => {
    const custom = join(root, 'my-files')
    writeFileSync(join(root, 'app-settings.json'), JSON.stringify({ defaultSaveDir: custom }))
    const app = {
      getPath(name: string) {
        if (name === 'userData') return root
        throw new Error('Unexpected path lookup: ' + name)
      },
    }

    expect(configuredDefaultSaveDir(app)).toBe(custom)
    expect(existsSync(custom)).toBe(true)
  })

  it('uses <home>/UniWork Office when Electron cannot resolve Documents', () => {
    const home = join(root, 'home')
    const app = {
      getPath(name: string) {
        if (name === 'documents') throw new Error("Failed to get 'documents' path")
        return name === 'home' ? home : root
      },
    }

    const fallback = join(home, 'UniWork Office')
    expect(peekDefaultSaveDir(app)).toBe(fallback)
    expect(configuredDefaultSaveDir(app)).toBe(fallback)
    expect(existsSync(fallback)).toBe(true)
  })

  it('falls back to <Documents>/UniWork Office without a setting', () => {
    const userData = join(root, 'userData')
    const documents = join(root, 'Documents')
    mkdirSync(userData, { recursive: true })
    const app = {
      getPath: (name: 'userData' | 'documents' | 'home') =>
        name === 'userData' ? userData : documents,
    }
    expect(configuredDefaultSaveDir(app)).toBe(join(documents, 'UniWork Office'))
    expect(existsSync(join(documents, 'UniWork Office'))).toBe(true)
  })
})

describe('peekDefaultSaveDir', () => {
  const makeApp = (userData: string, documents: string) => ({
    getPath: (name: 'userData' | 'documents' | 'home') =>
      name === 'userData' ? userData : documents,
  })

  it('names the fallback without creating it', () => {
    const userData = join(root, 'userData')
    const documents = join(root, 'Documents')
    mkdirSync(userData, { recursive: true })
    expect(peekDefaultSaveDir(makeApp(userData, documents))).toBe(join(documents, 'UniWork Office'))
    expect(existsSync(documents)).toBe(false)
  })

  it('returns a configured folder, also one that does not exist yet, without creating it', () => {
    const userData = join(root, 'userData')
    mkdirSync(userData, { recursive: true })
    const custom = join(root, 'my-files')
    writeFileSync(join(userData, 'app-settings.json'), JSON.stringify({ defaultSaveDir: custom }))
    expect(peekDefaultSaveDir(makeApp(userData, join(root, 'Documents')))).toBe(custom)
    expect(existsSync(custom)).toBe(false)
  })

  it('degrades to the fallback when the configured path is a file', () => {
    const userData = join(root, 'userData')
    mkdirSync(userData, { recursive: true })
    const blocker = join(root, 'blocker')
    writeFileSync(blocker, 'x')
    writeFileSync(join(userData, 'app-settings.json'), JSON.stringify({ defaultSaveDir: blocker }))
    expect(peekDefaultSaveDir(makeApp(userData, join(root, 'Documents')))).toBe(
      join(root, 'Documents', 'UniWork Office'),
    )
  })
})
