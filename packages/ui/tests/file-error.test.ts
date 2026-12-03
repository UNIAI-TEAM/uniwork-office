import { describe, expect, it } from 'vitest'
import { shortFileError } from '../src/file-error'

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
