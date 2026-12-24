import { mkdtempSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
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

it('rereads a replacement with the same size and modification time', async () => {
  const p = join(dir, 'invoice.txt')
  const next = join(dir, 'new.txt')
  const date = new Date('2026-01-01T00:00:00Z')
  writeFileSync(p, 'first')
  writeFileSync(next, 'other')
  for (const f of [p, next]) utimesSync(f, date, date)
  const r = createEditorAttachments(
    new Set(),
    (key) => key,
    async (file) => ({
      ok: true,
      kind: 'text',
      text: readFileSync(file, 'utf8'),
    }),
  )
  expect(await r.extractAttachmentText(p)).toBe('first')
  renameSync(next, p)
  expect(await r.extractAttachmentText(p)).toBe('other')
})

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

it('shares overlapping reads but retries a rejected parse', async () => {
  const p = join(dir, 'invoice.txt')
  writeFileSync(p, 'notes')
  const fail = deferred<never>()
  const r = reader('retry')
  r.parse.mockImplementationOnce(() => fail.promise)
  const reads = Promise.allSettled([r.extractAttachmentText(p), r.extractAttachmentText(p)])
  fail.reject(new Error('parser unavailable'))
  expect((await reads).map((x) => x.status)).toEqual(['rejected', 'rejected'])
  expect(r.parse).toHaveBeenCalledTimes(1)
  expect(await r.extractAttachmentText(p)).toBe('retry')
  expect(r.parse).toHaveBeenCalledTimes(2)
})

it.each(['resolve', 'reject'] as const)(
  'ignores an old read that settles late (%s)',
  async (action) => {
    const p = join(dir, 'invoice.txt')
    writeFileSync(p, 'old')
    const hold = deferred<{ ok: boolean; kind: string; text: string }>()
    const r = reader('fresh')
    r.parse.mockImplementationOnce(() => hold.promise)
    const old = Promise.allSettled([r.extractAttachmentText(p)])
    writeFileSync(p, 'new content')
    expect(await r.extractAttachmentText(p)).toBe('fresh')
    if (action === 'resolve') hold.resolve({ ok: true, kind: 'text', text: 'old' })
    else hold.reject(new Error('old read failed'))
    await old
    expect(await r.extractAttachmentText(p)).toBe('fresh')
    expect(r.parse).toHaveBeenCalledTimes(2)
  },
)
