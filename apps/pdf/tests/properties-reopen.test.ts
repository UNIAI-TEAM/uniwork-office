import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PDFDocument } from 'pdf-lib'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { applySaveRequest } from '../src/main/save-pdf'
import { PropertiesDialog } from '../src/renderer/PropertiesDialog'
import type { MetadataInput } from '../src/shared/ipc'

let root: Root
let host: HTMLDivElement
let out: string
const loads: Array<ReturnType<typeof getDocument>> = []
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  out = process.env.PDF_REOPEN_FIXTURE ?? (await mkdtemp(join(tmpdir(), 'pdf-properties-')))
})
afterEach(async () => {
  await act(() => root.unmount())
  for (const task of loads.splice(0)) await task.destroy()
  host.remove()
  if (!process.env.PDF_REOPEN_FIXTURE) await rm(out, { recursive: true, force: true })
})

async function fixture(name: string, pages: number) {
  const pdf = await PDFDocument.create()
  pdf.setTitle(name)
  pdf.setAuthor(name + ' author')
  pdf.setSubject(name + ' subject')
  pdf.setKeywords(['budget'])
  pdf.setCreationDate(new Date('2025-01-02T03:04:05Z'))
  pdf.setModificationDate(new Date('2025-01-02T03:04:05Z'))
  for (let i = 1; i <= pages; i++) pdf.addPage([440, 560]).drawText('Page ' + i + ' : ' + name)
  const bytes = await pdf.save()
  await writeFile(join(out, name + '.pdf'), bytes)
  const task = getDocument({ data: new Uint8Array(await readFile(join(out, name + '.pdf'))) })
  loads.push(task)
  const doc = await task.promise
  const metadata = doc.getMetadata.bind(doc)
  let release!: () => void
  const gate = new Promise<void>((done) => {
    release = done
  })
  vi.spyOn(doc, 'getMetadata').mockImplementation(async () => {
    await gate
    return metadata()
  })
  // Resolving the real reader inside act also waits for its worker reply.
  return {
    doc,
    release: async () => {
      release()
      await doc.getMetadata()
    },
    bytes,
  }
}

let captured: MetadataInput
async function show(
  doc: PDFDocumentProxy,
  pending: MetadataInput | null = null,
  readOnly = false,
  filePath = String(doc.fingerprints[0]),
) {
  await act(() =>
    root.render(
      createElement(PropertiesDialog, {
        doc,
        filePath,
        fileName: 'report.pdf',
        fileSize: 1000,
        pageCount: 1,
        pending,
        readOnly,
        t: (key) => String(key),
        onCancel() {},
        onApply(meta) {
          captured = meta
        },
      }),
    ),
  )
}
async function typeTitle(value: string) {
  const input = host.querySelector('input')!
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
async function apply(bytes: Uint8Array, name: string) {
  await act(() => host.querySelector<HTMLButtonElement>('button.btn-primary')!.click())
  const path = join(out, name + '.pdf')
  const result = await applySaveRequest(bytes, {
    path,
    markups: [],
    drawings: [],
    formValues: [],
    stamps: [],
    metadata: captured,
  })
  await writeFile(path, result.bytes)
  return PDFDocument.load(new Uint8Array(await readFile(path)))
}
it('saves the typed title when metadata finishes loading after input', async () => {
  const a = await fixture('January', 2)
  await show(a.doc, { subject: 'reviewed' })
  await typeTitle('Revised budget')
  await act(async () => a.release())
  const reopened = await apply(a.bytes, 'edited')
  expect(reopened.getTitle()).toBe('Revised budget')
  expect(reopened.getSubject()).toBe('reviewed')
  expect(reopened.getAuthor()).toBe('January author')
})
it('applying during a replacement document read preserves the replacement metadata', async () => {
  const a = await fixture('Archive', 1),
    b = await fixture('February', 4)
  await a.release()
  await show(a.doc)
  await typeTitle('Archived draft')
  await show(b.doc)
  const reopened = await apply(b.bytes, 'switched')
  await act(async () => b.release())
  expect(reopened.getTitle()).toBe('February')
  expect(reopened.getAuthor()).toBe('February author')
  expect(reopened.getSubject()).toBe('February subject')
})
it('keeps the typed title when an autosave reloads the same file', async () => {
  const before = await fixture('Minutes', 1),
    after = await fixture('Minutes', 2)
  await before.release()
  await after.release()
  await show(before.doc, null, false, '/docs/minutes.pdf')
  await typeTitle('Minutes, approved')
  await show(after.doc, null, false, '/docs/minutes.pdf')
  const reopened = await apply(after.bytes, 'reloaded')
  expect(reopened.getTitle()).toBe('Minutes, approved')
  expect(reopened.getAuthor()).toBe('Minutes author')
})
it('does not allow a view-only document to apply metadata', async () => {
  const a = await fixture('ReadOnly', 1)
  await a.release()
  await show(a.doc, null, true)
  expect(host.querySelector('input')!.disabled).toBe(true)
  // the one button left only closes the dialog
  captured = null
  expect(host.querySelectorAll('.modal-actions button')).toHaveLength(1)
  await act(async () => host.querySelector<HTMLButtonElement>('button.btn-primary')!.click())
  expect(captured).toBeNull()
})
it('retains field focus across a document switch and restores the connected opener on close', async () => {
  const opener = document.createElement('button')
  document.body.prepend(opener)
  try {
    const a = await fixture('Focus A', 1)
    const b = await fixture('Focus B', 1)
    await a.release()
    await b.release()
    opener.focus()
    await show(a.doc)
    const field = host.querySelectorAll('input')[1]!
    field.focus()
    await show(b.doc)
    expect(document.activeElement).toBe(host.querySelectorAll('input')[1])
    await act(() => root.render(null))
    expect(document.activeElement).toBe(opener)
  } finally {
    opener.remove()
  }
})
