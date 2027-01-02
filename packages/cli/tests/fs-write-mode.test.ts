import {
  chmodSync,
  fsyncSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { writeOutput } from '../src/fs'
import { tempDir } from './helpers'

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return {
    ...actual,
    chmodSync: vi.fn(actual.chmodSync),
    fsyncSync: vi.fn(actual.fsyncSync),
    openSync: vi.fn(actual.openSync),
    writeFileSync: vi.fn(actual.writeFileSync),
  }
})

// the in-place save keeps its state under the user's home; not the real one here
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  const home = `${actual.tmpdir()}/cli-save-home-${process.pid}`
  return { ...actual, userInfo: vi.fn(() => ({ ...actual.userInfo(), homedir: home })) }
})

const actual = await vi.importActual<typeof import('node:fs')>('node:fs')
const errno = (code: string) => Object.assign(new Error(`${code}: injected`), { code })
const dirs: string[] = []

afterEach(() => {
  vi.mocked(chmodSync).mockReset().mockImplementation(actual.chmodSync)
  vi.mocked(openSync).mockReset().mockImplementation(actual.openSync)
  vi.mocked(fsyncSync).mockReset().mockImplementation(actual.fsyncSync)
  vi.mocked(writeFileSync).mockReset().mockImplementation(actual.writeFileSync)
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('writeOutput on a mount without permission support', () => {
  it.each(['ENOTSUP', 'EPERM', 'EACCES'])(
    'still writes the output when the staging file cannot take the target mode (%s)',
    (code) => {
      const dir = tempDir()
      dirs.push(dir)
      const target = join(dir, 'document.docx')
      actual.writeFileSync(target, 'old')
      actual.chmodSync(target, 0o600)
      vi.mocked(chmodSync).mockImplementationOnce(() => {
        throw errno(code)
      })
      writeOutput(target, 'new')
      expect(readFileSync(target, 'utf8')).toBe('new')
      expect(readdirSync(dir)).toEqual(['document.docx'])
      // the staging file was created with the target's mode, so a refused chmod widens nothing
      if (process.platform !== 'win32')
        expect(actual.statSync(target).mode & 0o777 & ~0o600).toBe(0)
    },
  )
})

// Windows has no folder mode to refuse a new file with, and root is refused nothing.
describe.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'writeOutput in a folder that takes no new file',
  () => {
    it('writes into a file that still takes a write', () => {
      const dir = tempDir()
      dirs.push(dir)
      const target = join(dir, 'document.docx')
      actual.writeFileSync(target, 'old')
      actual.chmodSync(dir, 0o555)
      try {
        writeOutput(target, 'new')
      } finally {
        actual.chmodSync(dir, 0o755)
      }
      expect(readFileSync(target, 'utf8')).toBe('new')
      expect(readdirSync(dir)).toEqual(['document.docx'])
    })

    it('puts back what the file held when the write fails part-way', () => {
      const dir = tempDir()
      dirs.push(dir)
      const target = join(dir, 'document.docx')
      actual.writeFileSync(target, 'old')
      actual.chmodSync(dir, 0o555)
      let failed = false
      vi.mocked(writeFileSync).mockImplementation((...args) => {
        if (typeof args[0] === 'number' && !failed) {
          failed = true
          actual.writeFileSync(args[0], 'ne')
          throw errno('ENOSPC')
        }
        return actual.writeFileSync(...(args as Parameters<typeof actual.writeFileSync>))
      })
      try {
        expect(() => writeOutput(target, 'new')).toThrow('ENOSPC: injected')
      } finally {
        actual.chmodSync(dir, 0o755)
      }
      expect(readFileSync(target, 'utf8')).toBe('old')
    })

    /** The mount takes the bytes of the document and refuses them at the flush, `times` times. */
    const failFlushes = (times: number) => {
      const documents = new Set<number>()
      let left = times
      vi.mocked(openSync).mockImplementation((...args) => {
        const fd = actual.openSync(...args)
        if (args[1] === 'w') documents.add(fd)
        else documents.delete(fd)
        return fd
      })
      vi.mocked(fsyncSync).mockImplementation((fd) => {
        if (documents.has(fd) && left > 0) {
          left -= 1
          throw errno('ENOSPC')
        }
        actual.fsyncSync(fd)
      })
    }

    it('puts back what the file held when the flush is refused', () => {
      const dir = tempDir()
      dirs.push(dir)
      const target = join(dir, 'document.docx')
      actual.writeFileSync(target, 'old')
      actual.chmodSync(dir, 0o555)
      failFlushes(1)
      try {
        expect(() => writeOutput(target, 'new')).toThrow('ENOSPC: injected')
      } finally {
        actual.chmodSync(dir, 0o755)
      }
      expect(readFileSync(target, 'utf8')).toBe('old')
    })

    it('keeps the backup when the put back is refused at the flush too', () => {
      const dir = tempDir()
      dirs.push(dir)
      const target = join(dir, 'document.docx')
      actual.writeFileSync(target, 'old')
      actual.chmodSync(dir, 0o555)
      failFlushes(Infinity)
      let message = ''
      try {
        writeOutput(target, 'new')
      } catch (err) {
        message = (err as Error).message
      } finally {
        actual.chmodSync(dir, 0o755)
      }
      const kept = /kept at (.+)\)$/.exec(message)?.[1] ?? ''
      expect(readFileSync(kept, 'utf8')).toBe('new')
      expect(readFileSync(join(kept, '..', '.held-original'), 'utf8')).toBe('old')
      rmSync(join(kept, '..'), { recursive: true, force: true })
    })

    it('does not open a file it could not back up', () => {
      const dir = tempDir()
      dirs.push(dir)
      const target = join(dir, 'document.docx')
      actual.writeFileSync(target, 'old')
      actual.chmodSync(dir, 0o555)
      vi.mocked(writeFileSync).mockImplementation((...args) => {
        if (String(args[0]).endsWith('.held-before')) throw errno('ENOSPC')
        return actual.writeFileSync(...(args as Parameters<typeof actual.writeFileSync>))
      })
      try {
        expect(() => writeOutput(target, 'new')).toThrow('ENOSPC: injected')
      } finally {
        actual.chmodSync(dir, 0o755)
      }
      expect(readFileSync(target, 'utf8')).toBe('old')
    })

    it('does not guess a folder from HOME when the account cannot be looked up', () => {
      const dir = tempDir()
      const home = tempDir()
      dirs.push(dir, home)
      const target = join(dir, 'document.docx')
      actual.writeFileSync(target, 'old')
      actual.chmodSync(dir, 0o555)
      vi.stubEnv('HOME', home)
      vi.mocked(userInfo).mockImplementationOnce(() => {
        throw new Error('uv_os_get_passwd returned ENOENT')
      })
      try {
        expect(() => writeOutput(target, 'new')).toThrow('uv_os_get_passwd returned ENOENT')
      } finally {
        vi.unstubAllEnvs()
        actual.chmodSync(dir, 0o755)
      }
      expect(readFileSync(target, 'utf8')).toBe('old')
      expect(readdirSync(home)).toEqual([])
    })

    it('says where the finished file is when the old one cannot be put back', () => {
      const dir = tempDir()
      dirs.push(dir)
      const target = join(dir, 'document.docx')
      actual.writeFileSync(target, 'old')
      actual.chmodSync(dir, 0o555)
      vi.mocked(writeFileSync).mockImplementation((...args) => {
        if (typeof args[0] === 'number') throw errno('EIO')
        return actual.writeFileSync(...(args as Parameters<typeof actual.writeFileSync>))
      })
      let message = ''
      try {
        writeOutput(target, 'new')
      } catch (err) {
        message = (err as Error).message
      } finally {
        actual.chmodSync(dir, 0o755)
      }
      const kept = /kept at (.+)\)$/.exec(message)?.[1] ?? ''
      expect(readFileSync(kept, 'utf8')).toBe('new')
      rmSync(join(kept, '..'), { recursive: true, force: true })
    })

    it('holds the first original and the newest finished file through failed retries', () => {
      const dir = tempDir()
      dirs.push(dir)
      const target = join(dir, 'document.docx')
      actual.writeFileSync(target, 'old')
      actual.chmodSync(dir, 0o555)
      let refuse = true
      vi.mocked(writeFileSync).mockImplementation((...args) => {
        if (typeof args[0] === 'number' && refuse) {
          actual.writeFileSync(args[0], 'ne')
          throw errno('EIO')
        }
        return actual.writeFileSync(...(args as Parameters<typeof actual.writeFileSync>))
      })
      const keptBy = (bytes: string): string => {
        try {
          writeOutput(target, bytes)
        } catch (err) {
          return /kept at (.+)\)$/.exec((err as Error).message)?.[1] ?? ''
        }
        return ''
      }
      try {
        const first = keptBy('new 1')
        const second = keptBy('new 2')
        expect(second).toBe(first)
        expect(readFileSync(second, 'utf8')).toBe('new 2')
        expect(readFileSync(join(second, '..', '.held-original'), 'utf8')).toBe('old')
        refuse = false
        writeOutput(target, 'new 3')
        expect(actual.existsSync(second)).toBe(false)
      } finally {
        actual.chmodSync(dir, 0o755)
      }
      expect(readFileSync(target, 'utf8')).toBe('new 3')
    })

    it('a failed retry under another name of the file replaces the same held file', () => {
      const dir = tempDir()
      dirs.push(dir)
      const target = join(dir, 'document.docx')
      const alias = join(dir, 'alias.docx')
      actual.writeFileSync(target, 'old')
      actual.symlinkSync(target, alias)
      actual.chmodSync(dir, 0o555)
      const keptBy = (path: string, bytes: string): string => {
        try {
          writeOutput(path, bytes)
        } catch (err) {
          return /kept at (.+)\)$/.exec((err as Error).message)?.[1] ?? ''
        }
        return ''
      }
      try {
        // the document is the only file opened with 'w' by hand
        let refused = false
        vi.mocked(openSync).mockImplementation((...args) => {
          if (args[1] === 'w' && !refused) {
            refused = true
            throw errno('EIO')
          }
          return actual.openSync(...args)
        })
        const first = keptBy(alias, 'new 1')
        let failed = false
        vi.mocked(writeFileSync).mockImplementation((...args) => {
          if (typeof args[0] === 'number' && !failed) {
            failed = true
            throw errno('ENOSPC')
          }
          return actual.writeFileSync(...(args as Parameters<typeof actual.writeFileSync>))
        })
        const second = keptBy(target, 'new 2')
        expect(readFileSync(target, 'utf8')).toBe('old')
        expect(second).toBe(first)
        expect(readdirSync(join(second, '..'))).toEqual(['document.docx'])
        expect(readFileSync(second, 'utf8')).toBe('new 2')
        writeOutput(target, 'new 3')
        expect(actual.existsSync(second)).toBe(false)
      } finally {
        actual.chmodSync(dir, 0o755)
      }
      expect(readFileSync(target, 'utf8')).toBe('new 3')
    })

    it('holds the newest finished file when the failed write left an empty one', () => {
      const dir = tempDir()
      dirs.push(dir)
      const target = join(dir, 'document.docx')
      actual.writeFileSync(target, 'old')
      actual.chmodSync(dir, 0o555)
      let refuse = true
      vi.mocked(writeFileSync).mockImplementation((...args) => {
        // a full disk: the file is truncated, then takes no byte; nothing to write is no failure
        if (typeof args[0] === 'number' && refuse && (args[1] as string | Uint8Array).length > 0)
          throw errno('ENOSPC')
        return actual.writeFileSync(...(args as Parameters<typeof actual.writeFileSync>))
      })
      const keptBy = (bytes: string): string => {
        try {
          writeOutput(target, bytes)
        } catch (err) {
          return /kept at (.+)\)$/.exec((err as Error).message)?.[1] ?? ''
        }
        return ''
      }
      try {
        const first = keptBy('new 1')
        const second = keptBy('new 2')
        expect(readFileSync(target, 'utf8')).toBe('')
        expect(readFileSync(first, 'utf8')).toBe('new 2')
        expect(second).toBe(first)
        expect(readdirSync(join(first, '..')).sort()).toEqual(['.held-original', 'document.docx'])
        expect(readFileSync(join(first, '..', '.held-original'), 'utf8')).toBe('old')
        refuse = false
        writeOutput(target, 'new 3')
        expect(actual.existsSync(first)).toBe(false)
      } finally {
        actual.chmodSync(dir, 0o755)
      }
      expect(readFileSync(target, 'utf8')).toBe('new 3')
    })
  },
)
