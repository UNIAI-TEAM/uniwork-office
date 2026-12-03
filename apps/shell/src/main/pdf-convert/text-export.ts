import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { atomicWriteFile } from '../atomic-write'
import { pdfSaveAsTarget } from '../rename-validation'
import type { PdfConvertFormat } from '../../../../pdf/src/shared/ipc'

export type PdfTextFormat = 'md' | 'html'

/** A conversion is a new local document, never an in-place PDF or managed-copy save. */
export function pdfConvertTarget(
  picked: { canceled: boolean; filePath?: string },
  source: string,
  format: PdfConvertFormat,
  isManaged: (path: string) => boolean,
): string | null {
  const target = pdfSaveAsTarget(picked, source)
  if (!target || extname(target).toLowerCase() !== `.${format}` || isManaged(target)) return null
  return target
}

/**
 * Reuse the Docs exporter on the reconstructed document. Both intermediate
 * files stay private until serialization succeeds; the selected destination
 * is committed by the shell's existing atomic writer after permission recheck.
 */
export async function exportPdfDocxAsText(
  docx: Uint8Array,
  target: string,
  format: PdfTextFormat,
  sourceName: string,
  exportDocs: (input: string, output: string, format: PdfTextFormat) => Promise<void>,
  beforeCommit: () => void,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'uniwork-pdf-text-'))
  try {
    const stem = basename(sourceName, extname(sourceName))
    const input = join(dir, `${stem}.docx`)
    const output = join(dir, `${stem}.${format}`)
    await atomicWriteFile(input, docx)
    await exportDocs(input, output, format)
    const bytes = await readFile(output)
    beforeCommit()
    await atomicWriteFile(target, bytes)
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}
