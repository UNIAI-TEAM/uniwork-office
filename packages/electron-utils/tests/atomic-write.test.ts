import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  realpathSync,
  mkdirSync,
  chmodSync,
  fsyncSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
  utimesSync,
} from 'node:fs'
import { copyFile, link, open, rename, writeFile } from 'node:fs/promises'
import { tmpdir, userInfo } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  atomicCopyFile,
  atomicCopyFileExclusive,
  atomicWriteFile,
  atomicWriteVia,
  withExclusiveFileWriter,
  writeJsonAtomic,
} from '../src/atomic-write'

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual: typeof import('node:fs/promises') = await importOriginal()
  return {
    ...actual,
    rename: vi.fn(actual.rename),
    link: vi.fn(actual.link),
    open: vi.fn(actual.open),
    writeFile: vi.fn(actual.writeFile),
    copyFile: vi.fn(actual.copyFile),
  }
})

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return {
    ...actual,
    writeFileSync: vi.fn(actual.writeFileSync),
    openSync: vi.fn(actual.openSync),
    renameSync: vi.fn(actual.renameSync),
    fsyncSync: vi.fn(actual.fsyncSync),
  }
})

const hostPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!
// the in-place save keeps its state under the user's home; not the real one here
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  const home = `${actual.tmpdir()}/eu-aw-home-${process.pid}`
  return { ...actual, userInfo: vi.fn(() => ({ ...actual.userInfo(), homedir: home })) }
})
const stateRoot = () => join(userInfo().homedir, '.uniwork-office', 'save-recovery')

let dir = ''

afterEach(() => {
  Object.defineProperty(process, 'platform', hostPlatform)
  if (dir) rmSync(dir, { recursive: true, force: true })
  dir = ''
  vi.clearAllMocks()
})

const errnoError = (code: string) => Object.assign(new Error(`${code}: injected`), { code })

describe('atomicWriteFile', () => {
  it('fsyncs the temp file before the rename publishes it', async () => {
    dir = mkdtempSync(join(tmpdir(), 'eu-aw-'))
    const target = join(dir, 'a.docx')
    writeFileSync(target, 'old')
    const order: string[] = []
    const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    vi.mocked(open).mockImplementationOnce(async (...args) => {
      const handle = await actual.open(...(args as Parameters<typeof actual.open>))
      const sync = handle.sync.bind(handle)
      handle.sync = async () => {
        order.push('sync')
        await sync()
      }
      return handle
    })
    vi.mocked(rename).mockImplementationOnce(async (from, to) => {
      order.push('rename')
      await actual.rename(from, to)
    })
    await atomicWriteFile(target, Buffer.from('new'))
    expect(order).toEqual(['sync', 'rename'])
    expect(readFileSync(target, 'utf8')).toBe('new')
    expect(readdirSync(dir)).toEqual(['a.docx'])
  })

  // OneDrive/AV-locked folders refuse fsync: the bytes are written, so the save must still land
  it('tolerates a refused flush and still renames atomically', async () => {
    dir = mkdtempSync(join(tmpdir(), 'eu-aw-'))
    const target = join(dir, 'a.docx')
    writeFileSync(target, 'old')
    vi.mocked(open).mockRejectedValueOnce(errnoError('EPERM'))
    await atomicWriteFile(target, Buffer.from('new'))
    expect(readFileSync(target, 'utf8')).toBe('new')
    expect(readdirSync(dir)).toEqual(['a.docx'])
  })

  it('surfaces a non-tolerated flush failure and leaves the target intact', async () => {
    dir = mkdtempSync(join(tmpdir(), 'eu-aw-'))
    const target = join(dir, 'a.docx')
    writeFileSync(target, 'old')
    vi.mocked(open).mockRejectedValueOnce(errnoError('EIO'))
    await expect(atomicWriteFile(target, Buffer.from('new'))).rejects.toThrow('EIO')
    expect(readFileSync(target, 'utf8')).toBe('old')
    expect(readdirSync(dir)).toEqual(['a.docx'])
  })

  it('retries a locked rename, then falls back to an in-place write', async () => {
    dir = mkdtempSync(join(tmpdir(), 'eu-aw-'))
    const target = join(dir, 'a.docx')
    writeFileSync(target, 'old')
    for (let i = 0; i < 5; i += 1) vi.mocked(rename).mockRejectedValueOnce(errnoError('EPERM'))
    await atomicWriteFile(target, Buffer.from('new'))
    expect(readFileSync(target, 'utf8')).toBe('new')
    expect(readdirSync(dir)).toEqual(['a.docx'])
  })

  // A gvfs SMB share refuses rename-over-existing with EEXIST — outside the
  // Windows retry set. The save must still land through the in-place fallback.
  it('falls back to an in-place write when the mount refuses the rename', async () => {
    dir = mkdtempSync(join(tmpdir(), 'eu-aw-'))
    const target = join(dir, 'a.docx')
    writeFileSync(target, 'old')
    vi.mocked(rename).mockRejectedValueOnce(errnoError('EEXIST'))
    await atomicWriteFile(target, Buffer.from('new'))
    expect(readFileSync(target, 'utf8')).toBe('new')
    expect(readdirSync(dir)).toEqual(['a.docx'])
  })

  it('surfaces the fallback write failure and keeps the completed temp', async () => {
    dir = mkdtempSync(join(tmpdir(), 'eu-aw-'))
    const target = join(dir, 'a.docx')
    writeFileSync(target, 'old')
    vi.mocked(rename).mockRejectedValueOnce(errnoError('EEXIST'))
    const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    // call 1 writes the temp for real, call 2 is the in-place fallback (fails)
    vi.mocked(writeFile).mockImplementationOnce((...args) =>
      actual.writeFile(...(args as Parameters<typeof actual.writeFile>)),
    )
    vi.mocked(writeFile).mockRejectedValueOnce(errnoError('EACCES'))
    await expect(atomicWriteFile(target, Buffer.from('new'))).rejects.toThrow('EACCES')
    expect(readFileSync(target, 'utf8')).toBe('old')
    // the fallback failed, so the completed temp is kept as the rescue copy
    const leftovers = readdirSync(dir).sort()
    expect(leftovers).toHaveLength(2)
    expect(leftovers[0]).toBe('a.docx')
    expect(leftovers[1]).toBe('a.docx.unsaved.tmp')
  })

  // A save that keeps failing (the document is open in another program, and
  // the autosave retries it every 30s) must not leave a new file beside the
  // document on every attempt: the user's folder fills with them
  // (genoffice#2567).
  it('replaces the rescue copy when the save keeps failing', async () => {
    dir = mkdtempSync(join(tmpdir(), 'eu-aw-'))
    const target = join(dir, 'a.docx')
    writeFileSync(target, 'old')
    const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    vi.mocked(rename).mockRejectedValue(errnoError('EEXIST'))
    // every attempt: the temp write lands, the in-place fallback does not
    vi.mocked(writeFile).mockImplementation(async (...args) => {
      if (vi.mocked(writeFile).mock.calls.length % 2 === 1) {
        return actual.writeFile(...(args as Parameters<typeof actual.writeFile>))
      }
      throw errnoError('EACCES')
    })

    for (const bytes of ['one', 'two', 'three']) {
      await expect(atomicWriteFile(target, Buffer.from(bytes))).rejects.toThrow('EACCES')
    }

    expect(readFileSync(target, 'utf8')).toBe('old')
    // one rescue copy, holding the newest bytes — not one per attempt
    const leftovers = readdirSync(dir).sort()
    expect(leftovers).toHaveLength(2)
    expect(leftovers[1]).toBe('a.docx.unsaved.tmp')
    expect(readFileSync(join(dir, leftovers[1]!), 'utf8')).toBe('three')
  })

  // The rescue copy is stale once the save lands: the document holds the
  // bytes, so the leftover beside it must go.
  it('removes the rescue copy once a later save lands', async () => {
    dir = mkdtempSync(join(tmpdir(), 'eu-aw-'))
    const target = join(dir, 'a.docx')
    writeFileSync(target, 'old')
    const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    vi.mocked(rename).mockRejectedValueOnce(errnoError('EEXIST'))
    vi.mocked(writeFile).mockImplementationOnce((...args) =>
      actual.writeFile(...(args as Parameters<typeof actual.writeFile>)),
    )
    vi.mocked(writeFile).mockRejectedValueOnce(errnoError('EACCES'))
    await expect(atomicWriteFile(target, Buffer.from('new'))).rejects.toThrow('EACCES')
    expect(readdirSync(dir).sort()).toEqual(['a.docx', 'a.docx.unsaved.tmp'])

    // the next attempt lands: the document now holds the bytes, so the
    // rescue copy beside it is stale
    vi.mocked(rename).mockReset()
    vi.mocked(rename).mockImplementation(async (from, to) => {
      await actual.rename(from, to)
    })
    await atomicWriteFile(target, Buffer.from('newer'))
    expect(readFileSync(target, 'utf8')).toBe('newer')
    expect(readdirSync(dir).sort()).toEqual(['a.docx'])
  })
})

describe('atomicCopyFile', () => {
  it('publishes the staged bytes when the source changes before the fallback', async () => {
    dir = mkdtempSync(join(tmpdir(), 'eu-stage-'))
    const source = join(dir, 'source.docx')
    const target = join(dir, 'copy.docx')
    writeFileSync(source, 'staged')
    Object.defineProperty(process, 'platform', { ...hostPlatform, value: 'linux' })
    vi.mocked(copyFile).mockRejectedValueOnce(errnoError('ENOTSUP'))
    vi.mocked(rename).mockImplementationOnce(async () => {
      writeFileSync(source, 'later revision')
      throw errnoError('EEXIST')
    })
    await atomicCopyFile(source, target)
    expect(readFileSync(target, 'utf8')).toBe('staged')
    expect(readdirSync(dir).sort()).toEqual(['copy.docx', 'source.docx'])
  })

  it('fsyncs the copied temp file before the rename publishes it', async () => {
    dir = mkdtempSync(join(tmpdir(), 'eu-ac-'))
    const source = join(dir, 'a.pdf')
    const target = join(dir, 'b.pdf')
    writeFileSync(source, 'pdf-bytes')
    writeFileSync(target, 'old')
    const order: string[] = []
    const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    vi.mocked(open).mockImplementationOnce(async (...args) => {
      const handle = await actual.open(...(args as Parameters<typeof actual.open>))
      const sync = handle.sync.bind(handle)
      handle.sync = async () => {
        order.push('sync')
        await sync()
      }
      return handle
    })
    vi.mocked(rename).mockImplementationOnce(async (from, to) => {
      order.push('rename')
      await actual.rename(from, to)
    })
    await atomicCopyFile(source, target)
    expect(order).toEqual(['sync', 'rename'])
    expect(readFileSync(target, 'utf8')).toBe('pdf-bytes')
    expect(readdirSync(dir).sort()).toEqual(['a.pdf', 'b.pdf'])
  })

  // the same tolerated-flush contract as atomicWriteFile
  it('tolerates a refused flush and still publishes the copy', async () => {
    dir = mkdtempSync(join(tmpdir(), 'eu-ac-'))
    const source = join(dir, 'a.pdf')
    const target = join(dir, 'b.pdf')
    writeFileSync(source, 'pdf-bytes')
    writeFileSync(target, 'old')
    vi.mocked(open).mockRejectedValueOnce(errnoError('EPERM'))
    await atomicCopyFile(source, target)
    expect(readFileSync(target, 'utf8')).toBe('pdf-bytes')
    expect(readdirSync(dir).sort()).toEqual(['a.pdf', 'b.pdf'])
  })

  it('leaves the target intact and drops no temp when the source is missing', async () => {
    dir = mkdtempSync(join(tmpdir(), 'eu-ac-'))
    const target = join(dir, 'b.pdf')
    writeFileSync(target, 'old')
    await expect(atomicCopyFile(join(dir, 'nope.pdf'), target)).rejects.toThrow()
    expect(readFileSync(target, 'utf8')).toBe('old')
    expect(readdirSync(dir)).toEqual(['b.pdf'])
  })

  // Same fallback contract as atomicWriteFile: a mount that refuses
  // rename-over-existing still receives the copy, written in place.
  it('falls back to an in-place copy when the mount refuses the rename', async () => {
    dir = mkdtempSync(join(tmpdir(), 'eu-ac-'))
    const source = join(dir, 'a.pdf')
    const target = join(dir, 'b.pdf')
    writeFileSync(source, 'pdf-bytes')
    writeFileSync(target, 'old')
    vi.mocked(rename).mockRejectedValueOnce(errnoError('EEXIST'))
    await atomicCopyFile(source, target)
    expect(readFileSync(target, 'utf8')).toBe('pdf-bytes')
    expect(readdirSync(dir).sort()).toEqual(['a.pdf', 'b.pdf'])
  })
})

// A streamed deck save (JSZip → createWriteStream) cannot go through the
// Buffer-taking atomicWriteFile; the writer fills the temp itself and the same
// sync → rename → in-place fallback contract publishes it (genoffice#2123).
describe('atomicWriteVia', () => {
  it('hands the writer a sibling temp, then fsyncs it before the rename publishes it', async () => {
    dir = mkdtempSync(join(tmpdir(), 'eu-av-'))
    const target = join(dir, 'a.pptx')
    writeFileSync(target, 'old')
    const order: string[] = []
    const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    vi.mocked(open).mockImplementationOnce(async (...args) => {
      const handle = await actual.open(...(args as Parameters<typeof actual.open>))
      const sync = handle.sync.bind(handle)
      handle.sync = async () => {
        order.push('sync')
        await sync()
      }
      return handle
    })
    vi.mocked(rename).mockImplementationOnce(async (from, to) => {
      order.push('rename')
      await actual.rename(from, to)
    })
    await atomicWriteVia(target, async (tempPath) => {
      order.push('write')
      // beside the target, so the rename stays on one filesystem; never the target itself
      expect(dirname(tempPath)).toBe(dir)
      expect(tempPath).not.toBe(target)
      expect(basename(tempPath)).toMatch(/a\.pptx\..{12}\.tmp$/)
      expect(readFileSync(target, 'utf8')).toBe('old')
      await actual.writeFile(tempPath, 'new')
    })
    expect(order).toEqual(['write', 'sync', 'rename'])
    expect(readFileSync(target, 'utf8')).toBe('new')
    expect(readdirSync(dir)).toEqual(['a.pptx'])
  })

  // The regression: the stream used to open the deck itself with 'w', so a
  // save that died mid-way left a truncated .pptx with no copy to fall back to.
  it('a writer that dies part-way leaves the previous file intact and no temp behind', async () => {
    dir = mkdtempSync(join(tmpdir(), 'eu-av-'))
    const target = join(dir, 'a.pptx')
    writeFileSync(target, 'the whole old deck')
    const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    await expect(
      atomicWriteVia(target, async (tempPath) => {
        await actual.writeFile(tempPath, 'half a new d')
        throw errnoError('EIO')
      }),
    ).rejects.toThrow('EIO')
    expect(readFileSync(target, 'utf8')).toBe('the whole old deck')
    expect(readdirSync(dir)).toEqual(['a.pptx'])
  })

  it('tolerates a refused flush and still renames atomically', async () => {
    dir = mkdtempSync(join(tmpdir(), 'eu-av-'))
    const target = join(dir, 'a.pptx')
    writeFileSync(target, 'old')
    const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    vi.mocked(open).mockRejectedValueOnce(errnoError('EPERM'))
    await atomicWriteVia(target, (tempPath) => actual.writeFile(tempPath, 'new'))
    expect(readFileSync(target, 'utf8')).toBe('new')
    expect(readdirSync(dir)).toEqual(['a.pptx'])
  })

  // Same fallback contract as atomicWriteFile (#1878): a mount that refuses
  // rename-over-existing still receives the completed temp, copied in place.
  it('falls back to an in-place copy when the mount refuses the rename', async () => {
    dir = mkdtempSync(join(tmpdir(), 'eu-av-'))
    const target = join(dir, 'a.pptx')
    writeFileSync(target, 'old')
    const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    vi.mocked(rename).mockRejectedValueOnce(errnoError('EEXIST'))
    await atomicWriteVia(target, (tempPath) => actual.writeFile(tempPath, 'new'))
    expect(readFileSync(target, 'utf8')).toBe('new')
    expect(readdirSync(dir)).toEqual(['a.pptx'])
  })

  it('surfaces a Windows copy failure and keeps the completed temp', async () => {
    Object.defineProperty(process, 'platform', { ...hostPlatform, value: 'win32' })
    dir = mkdtempSync(join(tmpdir(), 'eu-av-'))
    const target = join(dir, 'a.pptx')
    writeFileSync(target, 'old')
    const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    vi.mocked(rename).mockRejectedValueOnce(errnoError('EEXIST'))
    vi.mocked(copyFile).mockRejectedValueOnce(errnoError('EACCES'))
    await expect(
      atomicWriteVia(target, (tempPath) => actual.writeFile(tempPath, 'new')),
    ).rejects.toThrow('EACCES')
    expect(readFileSync(target, 'utf8')).toBe('old')
    // the fallback failed, so the completed temp is kept as the rescue copy
    const leftovers = readdirSync(dir).sort((a, b) => a.length - b.length)
    expect(leftovers).toHaveLength(2)
    expect(leftovers[0]).toBe('a.pptx')
    expect(leftovers[1]).toBe('a.pptx.unsaved.tmp')
    expect(readFileSync(join(dir, leftovers[1]!), 'utf8')).toBe('new')
  })

  it.skipIf(process.platform === 'win32')(
    'preserves an existing 0600 target permission bits under umask 022',
    async () => {
      dir = mkdtempSync(join(tmpdir(), 'eu-av-'))
      const target = join(dir, 'a.pptx')
      writeFileSync(target, 'old')
      chmodSync(target, 0o600)
      const prevUmask = process.umask(0o022)
      try {
        await atomicWriteVia(target, async (tempPath) => {
          writeFileSync(tempPath, 'new')
        })
      } finally {
        process.umask(prevUmask)
      }
      expect(readFileSync(target, 'utf8')).toBe('new')
      expect(statSync(target).mode & 0o777).toBe(0o600)
    },
  )
})

describe('atomicCopyFileExclusive', () => {
  it('publishes via hard link and cleans up the temp file', async () => {
    dir = mkdtempSync(join(tmpdir(), 'eu-ace-'))
    const source = join(dir, 'a.pdf')
    const target = join(dir, 'b.pdf')
    writeFileSync(source, 'pdf-bytes')
    await atomicCopyFileExclusive(source, target)
    expect(readFileSync(target, 'utf8')).toBe('pdf-bytes')
    expect(readdirSync(dir).sort()).toEqual(['a.pdf', 'b.pdf'])
  })

  it('rejects with EEXIST without replacing an existing target or leaving a temp file', async () => {
    dir = mkdtempSync(join(tmpdir(), 'eu-ace-'))
    const source = join(dir, 'a.pdf')
    const target = join(dir, 'b.pdf')
    writeFileSync(source, 'new-bytes')
    writeFileSync(target, 'existing-bytes')
    await expect(atomicCopyFileExclusive(source, target)).rejects.toMatchObject({ code: 'EEXIST' })
    expect(readFileSync(target, 'utf8')).toBe('existing-bytes')
    expect(readdirSync(dir).sort()).toEqual(['a.pdf', 'b.pdf'])
  })

  it('falls back to COPYFILE_EXCL when the filesystem does not support hard links', async () => {
    dir = mkdtempSync(join(tmpdir(), 'eu-ace-'))
    const source = join(dir, 'a.pdf')
    const target = join(dir, 'b.pdf')
    writeFileSync(source, 'pdf-bytes')
    vi.mocked(link).mockRejectedValueOnce(errnoError('EPERM'))
    await atomicCopyFileExclusive(source, target)
    expect(readFileSync(target, 'utf8')).toBe('pdf-bytes')
    expect(readdirSync(dir).sort()).toEqual(['a.pdf', 'b.pdf'])

    writeFileSync(source, 'later-bytes')
    vi.mocked(link).mockRejectedValueOnce(errnoError('EPERM'))
    await expect(atomicCopyFileExclusive(source, target)).rejects.toMatchObject({ code: 'EEXIST' })
    expect(readFileSync(target, 'utf8')).toBe('pdf-bytes')
  })

  it('falls back to COPYFILE_EXCL on Windows exFAT EISDIR and rethrows EISDIR on non-win32', async () => {
    dir = mkdtempSync(join(tmpdir(), 'eu-ace-'))
    const source = join(dir, 'a.pdf')
    const target = join(dir, 'b.pdf')
    writeFileSync(source, 'pdf-bytes')
    const origPlatform = Object.getOwnPropertyDescriptor(process, 'platform')
    try {
      Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
      vi.mocked(link).mockRejectedValueOnce(errnoError('EISDIR'))
      await atomicCopyFileExclusive(source, target)
      expect(readFileSync(target, 'utf8')).toBe('pdf-bytes')
      expect(readdirSync(dir).sort()).toEqual(['a.pdf', 'b.pdf'])

      writeFileSync(source, 'later-bytes')
      vi.mocked(link).mockRejectedValueOnce(errnoError('EISDIR'))
      await expect(atomicCopyFileExclusive(source, target)).rejects.toMatchObject({
        code: 'EEXIST',
      })
      expect(readFileSync(target, 'utf8')).toBe('pdf-bytes')
      expect(readdirSync(dir).sort()).toEqual(['a.pdf', 'b.pdf'])

      Object.defineProperty(process, 'platform', { value: 'linux', configurable: true })
      const nonWinTarget = join(dir, 'c.pdf')
      vi.mocked(link).mockRejectedValueOnce(errnoError('EISDIR'))
      await expect(atomicCopyFileExclusive(source, nonWinTarget)).rejects.toMatchObject({
        code: 'EISDIR',
      })
      expect(readdirSync(dir).sort()).toEqual(['a.pdf', 'b.pdf'])
    } finally {
      if (origPlatform) Object.defineProperty(process, 'platform', origPlatform)
    }
  })
})

describe('withExclusiveFileWriter', () => {
  it('writes a new file on a Windows drive without hard links and still refuses a taken name', async () => {
    dir = mkdtempSync(join(tmpdir(), 'eu-efw-'))
    const target = join(dir, 'new.docx')
    const save = (text: string) =>
      withExclusiveFileWriter(dir, (write) => write(() => target, Buffer.from(text), false))
    const origPlatform = Object.getOwnPropertyDescriptor(process, 'platform')
    try {
      Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
      // an earlier test leaves its failing writeFile in place
      vi.mocked(writeFile).mockReset()
      vi.mocked(link).mockRejectedValue(errnoError('EISDIR'))
      expect(await save('first')).toBe(target)
      await expect(save('second')).rejects.toMatchObject({ code: 'EEXIST' })
      expect(readFileSync(target, 'utf8')).toBe('first')
      expect(readdirSync(dir)).toEqual(['new.docx'])
    } finally {
      vi.mocked(link).mockReset()
      if (origPlatform) Object.defineProperty(process, 'platform', origPlatform)
    }
  })
})

describe('writeJsonAtomic', () => {
  it('replaces the file and leaves no temp behind', () => {
    dir = mkdtempSync(join(tmpdir(), 'eu-json-'))
    const target = join(dir, 'state', 'recent.json')
    writeJsonAtomic(target, ['a'])
    writeJsonAtomic(target, ['b', 'a'])
    expect(JSON.parse(readFileSync(target, 'utf8'))).toEqual(['b', 'a'])
    expect(readdirSync(join(dir, 'state'))).toEqual(['recent.json'])
  })

  // Simulates a write interrupted after truncation: the previous state must survive
  it('keeps the previous state when the write dies half-way', () => {
    dir = mkdtempSync(join(tmpdir(), 'eu-json-'))
    const target = join(dir, 'starred.json')
    writeJsonAtomic(target, ['keep'])
    const actual = vi.mocked(writeFileSync).getMockImplementation()!
    vi.mocked(writeFileSync).mockImplementationOnce((path, _data, options) => {
      actual(path, '', options)
      throw errnoError('EIO')
    })
    expect(() => writeJsonAtomic(target, ['lost'])).toThrow('EIO')
    expect(JSON.parse(readFileSync(target, 'utf8'))).toEqual(['keep'])
    expect(readdirSync(dir)).toEqual(['starred.json'])
  })

  it('keeps the previous state when the rename fails', () => {
    dir = mkdtempSync(join(tmpdir(), 'eu-json-'))
    const target = join(dir, 'ai-settings.json')
    writeJsonAtomic(target, { provider: 'a' })
    vi.mocked(renameSync).mockImplementationOnce(() => {
      throw errnoError('EXDEV')
    })
    expect(() => writeJsonAtomic(target, { provider: 'b' })).toThrow('EXDEV')
    expect(JSON.parse(readFileSync(target, 'utf8'))).toEqual({ provider: 'a' })
    expect(readdirSync(dir)).toEqual(['ai-settings.json'])
  })

  it('retries a locked rename, then falls back to an in-place write', () => {
    dir = mkdtempSync(join(tmpdir(), 'eu-json-'))
    const target = join(dir, 'recent.json')
    writeJsonAtomic(target, ['old'])
    const locked = () => {
      throw errnoError('EPERM')
    }
    vi.mocked(renameSync).mockImplementationOnce(locked).mockImplementationOnce(locked)
    writeJsonAtomic(target, ['retried'])
    expect(vi.mocked(renameSync)).toHaveBeenCalledTimes(4)
    for (let i = 0; i < 5; i += 1) vi.mocked(renameSync).mockImplementationOnce(locked)
    writeJsonAtomic(target, ['fallback'])
    expect(JSON.parse(readFileSync(target, 'utf8'))).toEqual(['fallback'])
    expect(readdirSync(dir)).toEqual(['recent.json'])
  })

  it('tolerates a refused fsync on the temp file', () => {
    dir = mkdtempSync(join(tmpdir(), 'eu-json-'))
    const target = join(dir, 'ai-settings.json')
    vi.mocked(fsyncSync).mockImplementationOnce(() => {
      throw errnoError('EINVAL')
    })
    writeJsonAtomic(target, { ok: true })
    expect(JSON.parse(readFileSync(target, 'utf8'))).toEqual({ ok: true })
  })

  it('cleans up the staged bytes when both rename and the fallback are refused', () => {
    dir = mkdtempSync(join(tmpdir(), 'eu-json-'))
    const target = join(dir, 'ai-settings.json')
    writeJsonAtomic(target, { ok: true })
    for (let i = 0; i < 5; i++)
      vi.mocked(renameSync).mockImplementationOnce(() => {
        throw errnoError('EPERM')
      })
    const real = vi.mocked(openSync).getMockImplementation()!
    vi.mocked(openSync)
      .mockImplementationOnce(real)
      .mockImplementationOnce(() => {
        throw errnoError('EACCES')
      })
    expect(() => writeJsonAtomic(target, { ok: false })).toThrow('EACCES')
    expect(JSON.parse(readFileSync(target, 'utf8'))).toEqual({ ok: true })
    expect(readdirSync(dir)).toEqual(['ai-settings.json'])
  })

  it('retains the complete new JSON if an in-place write failed after truncation', () => {
    dir = mkdtempSync(join(tmpdir(), 'eu-json-'))
    const target = join(dir, 'ai-settings.json')
    writeJsonAtomic(target, { old: true })
    const locked = () => {
      throw errnoError('EPERM')
    }
    for (let i = 0; i < 5; i++) vi.mocked(renameSync).mockImplementationOnce(locked)
    const write = vi.mocked(writeFileSync).getMockImplementation()!
    vi.mocked(writeFileSync)
      .mockImplementationOnce(write)
      .mockImplementationOnce((fd) => {
        write(fd, '{')
        throw errnoError('EIO')
      })
    expect(() => writeJsonAtomic(target, { new: true })).toThrow('EIO')
    expect(readFileSync(target, 'utf8')).toBe('{')
    const staged = readdirSync(dir).filter((name) => name !== basename(target))
    expect(staged).toHaveLength(1)
    expect(JSON.parse(readFileSync(join(dir, staged[0]!), 'utf8'))).toEqual({ new: true })
  })

  it('does not overwrite the target when the staging write itself was refused', () => {
    dir = mkdtempSync(join(tmpdir(), 'eu-json-'))
    const target = join(dir, 'ai-settings.json')
    writeJsonAtomic(target, { ok: true })
    vi.mocked(writeFileSync).mockImplementationOnce(() => {
      throw errnoError('EPERM')
    })
    expect(() => writeJsonAtomic(target, { ok: false })).toThrow('EPERM')
    expect(JSON.parse(readFileSync(target, 'utf8'))).toEqual({ ok: true })
    expect(readdirSync(dir)).toEqual(['ai-settings.json'])
  })
})

// Windows has no folder mode to refuse a new file with, and root is refused nothing.
describe.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'a folder that takes no new file, around a document that takes a write',
  () => {
    const lockedFolder = (): string => {
      dir = mkdtempSync(join(tmpdir(), 'eu-ro-'))
      const target = join(dir, 'a.docx')
      writeFileSync(target, 'old')
      chmodSync(dir, 0o555)
      return target
    }
    const stagedLeft = () => (existsSync(stateRoot()) ? readdirSync(stateRoot()) : [])
    /** Opening a path that `matches` for writing fails; every other open is real. */
    const refuseWriteOpen = async (matches: (path: string) => boolean, code: string) => {
      const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
      vi.mocked(open).mockImplementation(async (...args) => {
        if (matches(String(args[0])) && (args[1] === 'w' || args[1] === 'wx'))
          throw errnoError(code)
        return actual.open(...(args as Parameters<typeof actual.open>))
      })
    }

    // earlier tests leave refusals behind; these write to a real disk
    beforeEach(async () => {
      const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
      vi.mocked(open).mockReset().mockImplementation(actual.open)
      vi.mocked(rename).mockReset().mockImplementation(actual.rename)
      vi.mocked(copyFile).mockReset().mockImplementation(actual.copyFile)
      vi.mocked(writeFile).mockReset().mockImplementation(actual.writeFile)
    })

    afterEach(async () => {
      if (dir) chmodSync(dir, 0o755)
      const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
      vi.mocked(open).mockReset().mockImplementation(actual.open)
      vi.mocked(copyFile).mockReset().mockImplementation(actual.copyFile)
    })

    /** Writes into `target` stop after it is truncated, as on a full disk, `times` times. */
    const failWrites = async (target: string, times = Infinity) => {
      const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
      let left = times
      vi.mocked(open).mockImplementation(async (...args) => {
        const handle = await actual.open(...(args as Parameters<typeof actual.open>))
        if (String(args[0]) === target && args[1] === 'w' && left > 0) {
          left -= 1
          handle.write = (async () => {
            throw errnoError('ENOSPC')
          }) as typeof handle.write
        }
        return handle
      })
    }
    const heldSince = (before: string[]) =>
      join(
        stateRoot(),
        stagedLeft().find((n) => n.endsWith('.held') && !before.includes(n))!,
      )

    it('atomicWriteFile writes into the document', async () => {
      const target = lockedFolder()
      const staged = stagedLeft()
      await atomicWriteFile(target, Buffer.from('new'))
      expect(readFileSync(target, 'utf8')).toBe('new')
      expect(readdirSync(dir)).toEqual(['a.docx'])
      expect(stagedLeft()).toEqual(staged)
    })

    it('atomicWriteVia completes the output elsewhere, then writes it into the document', async () => {
      const target = lockedFolder()
      const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
      await atomicWriteVia(target, async (tempPath) => {
        expect(dirname(tempPath)).not.toBe(dir)
        expect(readFileSync(target, 'utf8')).toBe('old')
        await actual.writeFile(tempPath, 'new')
      })
      expect(readFileSync(target, 'utf8')).toBe('new')
    })

    it('atomicCopyFile copies into the document', async () => {
      const target = lockedFolder()
      const sourceDir = mkdtempSync(join(tmpdir(), 'eu-ro-src-'))
      try {
        writeFileSync(join(sourceDir, 's'), 'new')
        await atomicCopyFile(join(sourceDir, 's'), target)
      } finally {
        rmSync(sourceDir, { recursive: true, force: true })
      }
      expect(readFileSync(target, 'utf8')).toBe('new')
    })

    it('a writer that dies part-way leaves the document as it was and nothing staged', async () => {
      const target = lockedFolder()
      const staged = stagedLeft()
      await expect(
        atomicWriteVia(target, async () => {
          throw new Error('stream died')
        }),
      ).rejects.toThrow('stream died')
      expect(readFileSync(target, 'utf8')).toBe('old')
      expect(stagedLeft()).toEqual(staged)
    })

    it('a copy that fails keeps the staged file, one per document however often it fails', async () => {
      const target = lockedFolder()
      const staged = stagedLeft()
      await refuseWriteOpen((path) => path === target, 'EIO')
      for (let attempt = 0; attempt < 2; attempt += 1) {
        await expect(atomicWriteFile(target, Buffer.from(`new ${attempt}`))).rejects.toMatchObject({
          code: 'EIO',
        })
      }
      const kept = stagedLeft().filter((name) => !staged.includes(name))
      expect(kept).toHaveLength(1)
      expect(readFileSync(join(stateRoot(), kept[0]!, 'a.docx'), 'utf8')).toBe('new 1')
      vi.mocked(open).mockReset()
      const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
      vi.mocked(open).mockImplementation(actual.open)
      await atomicWriteFile(target, Buffer.from('lands'))
      expect(readFileSync(target, 'utf8')).toBe('lands')
      expect(stagedLeft()).toEqual(staged)
    })

    it('a copy that fails part-way puts back what the document held', async () => {
      const target = lockedFolder()
      const staged = stagedLeft()
      const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
      let failed = false
      vi.mocked(open).mockImplementation(async (...args) => {
        const handle = await actual.open(...(args as Parameters<typeof actual.open>))
        if (String(args[0]) === target && args[1] === 'w' && !failed) {
          failed = true
          handle.write = (async () => {
            throw errnoError('ENOSPC')
          }) as typeof handle.write
        }
        return handle
      })
      await expect(atomicWriteFile(target, Buffer.from('new'))).rejects.toMatchObject({
        code: 'ENOSPC',
      })
      expect(failed).toBe(true)
      expect(readFileSync(target, 'utf8')).toBe('old')
      expect(stagedLeft()).toEqual(staged)
    })

    /** The mount takes the bytes of `target` and refuses them at the flush, `times` times. */
    const failFlushes = async (target: string, times = Infinity) => {
      const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
      let left = times
      vi.mocked(open).mockImplementation(async (...args) => {
        const handle = await actual.open(...(args as Parameters<typeof actual.open>))
        if (String(args[0]) === target && args[1] === 'w' && left > 0) {
          left -= 1
          handle.sync = async () => {
            throw errnoError('ENOSPC')
          }
        }
        return handle
      })
    }

    it('a copy refused at the flush puts back what the document held', async () => {
      const target = lockedFolder()
      const staged = stagedLeft()
      await failFlushes(target, 1)
      await expect(atomicWriteFile(target, Buffer.from('new'))).rejects.toMatchObject({
        code: 'ENOSPC',
      })
      expect(readFileSync(target, 'utf8')).toBe('old')
      expect(stagedLeft()).toEqual(staged)
    })

    it('a put back refused at the flush keeps the backup and the new bytes', async () => {
      const target = lockedFolder()
      const staged = stagedLeft()
      await failFlushes(target)
      await expect(atomicWriteFile(target, Buffer.from('new'))).rejects.toMatchObject({
        code: 'ENOSPC',
      })
      const held = heldSince(staged)
      expect(readFileSync(join(held, '.held-original'), 'utf8')).toBe('old')
      expect(readFileSync(join(held, 'a.docx'), 'utf8')).toBe('new')
      await failFlushes(target, 0)
      await atomicWriteFile(target, Buffer.from('lands'))
      expect(stagedLeft()).toEqual(staged)
    })

    it('saves of one document at the same time land one after another', async () => {
      const target = lockedFolder()
      const staged = stagedLeft()
      const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
      const order: string[] = []
      const slow = atomicWriteVia(target, async (tempPath) => {
        order.push('first staged')
        await new Promise((resolve) => setTimeout(resolve, 50))
        await actual.writeFile(tempPath, 'first')
      })
      const fast = atomicWriteVia(target, async (tempPath) => {
        order.push('second staged')
        await actual.writeFile(tempPath, 'second')
      })
      await Promise.all([slow, fast])
      expect(order).toEqual(['first staged', 'second staged'])
      expect(readFileSync(target, 'utf8')).toBe('second')
      expect(stagedLeft()).toEqual(staged)
    })

    it('does not open a document it could not back up', async () => {
      const target = lockedFolder()
      const staged = stagedLeft()
      vi.mocked(copyFile).mockRejectedValue(errnoError('ENOSPC'))
      await refuseWriteOpen((path) => path.endsWith('.held-before'), 'ENOSPC')
      await expect(atomicWriteFile(target, Buffer.from('new'))).rejects.toMatchObject({
        code: 'ENOSPC',
      })
      expect(readFileSync(target, 'utf8')).toBe('old')
      expect(stagedLeft()).toEqual(staged)
    })

    it('holds the first original through failed retries, until a save lands', async () => {
      const target = lockedFolder()
      const staged = stagedLeft()
      await failWrites(target)
      for (const bytes of ['new 0', 'new 1']) {
        await expect(atomicWriteFile(target, Buffer.from(bytes))).rejects.toMatchObject({
          code: 'ENOSPC',
        })
      }
      const held = heldSince(staged)
      expect(readFileSync(join(held, '.held-original'), 'utf8')).toBe('old')
      expect(readFileSync(join(held, 'a.docx'), 'utf8')).toBe('new 1')
      await failWrites(target, 0)
      await atomicWriteFile(target, Buffer.from('lands'))
      expect(readFileSync(target, 'utf8')).toBe('lands')
      expect(stagedLeft()).toEqual(staged)
    })

    it('a failed retry that left the document whole still holds its newer bytes', async () => {
      const target = lockedFolder()
      const staged = stagedLeft()
      await refuseWriteOpen((path) => path === target, 'EIO')
      await expect(atomicWriteFile(target, Buffer.from('new 0'))).rejects.toThrow('EIO')
      await failWrites(target, 1)
      await expect(atomicWriteFile(target, Buffer.from('new 1'))).rejects.toThrow('ENOSPC')
      expect(readFileSync(target, 'utf8')).toBe('old')
      const held = heldSince(staged)
      expect(readdirSync(held)).toEqual(['a.docx'])
      expect(readFileSync(join(held, 'a.docx'), 'utf8')).toBe('new 1')
      await failWrites(target, 0)
      await atomicWriteFile(target, Buffer.from('lands'))
      expect(stagedLeft()).toEqual(staged)
    })

    it('a failed retry under another name of the document replaces the same held file', async () => {
      const target = lockedFolder()
      const staged = stagedLeft()
      const alias = join(dir, 'alias.docx')
      chmodSync(dir, 0o755)
      symlinkSync(target, alias)
      chmodSync(dir, 0o555)
      await refuseWriteOpen((path) => path === alias, 'EIO')
      await expect(atomicWriteFile(alias, Buffer.from('new 0'))).rejects.toThrow('EIO')
      await failWrites(target, 1)
      await expect(atomicWriteFile(target, Buffer.from('new 1'))).rejects.toThrow('ENOSPC')
      expect(readFileSync(target, 'utf8')).toBe('old')
      const held = heldSince(staged)
      expect(readdirSync(held)).toEqual(['a.docx'])
      expect(readFileSync(join(held, 'a.docx'), 'utf8')).toBe('new 1')
      await failWrites(target, 0)
      await atomicWriteFile(target, Buffer.from('lands'))
      expect(stagedLeft()).toEqual(staged)
    })

    it('a failed retry puts back what it found, not an older copy', async () => {
      const target = lockedFolder()
      const staged = stagedLeft()
      await failWrites(target)
      await expect(atomicWriteFile(target, Buffer.from('new'))).rejects.toThrow('ENOSPC')
      writeFileSync(target, 'theirs')
      await failWrites(target, 1)
      await expect(atomicWriteFile(target, Buffer.from('newer'))).rejects.toThrow('ENOSPC')
      expect(readFileSync(target, 'utf8')).toBe('theirs')
      expect(readFileSync(join(heldSince(staged), '.held-original'), 'utf8')).toBe('old')
    })

    const lockOf = (target: string) => {
      const hash = createHash('sha256').update(realpathSync(target)).digest('hex').slice(0, 16)
      return join(stateRoot(), `${hash}.lock`)
    }
    const takeLock = (target: string, pid: number) => {
      mkdirSync(lockOf(target), { recursive: true })
      writeFileSync(join(lockOf(target), `owner-${pid}-test`), '')
    }

    it('does not guess a folder from HOME when the account cannot be looked up', async () => {
      const target = lockedFolder()
      const home = mkdtempSync(join(tmpdir(), 'eu-ro-home-'))
      vi.stubEnv('HOME', home)
      vi.mocked(userInfo).mockImplementationOnce(() => {
        throw new Error('uv_os_get_passwd returned ENOENT')
      })
      try {
        await expect(atomicWriteFile(target, Buffer.from('new'))).rejects.toThrow(
          'uv_os_get_passwd returned ENOENT',
        )
        expect(readFileSync(target, 'utf8')).toBe('old')
        expect(readdirSync(home)).toEqual([])
      } finally {
        vi.unstubAllEnvs()
        rmSync(home, { recursive: true, force: true })
      }
    })

    it('waits while a running process writes the document, however long it takes', async () => {
      const target = lockedFolder()
      takeLock(target, process.pid)
      utimesSync(lockOf(target), new Date(0), new Date(0))
      const saving = atomicWriteFile(target, Buffer.from('new'))
      await new Promise((resolve) => setTimeout(resolve, 300))
      expect(readFileSync(target, 'utf8')).toBe('old')
      rmSync(lockOf(target), { recursive: true })
      await saving
      expect(readFileSync(target, 'utf8')).toBe('new')
    })

    it('does not wait for a process that is gone', async () => {
      const target = lockedFolder()
      takeLock(target, spawnSync(process.execPath, ['-e', '']).pid!)
      await atomicWriteFile(target, Buffer.from('new'))
      expect(readFileSync(target, 'utf8')).toBe('new')
      expect(existsSync(lockOf(target))).toBe(false)
    })

    it('a document that refuses the write too fails as before', async () => {
      const target = lockedFolder()
      chmodSync(target, 0o444)
      await expect(atomicWriteFile(target, Buffer.from('new'))).rejects.toMatchObject({
        code: 'EACCES',
      })
      expect(readFileSync(target, 'utf8')).toBe('old')
    })
  },
)
