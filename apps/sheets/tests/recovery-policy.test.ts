import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  allowsAutomaticWorkbookRecovery,
  clearRecoveryFile,
  MAX_AUTOMATIC_RECOVERY_WORKSHEET_XML_BYTES,
  writeRecoveryFile,
} from '../src/main/recovery-policy'
import { recoveryCopyInfo } from '../src/main/recovery-copy'

describe('recovery copy age', () => {
  it('keeps an older or equally dated copy, warns for newer originals and skips suggested names', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sheets-recovery-age-'))
    try {
      const copy = join(dir, 'Recovered.xlsx')
      const original = join(dir, 'Budget.xlsx')
      writeFileSync(copy, 'Unsaved edits')
      writeFileSync(original, 'Newer disk edits')
      utimesSync(copy, 1000, 1000)
      for (const diskTime of [1000, 2000]) {
        utimesSync(original, diskTime, diskTime)
        expect(recoveryCopyInfo(copy, original)).toEqual({ savedAtMs: 1_000_000, diskNewer: true })
      }
      expect(recoveryCopyInfo(copy)).toEqual({ savedAtMs: 1_000_000, diskNewer: false })
      utimesSync(original, 500, 500)
      expect(recoveryCopyInfo(copy, original)?.diskNewer).toBe(false)
      expect(readFileSync(copy, 'utf8')).toBe('Unsaved edits')
      expect(readFileSync(original, 'utf8')).toBe('Newer disk edits')
      expect(recoveryCopyInfo(join(dir, 'missing.xlsx'), original)).toBeNull()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('automatic workbook recovery policy', () => {
  it('allows normal workbooks and older sidecar metadata', () => {
    expect(allowsAutomaticWorkbookRecovery([{ sourceXmlBytes: 8 * 1024 * 1024 }])).toBe(true)
    expect(allowsAutomaticWorkbookRecovery([{}])).toBe(true)
  })

  it('disables background rewriting when any worksheet XML entry is oversized', () => {
    expect(
      allowsAutomaticWorkbookRecovery([
        { sourceXmlBytes: 4 * 1024 * 1024 },
        { sourceXmlBytes: MAX_AUTOMATIC_RECOVERY_WORKSHEET_XML_BYTES + 1 },
      ]),
    ).toBe(false)
  })

  it('accepts an entry at the memory-safe limit', () => {
    expect(
      allowsAutomaticWorkbookRecovery([
        { sourceXmlBytes: MAX_AUTOMATIC_RECOVERY_WORKSHEET_XML_BYTES },
      ]),
    ).toBe(true)
  })
})

describe('recovery copy clear epoch (G5-11 d2-5)', () => {
  it('a recovery write in flight while the copy is cleared does not leave the file behind', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sheets-recovery-epoch-'))
    try {
      const key = join(dir, 'Budget.xlsx')
      const target = join(dir, 'sheets-autosave', 'abc.xlsx')
      const kept = await writeRecoveryFile(key, target, async () => {
        // the sign-out sweep runs while the sidecar is still writing
        clearRecoveryFile(key, target)
        await writeFile(target, 'workbook plaintext')
      })
      expect(kept).toBe(false)
      expect(existsSync(target)).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('a write with no clear in flight keeps its copy, and a later clear removes it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sheets-recovery-epoch-'))
    try {
      const key = join(dir, 'Budget.xlsx')
      const target = join(dir, 'sheets-autosave', 'abc.xlsx')
      const kept = await writeRecoveryFile(key, target, async () => {
        await writeFile(target, 'workbook')
      })
      expect(kept).toBe(true)
      expect(existsSync(target)).toBe(true)
      clearRecoveryFile(key, target)
      expect(existsSync(target)).toBe(false)
      writeFileSync(target, 'again')
      clearRecoveryFile(key, target)
      expect(existsSync(target)).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
