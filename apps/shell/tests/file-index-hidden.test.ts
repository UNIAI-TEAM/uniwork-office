import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { extractText } from '../src/main/file-index/extract'

let dir = ''
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'file-index-hidden-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

it('finds the words a person hid from the model in their own files', async () => {
  const note = join(dir, 'note.md')
  writeFileSync(note, 'To <span data-redaction="" data-label="client">SECRET-4711</span>')
  const page = join(dir, 'page.html')
  writeFileSync(page, '<p data-gx-redact="client">SECRET-4711</p>')
  for (const path of [note, page])
    expect(await extractText(path)).toMatchObject({ text: expect.stringContaining('SECRET-4711') })
})
