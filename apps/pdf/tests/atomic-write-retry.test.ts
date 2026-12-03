// @vitest-environment node
import { mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PDFDocument } from 'pdf-lib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { writePdfAtomically } from '../src/main/atomic-write'

vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>()
  return { ...actual, rename: vi.fn(actual.rename) }
})

let directory: string
let path: string
let original: Uint8Array
let updated: Uint8Array

beforeEach(async () => {
  const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
  vi.mocked(rename).mockReset().mockImplementation(actual.rename)
  directory = await mkdtemp(join(tmpdir(), 'pdf-ordinary-retry-'))
  path = join(directory, 'report.pdf')
  const pdf = await PDFDocument.create()
  pdf.addPage([400, 500]).drawText('Ordinary report')
  original = await pdf.save()
  await writeFile(path, original)
  pdf.addPage([400, 500]).drawText('Second page')
  updated = await pdf.save()
})

afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

describe('atomic PDF publication under transient desktop locks', () => {
  it('writes the exact byte view and reopens the ordinary PDF', async () => {
    const padded = new Uint8Array(updated.length + 8)
    padded.set(updated, 4)
    await writePdfAtomically(path, padded.subarray(4, 4 + updated.length))
    const saved = await readFile(path)
    expect(saved).toEqual(Buffer.from(updated))
    expect((await PDFDocument.load(saved)).getPageCount()).toBe(2)
    expect(await readdir(directory)).toEqual(['report.pdf'])
  })

  it('retries short-lived rename locks and then publishes the complete file', async () => {
    vi.mocked(rename)
      .mockRejectedValueOnce(Object.assign(new Error('file is busy'), { code: 'EBUSY' }))
      .mockRejectedValueOnce(Object.assign(new Error('preview is closing'), { code: 'EPERM' }))
    await writePdfAtomically(path, updated)
    expect(rename).toHaveBeenCalledTimes(3)
    expect(await readFile(path)).toEqual(Buffer.from(updated))
    expect(await readdir(directory)).toEqual(['report.pdf'])
  })

  it('leaves the original intact when the lock outlasts the bounded retries', async () => {
    vi.mocked(rename).mockRejectedValue(Object.assign(new Error('file is busy'), { code: 'EBUSY' }))
    await expect(writePdfAtomically(path, updated)).rejects.toMatchObject({ code: 'EBUSY' })
    expect(rename).toHaveBeenCalledTimes(5)
    expect(await readFile(path)).toEqual(Buffer.from(original))
    expect(await readdir(directory)).toEqual(['report.pdf'])
  })
})
