import { afterEach, describe, expect, it, vi } from 'vitest'
import { isWriteRefused, shortFileError } from '../src/file-error'

describe('file error shown to users', () => {
  it('keeps disk-full, locked-file and permission failures distinct across IPC', () => {
    expect(shortFileError(Object.assign(new Error('write failed'), { code: 'ENOSPC' }))).toBe(
      'ENOSPC',
    )
    expect(
      shortFileError(
        new Error("Error invoking remote method 'save': Error: EBUSY: open /tmp/report"),
      ),
    ).toBe('EBUSY')
    expect(shortFileError('EACCES: open /tmp/report')).toBe('EACCES')
  })

  it('keeps the first line of a descriptive error and caps long details', () => {
    expect(shortFileError(new Error('Missing document part\nstack detail'))).toBe(
      'Missing document part',
    )
    expect(shortFileError('x'.repeat(90))).toBe('x'.repeat(59) + '…')
  })
})

describe('isWriteRefused', () => {
  it('knows a refusal by its code, as an error or as a string that crossed IPC', () => {
    expect(isWriteRefused(Object.assign(new Error('x'), { code: 'EROFS' }))).toBe(true)
    expect(isWriteRefused("EACCES: permission denied, open '/a/b.pdf.1f2e.tmp'")).toBe(true)
    expect(
      isWriteRefused(
        "Error invoking remote method 'workbook:save': Error: EPERM: operation not permitted, open '/a/b.xlsx'",
      ),
    ).toBe(true)
  })

  it('knows the refusals the Sheets engine words as the OS does', () => {
    expect(isWriteRefused('Permission denied (os error 13)')).toBe(true)
    expect(isWriteRefused('Read-only file system (os error 30)')).toBe(true)
  })

  const windows = [
    'Access is denied. (os error 5)',
    'The process cannot access the file because it is being used by another process. (os error 32)',
    'The process cannot access the file because another process has locked a portion of it. (os error 33)',
  ]
  const runOn = (userAgent: string) => vi.stubGlobal('navigator', { userAgent })
  afterEach(() => vi.unstubAllGlobals())

  it.each(windows)('knows the Windows refusal the engine words as %s', (message) => {
    runOn('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')
    expect(isWriteRefused(message)).toBe(true)
  })

  it.each(windows)('does not read that number as a refusal on another system: %s', (message) => {
    runOn('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')
    expect(isWriteRefused(message)).toBe(false)
  })

  it('leaves every other failure alone', () => {
    expect(isWriteRefused(Object.assign(new Error('x'), { code: 'ENOSPC' }))).toBe(false)
    expect(isWriteRefused("EBUSY: resource busy or locked, open '/a/b.docx'")).toBe(false)
    expect(isWriteRefused('No space left on device (os error 28)')).toBe(false)
    expect(isWriteRefused('Canceled')).toBe(false)
    expect(isWriteRefused(null)).toBe(false)
  })
})
