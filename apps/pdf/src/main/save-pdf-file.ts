import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber } from 'pdf-lib'
import type { SavePdfRequest, StaticFormFillRecord } from '../shared/ipc'
import { removeAnnotations } from './annot-remove'
import { writePdfAtomically } from './atomic-write'
import { openFileBackedDocument, type FileBackedDocument } from './file-backed-document'
import { appendDocumentUpdate, appendPageContentUpdate } from './incremental-save'
import { extractEditablePages, extractPages } from './page-extract'
import { PdfFileReader, UnsupportedPdfStructure } from './pdf-file-reader'
import { mayCarrySignature } from './pdf-signatures'
import {
  applyDocumentEdits,
  applySaveRequest,
  contentEditFailures,
  failOnContentEditFailures,
  parseStaticFormFills,
  readStaticFormFills,
  STATIC_FORM_FILLS_KEY,
  verifyContentEdits,
  type SavePdfSkips,
} from './save-pdf'

/**
 * The save pipeline over files on disk. Desktop only (node:fs); the bytes-in/bytes-out
 * core is save-pdf.ts, shared with the web frame.
 */

/** readStaticFormFills for a file on disk: the one catalog entry is read where it
    is, and only a file that cannot be read that way is parsed as a whole */
export async function readStaticFormFillsAt(path: string): Promise<StaticFormFillRecord[]> {
  let stored: string | undefined
  try {
    stored = storedStaticFormFills(path)
  } catch {
    return readStaticFormFills(new Uint8Array(await readFile(path)))
  }
  return stored === undefined ? [] : parseStaticFormFills(stored)
}

export async function loadPdfFile(path: string): Promise<PDFDocument> {
  return PDFDocument.load(new Uint8Array(await readFile(path)), { updateMetadata: false })
}

/**
 * A change written to the file at once (Replace pages, Page size, Crop, Insert
 * PDF). It is made on a document that reads the file object by object and the
 * objects it changed are appended, so the cost follows the change, not the
 * file; a file that needs the whole document is loaded and written whole.
 * `edit` may run twice, on a fresh document the second time.
 */
export async function editPdfFile<T>(
  path: string,
  edit: (doc: PDFDocument) => T | Promise<T>,
): Promise<T> {
  const appended = await editPdfFileByUpdate(path, edit)
  if (appended) return appended.value
  const doc = await loadPdfFile(path)
  const value = await edit(doc)
  await writePdfAtomically(path, await doc.save({ useObjectStreams: false }))
  return value
}

async function editPdfFileByUpdate<T>(
  path: string,
  edit: (doc: PDFDocument) => T | Promise<T>,
): Promise<{ value: T } | null> {
  let document: FileBackedDocument
  try {
    document = openFileBackedDocument(path)
  } catch (err) {
    if (err instanceof UnsupportedPdfStructure) return null
    throw err
  }
  try {
    const value = await edit(document.doc)
    await document.doc.flush()
    await appendDocumentUpdate({
      sourcePath: path,
      targetPath: path,
      document,
      expectedPages: document.doc.getPageCount(),
    })
    return { value }
  } catch (err) {
    // raised while reading, before anything is written
    if (err instanceof UnsupportedPdfStructure) return null
    throw err
  } finally {
    document.close()
  }
}

/**
 * Apply the request to the PDF at sourcePath and atomically write the result to targetPath
 * (temp file next to the target + rename, so a mid-write crash can't corrupt it).
 * The source file is only ever read: Save As (targetPath !== sourcePath) must never mutate
 * the original document, and a failed or cancelled save leaves both paths untouched.
 * In-place Save passes targetPath === sourcePath.
 * Returns the edits that no longer matched the document and were skipped.
 */
export async function savePdfToPath(
  sourcePath: string,
  targetPath: string,
  request: SavePdfRequest,
): Promise<SavePdfSkips> {
  const skips =
    (await saveContentEditsByPage(sourcePath, targetPath, request)) ??
    (await saveObjectEdits(sourcePath, targetPath, request))
  if (targetPath !== sourcePath && !request.encryption) await dropOldVersions(targetPath)
  return skips
}

const OLD_VERSIONS_WORTH_DROPPING = 0.2

/**
 * Saving appends, so a file edited many times carries the versions it replaced.
 * A copy is the moment to leave them behind: once they outweigh this share of
 * the rest, Save As writes the document out whole. A signed file is
 * left as it is, a signature only covers the bytes it was made over.
 */
async function dropOldVersions(path: string): Promise<void> {
  try {
    const pages = pagesBehindOldVersions(path)
    if (pages === null) return
    const appended = await readFile(path)
    // a signature the catalog does not announce
    if (mayCarrySignature(appended)) return
    const doc = await PDFDocument.load(new Uint8Array(appended), { updateMetadata: false })
    if (doc.getPageCount() !== pages) return
    const whole = await doc.save({ useObjectStreams: true, updateFieldAppearances: false })
    if (whole.length < appended.length) await writePdfAtomically(path, whole)
  } catch (err) {
    // the copy is complete as it stands
    console.warn('[pdf] save as kept the appended versions:', err)
  }
}

export function carriesOldVersions(path: string): boolean {
  return pagesBehindOldVersions(path) !== null
}

/** The page count of a file worth writing out whole, null for any other */
function pagesBehindOldVersions(path: string): number | null {
  let reader: PdfFileReader
  try {
    reader = new PdfFileReader(path)
  } catch (err) {
    if (err instanceof UnsupportedPdfStructure) return null
    throw err
  }
  try {
    const replaced = reader.replacedBytes
    const worth = replaced > (reader.fileSize - replaced) * OLD_VERSIONS_WORTH_DROPPING
    return worth && !isSigned(reader) ? reader.pageRefs().length : null
  } catch (err) {
    if (err instanceof UnsupportedPdfStructure) return null
    throw err
  } finally {
    reader.close()
  }
}

function isSigned(reader: PdfFileReader): boolean {
  const catalog = reader.resolve(reader.trailer.get(PDFName.of('Root')))
  if (!(catalog instanceof PDFDict)) return false
  if (catalog.has(PDFName.of('Perms'))) return true
  const form = reader.resolve(catalog.get(PDFName.of('AcroForm')))
  const flags = form instanceof PDFDict ? reader.resolve(form.get(PDFName.of('SigFlags'))) : null
  return flags instanceof PDFNumber && (flags.asNumber() & 1) !== 0
}

const NO_SKIPS: SavePdfSkips = {
  skippedTextEdits: [],
  skippedTextInserts: [],
  skippedImageEdits: [],
  skippedStampMoves: [],
}

async function saveObjectEdits(
  sourcePath: string,
  targetPath: string,
  request: SavePdfRequest,
): Promise<SavePdfSkips> {
  return (
    (await saveObjectEditsByUpdate(sourcePath, targetPath, request)) ??
    saveWholeDocument(sourcePath, targetPath, request)
  )
}

/**
 * A request that only edits the document's objects (annotations, form data,
 * page rotation / removal / order, bookmarks, properties, attachments) is
 * made on a document that reads the file object by object, and the objects it
 * changed are appended as an incremental update: the cost follows the edit,
 * not the file. Null when the file or the request needs the whole document
 * (protected, redaction, content edits, pages that do not exist yet).
 */
async function saveObjectEditsByUpdate(
  sourcePath: string,
  targetPath: string,
  request: SavePdfRequest,
): Promise<SavePdfSkips | null> {
  if (
    contentEditPages(request).length > 0 ||
    request.redactions?.length ||
    request.encryption ||
    request.decryption ||
    request.blankPages?.length
  ) {
    return null
  }
  let document: FileBackedDocument
  try {
    document = openFileBackedDocument(sourcePath)
  } catch (err) {
    if (err instanceof UnsupportedPdfStructure) return null
    throw err
  }
  try {
    if (request.annotDeletes?.length) removeAnnotations(document.doc, request.annotDeletes)
    const skippedStampMoves = await applyDocumentEdits(document.doc, request)
    // fonts and images are only turned into objects here
    await document.doc.flush()
    await appendDocumentUpdate({
      sourcePath,
      targetPath,
      document,
      expectedPages: document.doc.getPageCount(),
    })
    return { ...NO_SKIPS, skippedStampMoves }
  } catch (err) {
    // raised while reading, before anything is written
    if (err instanceof UnsupportedPdfStructure) return null
    throw err
  } finally {
    document.close()
  }
}

function contentEditPages(request: SavePdfRequest): number[] {
  const pages = [
    ...(request.textEdits ?? []),
    ...(request.textInserts ?? []),
    ...(request.imageEdits ?? []),
  ].map((edit) => edit.pageIndex)
  return [...new Set(pages)].sort((a, b) => a - b)
}

function storedStaticFormFills(path: string): string | undefined {
  const reader = new PdfFileReader(path)
  try {
    const catalog = reader.resolve(reader.trailer.get(PDFName.of('Root')))
    const value =
      catalog instanceof PDFDict ? reader.resolve(catalog.get(STATIC_FORM_FILLS_KEY)) : undefined
    return value instanceof PDFHexString ? value.decodeText() : undefined
  } finally {
    reader.close()
  }
}

/** The request without its content edits, or null when those were all it asked for */
function withoutContentEdits(request: SavePdfRequest, sourcePath: string): SavePdfRequest | null {
  const fills = request.staticFormFills
  const stored = fills === undefined ? undefined : storedStaticFormFills(sourcePath)
  // the editor sends the complete set on every save; only a difference is a change
  const fillsChanged =
    fills !== undefined &&
    (stored === undefined ? fills.length > 0 : JSON.stringify(fills) !== stored)
  const other =
    fillsChanged ||
    request.markups.length > 0 ||
    request.drawings.length > 0 ||
    request.formValues.length > 0 ||
    request.stamps.length > 0 ||
    !!request.annotDeletes?.length ||
    !!request.noteEdits?.length ||
    !!request.formWidgetEdits?.length ||
    !!request.formFields?.length ||
    !!request.rotations?.length ||
    !!request.deletedPages?.length ||
    request.pageOrder !== undefined ||
    request.metadata !== undefined ||
    (request.outline !== undefined && request.outline !== null) ||
    request.attachments !== undefined
  return other ? { ...request, textEdits: [], textInserts: [], imageEdits: [] } : null
}

/**
 * Text and image edits rewrite single pages, so they are made on those pages
 * alone and appended to the file as they are: the work and the memory follow
 * the edited pages, not the document, and everything else in the file stays
 * byte for byte what it was. Whatever else the request carries is then applied
 * to that result the usual way. Null when the file or the request needs the
 * whole document (protected, redaction, pages that do not exist yet).
 */
async function saveContentEditsByPage(
  sourcePath: string,
  targetPath: string,
  request: SavePdfRequest,
): Promise<SavePdfSkips | null> {
  const pageIndices = contentEditPages(request)
  if (
    pageIndices.length === 0 ||
    request.redactions?.length ||
    request.encryption ||
    request.decryption ||
    request.blankPages?.length
  ) {
    return null
  }
  const extracted = await extractEditablePages(sourcePath, pageIndices)
  if (!extracted) return null
  const local = new Map(pageIndices.map((pageIndex, i) => [pageIndex, i]))
  const scopedEdits = <T extends { pageIndex: number }>(edits: T[] | undefined): T[] =>
    (edits ?? []).map((edit) => ({ ...edit, pageIndex: local.get(edit.pageIndex)! }))
  // array order is kept: skips of inserts and image edits are reported by position
  const scoped: SavePdfRequest = {
    path: request.path,
    markups: [],
    drawings: [],
    formValues: [],
    stamps: [],
    textEdits: scopedEdits(request.textEdits),
    textInserts: scopedEdits(request.textInserts),
    imageEdits: scopedEdits(request.imageEdits),
  }
  const { bytes, ...scopedSkips } = await applySaveRequest(extracted, scoped)
  const onSourcePage = <T extends { pageIndex: number }>(skipped: T[]): T[] =>
    skipped.map((skip) => ({ ...skip, pageIndex: pageIndices[skip.pageIndex] ?? skip.pageIndex }))
  const skips: SavePdfSkips = {
    skippedTextEdits: onSourcePage(scopedSkips.skippedTextEdits),
    skippedTextInserts: onSourcePage(scopedSkips.skippedTextInserts),
    skippedImageEdits: onSourcePage(scopedSkips.skippedImageEdits),
    skippedStampMoves: [],
  }
  const append = (writeTo: string): Promise<void> =>
    appendPageContentUpdate({
      sourcePath,
      targetPath: writeTo,
      edited: bytes,
      pageIndices,
      verify: async (written) => {
        const readBack = await extractPages(written, pageIndices)
        if (!readBack) throw new Error('save-verify-failed: the written file does not open')
        const failures = await contentEditFailures(readBack, scoped, scopedSkips)
        failOnContentEditFailures(
          failures.map((f) => ({ ...f, pageIndex: pageIndices[f.pageIndex] ?? f.pageIndex })),
        )
      },
    })
  try {
    const rest = withoutContentEdits(request, sourcePath)
    if (rest === null) {
      await append(targetPath)
      return skips
    }
    const staging = await mkdtemp(join(tmpdir(), 'uniwork-pdf-save-'))
    try {
      const staged = join(staging, 'content-edits.pdf')
      await append(staged)
      const { skippedStampMoves } = await saveObjectEdits(staged, targetPath, rest)
      return { ...skips, skippedStampMoves }
    } finally {
      await rm(staging, { recursive: true, force: true })
    }
  } catch (err) {
    // raised before anything is written
    if (err instanceof UnsupportedPdfStructure) return null
    throw err
  }
}

async function saveWholeDocument(
  sourcePath: string,
  targetPath: string,
  request: SavePdfRequest,
): Promise<SavePdfSkips> {
  const { bytes, ...skips } = await applySaveRequest(
    new Uint8Array(await readFile(sourcePath)),
    request,
  )
  await verifyContentEdits(bytes, request, skips)
  await writePdfAtomically(targetPath, bytes)
  return skips
}
