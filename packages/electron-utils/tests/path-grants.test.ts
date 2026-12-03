import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { canReadAttachment, rememberUserFiles, viewHasFile } from '../src/path-grants'

it('isolates user picks and never treats the managed cache as an attachment directory', () => {
  const root = mkdtempSync(join(tmpdir(), 'office-file-grants-'))
  try {
    const cache = join(root, 'cache')
    mkdirSync(cache)
    const workingCopy = join(cache, 'Report.docx')
    const cachedFile = join(cache, 'notes.txt')
    const localFile = join(root, 'reference.txt')
    for (const file of [workingCopy, cachedFile, localFile]) writeFileSync(file, 'fixture')
    const first = {}, second = {}
    const managed = (path: string) => path === workingCopy || path === cachedFile
    rememberUserFiles(first, [localFile, cachedFile])
    expect(viewHasFile(second, localFile)).toBe(false)
    expect(canReadAttachment(first, localFile, workingCopy, managed)).toBe(true)
    expect(canReadAttachment(first, cachedFile, workingCopy, managed)).toBe(false)
    expect(canReadAttachment(second, cachedFile, workingCopy, managed)).toBe(false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
