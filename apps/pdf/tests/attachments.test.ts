import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { PDFDocument, PDFName, PDFRawStream, PDFString } from 'pdf-lib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { applyAttachments, attachmentLabels, AttachmentsError } from '../src/main/pdf-attachments'
import { applySaveRequest } from '../src/main/save-pdf'
import type { SavePdfRequest } from '../src/shared/ipc'
import { AttachmentsPanel } from '../src/renderer/AttachmentsPanel'
import {
  attachmentBase64,
  readAttachments,
  useAttachmentContent,
} from '../src/renderer/attachment-content'
import type { TFunc } from '../src/renderer/i18n/locale'

const b64 = (text: string): string => Buffer.from(text, 'utf8').toString('base64')

const emptyRequest = (): SavePdfRequest => ({
  path: 'fixture.pdf',
  markups: [],
  drawings: [],
  formValues: [],
  stamps: [],
})

async function attachmentsOf(bytes: Uint8Array): Promise<Map<string, number>> {
  const doc = await getDocument({ data: bytes.slice() }).promise
  const all = (await doc.getAttachments()) ?? new Map()
  const out = new Map<string, number>()
  for (const [name, file] of all) {
    // the content id IS the name-tree key (the attachment's name)
    const content = file.content ?? (await doc.getAttachmentContent(name))
    out.set(name, content?.byteLength ?? 0)
  }
  return out
}

describe('embedded files through the save pipeline', () => {
  it('loads bytes only when the panel opens and drops its result on close', async () => {
    const src = await PDFDocument.create()
    src.addPage()
    await src.attach(new Uint8Array([1, 5, 9]), 'invoice.bin')
    const task = getDocument({ data: new Uint8Array(await src.save()) })
    const doc = await task.promise
    const read = vi.spyOn(doc, 'getAttachments')
    const host = document.createElement('div')
    const root = createRoot(host)
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    const previous = env.IS_REACT_ACT_ENVIRONMENT
    env.IS_REACT_ACT_ENVIRONMENT = true
    function Panel({ visible }: { visible: boolean }) {
      const content = useAttachmentContent(doc, visible)
      return createElement('div', null, content ? [...content.files.keys()].join(',') : '')
    }
    const show = (visible: boolean) =>
      act(async () => root.render(createElement(Panel, { visible })))
    try {
      await show(false)
      expect(read).not.toHaveBeenCalled()
      await show(true)
      await act(async () => {
        await read.mock.results[0]!.value
        await doc.getAttachmentContent('invoice.bin')
      })
      expect(host.textContent).toBe('invoice.bin')
      await show(false)
      expect(host.textContent).toBe('')
      await show(true)
      expect(read).toHaveBeenCalledTimes(2)
    } finally {
      await act(async () => root.unmount())
      env.IS_REACT_ACT_ENVIRONMENT = previous
      await task.destroy()
    }
  })

  it('reads the actual exported bytes, including partial base64 triples at chunk boundaries', async () => {
    const source = await PDFDocument.create()
    source.addPage([240, 320])
    const bytes = Uint8Array.from({ length: 49153 }, (_, i) => i % 251)
    await source.attach(bytes, 'receipts.bin')
    const task = getDocument({ data: new Uint8Array(await source.save()) })
    try {
      const doc = await task.promise
      const files = await readAttachments(doc, new AbortController().signal)
      expect([...files.keys()]).toEqual(['receipts.bin'])
      expect(attachmentBase64(files.get('receipts.bin')!)).toBe(
        Buffer.from(bytes).toString('base64'),
      )
    } finally {
      await task.destroy()
    }
  })

  it('adds two attachments in one save and pdf.js lists them with their sizes', async () => {
    const doc = await PDFDocument.create()
    doc.addPage([300, 300])
    const { bytes } = await applySaveRequest(await doc.save(), {
      ...emptyRequest(),
      attachments: {
        add: [
          { name: 'a.txt', bytesBase64: b64('first file') },
          { name: 'b.txt', bytesBase64: b64('second file with more bytes') },
        ],
      },
    })
    const listed = await attachmentsOf(bytes)
    expect(listed.get('a.txt')).toBe('first file'.length)
    expect(listed.get('b.txt')).toBe('second file with more bytes'.length)
  })

  it('removes a pre-existing attachment and rejects an unknown one', async () => {
    const doc = await PDFDocument.create()
    doc.addPage([300, 300])
    applyAttachments(doc, { add: [{ name: 'keep.pdf', bytesBase64: b64('kept') }] })
    const seeded = await doc.save()
    expect((await attachmentsOf(seeded)).has('keep.pdf')).toBe(true)

    const { bytes } = await applySaveRequest(seeded, {
      ...emptyRequest(),
      attachments: { remove: ['keep.pdf'] },
    })
    expect((await attachmentsOf(bytes)).size).toBe(0)
    await expect(
      applySaveRequest(seeded, { ...emptyRequest(), attachments: { remove: ['nope.pdf'] } }),
    ).rejects.toBeInstanceOf(AttachmentsError)
  })

  it('fails a save that reuses an existing name, leaving the tree untouched', async () => {
    const doc = await PDFDocument.create()
    doc.addPage([300, 300])
    applyAttachments(doc, { add: [{ name: 'dup.txt', bytesBase64: b64('original') }] })
    const seeded = await doc.save()
    await expect(
      applySaveRequest(seeded, {
        ...emptyRequest(),
        attachments: { add: [{ name: 'dup.txt', bytesBase64: b64('other') }] },
      }),
    ).rejects.toBeInstanceOf(AttachmentsError)
    expect(await attachmentsOf(seeded)).toBeInstanceOf(Map)
  })

  it('keys a seeded attachment by its name-tree key even when /F is a literal string', async () => {
    // Most producers write the key and /F as literal strings; keying by /UF
    // turned the label into "(report.xlsx)" (parentheses and all), which no
    // longer matched what pdf.js reports and made removing it throw.
    const doc = await PDFDocument.create()
    doc.addPage([300, 300])
    const context = doc.context
    const streamDict = context.obj({ Type: 'EmbeddedFile', Length: 5 })
    const streamRef = context.nextRef()
    context.assign(streamRef, PDFRawStream.of(streamDict, new Uint8Array(Buffer.from('bytes'))))
    const spec = context.obj({
      Type: 'Filespec',
      F: PDFString.of('report.xlsx'),
      UF: PDFString.of('report.xlsx'),
      EF: context.obj({ F: streamRef, UF: streamRef }),
    })
    const names = context.obj({
      Names: context.obj([PDFString.of('report.xlsx'), context.register(spec)]),
    })
    doc.catalog.set(
      PDFName.of('Names'),
      context.register(context.obj({ EmbeddedFiles: context.register(names) })),
    )
    expect(attachmentLabels(doc)).toEqual(['report.xlsx'])
    const seeded = await doc.save()

    const { bytes } = await applySaveRequest(seeded, {
      ...emptyRequest(),
      attachments: { remove: ['report.xlsx'] },
    })
    expect((await attachmentsOf(bytes)).size).toBe(0)
  })
})

describe('the embedded-files tree helper', () => {
  it('labels a tree it built and refuses a /Kids tree', async () => {
    const doc = await PDFDocument.create()
    doc.addPage([300, 300])
    applyAttachments(doc, { add: [{ name: 'z.txt', bytesBase64: b64('zzz') }] })
    expect(attachmentLabels(doc)).toEqual(['z.txt'])

    const context = doc.context
    const kidsNode = context.obj({
      Kids: [context.register(context.obj({ Names: [] }))],
    })
    doc.catalog.set(PDFName.of('Names'), context.obj({ EmbeddedFiles: context.register(kidsNode) }))
    expect(() =>
      applyAttachments(doc, { add: [{ name: 'x.txt', bytesBase64: b64('x') }] }),
    ).toThrow(AttachmentsError)
  })
})

describe('AttachmentsPanel narrow sidebar layout', () => {
  it('renders the file name on its own full-width row and badges as sibling items on the wrapped second row', () => {
    const html = renderToStaticMarkup(
      createElement(AttachmentsPanel, {
        t: ((key: string) => key) as TFunc,
        rows: [
          { name: 'data-table.csv', bytes: 920, saved: true, removing: true },
          { name: 'extra-note.txt', bytes: 4608, saved: false },
        ],
        onAdd: () => {},
        onExport: () => {},
        onToggleRemove: () => {},
      }),
    )
    expect(html).toContain(
      '<div class="pdf-attachment-name" title="data-table.csv">data-table.csv</div><span class="pdf-attachment-tag">attachmentsPendingRemove</span><div class="pdf-attachment-size">920 B</div>',
    )
    expect(html).toContain(
      '<div class="pdf-attachment-name" title="extra-note.txt">extra-note.txt</div><span class="pdf-attachment-tag">attachmentsPendingAdd</span><div class="pdf-attachment-size">4.5 KB</div>',
    )

    const css = readFileSync(resolve(__dirname, '../src/renderer/styles.css'), 'utf8')
    const attachStart = css.indexOf('\n.pdf-attachment {')
    expect(attachStart).toBeGreaterThan(0)
    expect(css.slice(attachStart, css.indexOf('}', attachStart))).toContain('flex-wrap: wrap')

    const nameStart = css.indexOf('\n.pdf-attachment-name {')
    expect(nameStart).toBeGreaterThan(0)
    expect(css.slice(nameStart, css.indexOf('}', nameStart))).toContain('flex: 1 0 100%')
  })
})
