import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { PDFDocument } from 'pdf-lib'
import { buildBlankDocx } from '@genoffice/docx-engine'
import { describe, expect, it, vi } from 'vitest'
import { exportPdfDocxAsText, pdfConvertTarget } from '../src/main/pdf-convert/text-export'
import {
  cancelActivePdfConvert,
  runPdfConvertExportFlow,
  type PdfConvertExportProgressEvent,
} from '../src/main/pdf-convert/convert-host'

async function documentPaths() {
  const dir = mkdtempSync(join(tmpdir(), 'pdf-text-export-test-'))
  const source = join(dir, 'notes.pdf')
  const pdf = await PDFDocument.create()
  pdf.addPage().drawText('Ordinary export notes')
  writeFileSync(source, await pdf.save())
  return { dir, source }
}

describe('PDF text export destination and staging', () => {
  it.each(['md', 'html'] as const)(
    'accepts a new %s document and refuses the original or a managed target',
    async (format) => {
      const { dir, source } = await documentPaths()
      const target = join(dir, 'notes.' + format)
      expect(
        pdfConvertTarget({ canceled: false, filePath: target }, source, format, () => false),
      ).toBe(target)
      expect(pdfConvertTarget({ canceled: true }, source, format, () => false)).toBeNull()
      expect(
        pdfConvertTarget({ canceled: false, filePath: source }, source, format, () => false),
      ).toBeNull()
      expect(
        pdfConvertTarget({ canceled: false, filePath: target }, source, format, () => true),
      ).toBeNull()
    },
  )

  it.each(['md', 'html'] as const)(
    'serializes and atomically saves %s after the final permission check',
    async (format) => {
      const { dir, source } = await documentPaths()
      const original = readFileSync(source)
      const target = join(dir, 'notes.' + format)
      const docx = await buildBlankDocx()
      const events: string[] = []
      let stagingDir = ''
      await exportPdfDocxAsText(
        docx,
        target,
        format,
        source,
        async (input, output, actualFormat) => {
          stagingDir = dirname(input)
          expect(actualFormat).toBe(format)
          expect(readFileSync(input)).toEqual(Buffer.from(docx))
          expect(output).not.toBe(target)
          events.push('serialize')
          writeFileSync(output, format === 'md' ? '# Ordinary notes\n' : '<h1>Ordinary notes</h1>')
        },
        () => {
          events.push('permission')
          expect(existsSync(target)).toBe(false)
        },
      )
      expect(events).toEqual(['serialize', 'permission'])
      expect(readFileSync(target, 'utf8')).toContain('Ordinary notes')
      expect(readFileSync(source)).toEqual(original)
      expect(existsSync(stagingDir)).toBe(false)
    },
  )

  it('keeps an existing destination when serialization fails or permission changes before commit', async () => {
    const { dir, source } = await documentPaths()
    const target = join(dir, 'notes.html')
    writeFileSync(target, '<p>Previous notes</p>')
    const docx = await buildBlankDocx()
    let stage = ''
    await expect(
      exportPdfDocxAsText(
        docx,
        target,
        'html',
        source,
        async (input, output) => {
          stage = dirname(input)
          writeFileSync(output, '<p>Unfinished</p>')
          throw new Error('Export unavailable')
        },
        () => {},
      ),
    ).rejects.toThrow('Export unavailable')
    expect(existsSync(stage)).toBe(false)
    expect(readFileSync(target, 'utf8')).toBe('<p>Previous notes</p>')
    await expect(
      exportPdfDocxAsText(
        docx,
        target,
        'html',
        source,
        async (input, output) => {
          stage = dirname(input)
          writeFileSync(output, '<p>New notes</p>')
        },
        () => {
          throw new Error('Export permission changed')
        },
      ),
    ).rejects.toThrow('Export permission changed')
    expect(existsSync(stage)).toBe(false)
    expect(readFileSync(target, 'utf8')).toBe('<p>Previous notes</p>')
  })
})

describe('PDF text formats use the shared conversion lifecycle', () => {
  it.each(['md', 'html'] as const)(
    'reports %s while using DOCX reconstruction and settles before writing',
    async (format) => {
      const events: Array<string | PdfConvertExportProgressEvent> = []
      const result = {
        docx: await buildBlankDocx(),
        pageResults: [{ page: 1, status: 'ok' as const }],
        scannedDocument: false,
      }
      const unused = vi.fn(async () => {
        throw new Error('Wrong reconstruction engine')
      })
      const out = await runPdfConvertExportFlow({
        kind: 'docx',
        format,
        pdfPath: 'notes.pdf',
        senderId: 7,
        prepareTarget: async () => 'notes.' + format,
        setProgressBar: () => {},
        closePasswordDialog: () => {},
        sendProgress: (p) => events.push(p),
        promptPassword: async () => null,
        convertDocx: async (_path, _prompt, progress) => {
          progress(1, 1)
          return result
        },
        convertPptx: unused,
        convertXlsx: unused,
        writeDocx: async () => {
          expect(events.at(-1)).toEqual({ format, page: 1, total: 1, done: true })
          expect(cancelActivePdfConvert(7)).toBe(false)
          events.push('write')
        },
        writePptx: unused,
        writeXlsx: unused,
        showDocxNotice: async () => {
          events.push('notice')
        },
        showPptxNotice: unused,
        showXlsxNotice: unused,
        showError: (err) => {
          throw err
        },
      })
      expect(out).toBe('notes.' + format)
      expect(events).toEqual([
        { format, page: 0, total: 0 },
        { format, page: 1, total: 1 },
        { format, page: 1, total: 1, done: true },
        'write',
        'notice',
      ])
      expect(unused).not.toHaveBeenCalled()
    },
  )
})
