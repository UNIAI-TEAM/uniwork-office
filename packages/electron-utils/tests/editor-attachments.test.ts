import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createEditorAttachments } from '../src/editor-attachments'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'editor-attachments-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function reader(label: string) {
  const parse = vi.fn(async () => ({ ok: true, kind: 'text', text: label }))
  return { parse, ...createEditorAttachments(new Set(['png']), (key) => key, parse) }
}

it('keeps each editor’s parser and eight-entry cache independent', async () => {
  const a = reader('first editor')
  const b = reader('second editor')
  const paths = Array.from({ length: 9 }, (_, i) => join(dir, `notes-${i}.txt`))
  for (const p of paths) writeFileSync(p, 'notes')
  const first = paths[0]!
  expect(await a.extractAttachmentText(first)).toBe('first editor')
  expect(await b.extractAttachmentText(first)).toBe('second editor')
  for (const p of paths.slice(1)) await a.extractAttachmentText(p)
  await a.extractAttachmentText(first)
  await b.extractAttachmentText(first)
  expect(a.parse).toHaveBeenCalledTimes(10)
  expect(b.parse).toHaveBeenCalledTimes(1)

  writeFileSync(first, 'notes amended')
  await b.extractAttachmentText(first)
  expect(b.parse).toHaveBeenCalledTimes(2)
})

it('keeps accepted and rejected selections in order with their original metadata', () => {
  const r = reader('editor')
  const a = join(dir, 'café.TXT')
  const b = join(dir, 'list.csv')
  writeFileSync(a, 'é')
  writeFileSync(b, 'a,b')
  expect(r.collectAttachments([b, join(dir, 'unknown.foo'), a, join(dir, 'missing.txt')])).toEqual({
    accepted: [
      { path: b, name: 'list.csv', ext: 'csv', sizeBytes: 3 },
      { path: a, name: 'café.TXT', ext: 'txt', sizeBytes: 2 },
    ],
    rejected: ['unknown.foo: errUnsupportedExt', 'missing.txt: errUnreadable'],
  })
})
