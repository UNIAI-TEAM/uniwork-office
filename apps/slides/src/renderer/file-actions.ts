/**
 * File actions extracted from App.tsx: save / save-as, image & PDF
 * export. Each function takes the ActionCtx built fresh per call.
 * (Printing lives in components/PrintDialog.tsx — preview + options dialog.)
 */
import { isWriteRefused, SAVE_REFUSED_LABELS, shortFileError } from '@genoffice/ui'
import type { RenderNode, RenderSlide } from '@genoffice/pptx-render'
import type { ExportPdfLink } from '../shared/ipc'
import { baseName } from '../shared/base-name'
import type { ActionCtx } from './action-context'
import { collectExportPdfLinks } from './export-links'
import { renderSlidesToPdfPages } from './export-pages'
import { renderSlidesToImageBase64 } from './export-render'
import {
  exportVideo,
  type VideoExportOptions,
  type VideoExportResult,
} from './video-export/export-video'
import { getLang, t } from './i18n/locale'
import { showToast } from './components/toast-bus'
import { flushActiveEdit } from './active-edit'
export { flushActiveEdit }
import { videoExportApi, cap, isViewOnly, isWeb } from './capabilities'

let refusedSave = false

/** Whether the last save to fail since the last call was refused by the file or its folder. */
export function takeRefusedSave(): boolean {
  const refused = refusedSave
  refusedSave = false
  return refused
}

/** A refused write says what to do next; any other failure keeps its code. */
const saveFailedText = (error: unknown): string => {
  // the last failure decides: one that was not a refusal clears an earlier one
  refusedSave = isWriteRefused(error)
  return refusedSave
    ? SAVE_REFUSED_LABELS[getLang()]
    : t('appStatusSaveFailed', { error: shortFileError(error) })
}

/**
 * After save: swap the render tree, mapping selection/edit state to new ids by
 * per-page node ordinal. A box or cell opened while the save ran keeps its id and
 * stays open, so what was typed or hidden in it is not dropped.
 */
export function adoptSavedSlides(ctx: ActionCtx, next: RenderSlide[]): void {
  const page = ctx.slides[ctx.current]
  const remap = (id: string) => {
    const i = page?.nodes.findIndex((n) => n.sourceId === id) ?? -1
    return i >= 0 ? (next[ctx.current]?.nodes[i]?.sourceId ?? null) : null
  }
  const has = (nodes: readonly RenderNode[], id: string): boolean =>
    nodes.some((n) => n.sourceId === id || (n.type === 'group' && has(n.children, id)))
  const kept = (id: string) => next.some((slide) => has(slide.nodes, id))
  ctx.setSelectedIds((ids) => ids.map(remap).filter((x): x is string => x !== null))
  ctx.setEnteredGroupId(null) // Group children ids can't be mapped by top-level ordinal; exit in-group editing after save
  // A stale edit target (page gone, deck shrunk) cannot be mapped: drop it rather than keep an id no node owns
  ctx.setEditing((e) => {
    if (e && kept(e.sourceId)) return e
    const id = e && remap(e.sourceId)
    return id ? { sourceId: id } : null
  })
  ctx.setEditingCell((c) => {
    if (c && kept(c.sourceId)) return c
    const id = c && remap(c.sourceId)
    return id && c ? { ...c, sourceId: id } : null
  })
  ctx.setSlides(next)
}

/** An edit that landed while the save ran is not in the file: main knows, and it stays unsaved. */
async function settleDirty(ctx: ActionCtx): Promise<void> {
  ctx.setDirty((await window.slidesApi.isDirty?.().catch(() => false)) ?? false)
}

/**
 * Serializes save passes: a call that arrives while a save is in flight waits
 * for it instead of running concurrently. Two overlapping saves write the
 * same file with two `createWriteStream` pipes — interleaved zip streams,
 * truncated pptx, or EPERM/EBUSY on Windows. The queue is a simple promise
 * chain: each caller awaits the previous tail, then runs its own pass.
 */
let saveTail: Promise<unknown> | null = null

/**
 * Runs `pass` after the in-flight save (if any) finishes, and becomes the
 * tail subsequent saves wait on. A pass that throws still releases the
 * queue; the error propagates to its own caller only.
 */
async function runSerialized<T>(pass: () => Promise<T>): Promise<T> {
  const prior = saveTail
  const current = (async (): Promise<T> => {
    if (prior) await prior.catch(() => undefined)
    return pass()
  })()
  const tail = current.then(
    () => undefined,
    () => undefined,
  )
  saveTail = tail
  void current.then(
    () => {
      if (saveTail === tail) saveTail = null
    },
    () => {
      if (saveTail === tail) saveTail = null
    },
  )
  return current
}

/**
 * `origin` 'auto' marks an AutoSave pass so the main process can keep it off a
 * UniWork document and out of the UniWork user-save hook; every explicit Save
 * (button, menu, shortcut, close-guard Save) leaves it at 'user'.
 */
export async function save(
  getCtx: () => ActionCtx,
  quiet = false,
  origin: 'user' | 'auto' | 'in-place' = 'user',
): Promise<boolean> {
  // web frame without the host's save grant: the deck is view-only
  if (isViewOnly()) return false
  return runSerialized(async () => {
    // resolved only now: a queued pass must remap selection against the tree the prior save adopted
    const ctx = getCtx()
    await flushActiveEdit(ctx)
    await ctx.flushNotes()
    const r = await window.slidesApi.save(origin)
    if (r.ok) {
      if (r.slides) adoptSavedSlides(ctx, r.slides)
      if (r.path) ctx.setPath(r.path)
      await settleDirty(ctx)
      const saved = t('appStatusSaved')
      ctx.setStatus(saved)
      if (!quiet) showToast(saved)
    } else if (!r.canceled && (!isWeb() || r.error)) {
      console.error('[slides] save failed', r.error)
      const failed = saveFailedText(r.error ?? t('appErrorCanceled'))
      ctx.setStatus(failed)
      // quiet suppresses the success toast only — a failed save (incl. the 30s
      // auto-save) must surface, or edits silently stop reaching disk
      showToast(failed, 'error')
    }
    return r.ok
  })
}

/** File > Rename… and Move… wait for a save in flight: its write still names the old path */
export const afterSaves = <T>(pass: () => Promise<T>): Promise<T> => runSerialized(pass)

export async function saveAs(getCtx: () => ActionCtx): Promise<void> {
  if (!cap('saveAs')) return
  await saveAsWithName(getCtx, null)
}

/** File > Save as Template…: a .potx copy; the deck keeps its own file and its unsaved state */
export async function saveAsTemplate(getCtx: () => ActionCtx): Promise<void> {
  await runSerialized(async () => {
    const ctx = getCtx()
    await flushActiveEdit(ctx)
    await ctx.flushNotes()
    // the first slide becomes the preview picture of a template that carries none
    const now = getCtx()
    const preview = now.slides[0]
      ? await renderSlidesToImageBase64([now.slides[0]], now.images, {
          format: 'png',
          pixelRatio: 0.5,
        }).catch((): string[] => [])
      : []
    const r = await window.slidesApi.saveAsTemplate(exportBaseName(now), preview[0])
    if (r.ok && r.path) ctx.setStatus(t('appStatusTemplateSaved', { path: r.path }))
    else if (r.error) ctx.setStatus(t('appStatusSaveFailed', { error: r.error }))
  })
}

/**
 * Save As with the name the reader chose.
 *
 * A null name means "the deck's current name", which is read inside the queue:
 * a save that landed while this call was waiting may have changed it.
 */
export async function saveAsWithName(getCtx: () => ActionCtx, name: string | null): Promise<void> {
  // Same queue as save(): Save + Save As (or double Save As) write through
  // the same main-process pipe and would interleave without it.
  await runSerialized(async () => {
    const ctx = getCtx()
    await flushActiveEdit(ctx)
    await ctx.flushNotes()
    const target = name ?? (baseName(ctx.path ?? '') || 'presentation.pptx')
    const r = await window.slidesApi.saveAs(target)
    if (r.ok) {
      if (r.slides) adoptSavedSlides(ctx, r.slides)
      ctx.setPath(r.path ?? ctx.path)
      await settleDirty(ctx)
      const saved = t('appStatusSavedAs')
      ctx.setStatus(saved)
      showToast(saved)
    } else if (r.error) {
      // a canceled dialog returns ok:false without error — only real write
      // failures surface, matching the docs/sheets save-as feedback
      console.error('[slides] save failed', r.error)
      const failed = saveFailedText(r.error)
      ctx.setStatus(failed)
      showToast(failed, 'error')
    }
  })
}

/** Export base name: file name without the .pptx extension */
export function exportBaseName(ctx: ActionCtx): string {
  return (baseName(ctx.path ?? '') || t('appUntitledPresentation')).replace(/\.pptx$/i, '')
}

/** Export as images: each page (skipping hidden ones) rendered offscreen to 2x PNG or JPG, written to disk by the main process */
export async function exportImages(ctx: ActionCtx, format: 'png' | 'jpg' = 'png'): Promise<void> {
  if (!cap('saveAs')) return
  const visible = ctx.slides.filter((s) => !s.hidden)
  if (visible.length === 0) {
    ctx.setStatus(t('appExportNoSlides'))
    return
  }
  const dir = await window.slidesApi.pickExportDir()
  if (!dir) return
  ctx.setStatus(t('appExportImagesProgress', { count: visible.length }))
  try {
    const pages = await renderSlidesToImageBase64(visible, ctx.images, { format })
    const r = await window.slidesApi.exportImages({
      dir,
      baseName: exportBaseName(ctx),
      format,
      pngsBase64: pages,
    })
    ctx.setStatus(
      r.ok
        ? t('appExportImagesDone', { count: r.paths?.length ?? 0, dir })
        : t('appExportImagesFailed', { error: r.error ?? t('appUnknownError') }),
    )
  } catch (err) {
    ctx.setStatus(t('appExportImagesFailed', { error: String(err) }))
  }
}

/** Export as video: save dialog, then the offline show encoded to MP4; the dialog shows progress and cancels */
export async function exportVideoFile(
  getCtx: () => ActionCtx,
  opts: VideoExportOptions,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
): Promise<VideoExportResult> {
  const api = videoExportApi()
  if (!api || signal.aborted) return { ok: false, cancelled: true }
  await flushActiveEdit(getCtx())
  await getCtx().flushNotes()
  const ctx = getCtx()
  if (!(await api.getVideoExportSupport().catch(() => false))) {
    const error = t('appExportVideoUnsupported')
    ctx.setStatus(error)
    showToast(error, 'error')
    return { ok: false, unsupported: true, error }
  }
  if (!ctx.slides.some((s) => !s.hidden)) {
    ctx.setStatus(t('appExportNoSlides'))
    return { ok: false, cancelled: true }
  }
  let path: string | null
  try {
    path = await api.pickExportVideoPath(`${exportBaseName(ctx)}.mp4`)
  } catch (error) {
    const message = t('appExportVideoFailed', { error: shortFileError(String(error)) })
    ctx.setStatus(message)
    showToast(message, 'error')
    return { ok: false, error: message }
  }
  if (!path || signal.aborted) return { ok: false, cancelled: true }
  const r = await exportVideo(
    { slides: ctx.slides, images: ctx.images, path },
    opts,
    onProgress,
    signal,
  )
  if (r.ok) {
    ctx.setStatus(t('appExportVideoDone', { path: r.path }))
    showToast(t('appExportVideoDone', { path: r.path }))
  } else if (!r.cancelled) {
    const msg = r.unsupported
      ? t('appExportVideoUnsupported')
      : t('appExportVideoFailed', { error: r.error })
    ctx.setStatus(msg)
    showToast(msg, 'error')
  }
  return r
}

/**
 * Element and text-run hyperlinks of every exported page as clickable overlay
 * rects (the pages are rasterized, so links must ride along separately). Link
 * fetch failures degrade to a link-less PDF rather than failing the export.
 */
async function collectPdfLinks(ctx: ActionCtx): Promise<ExportPdfLink[][]> {
  const modelIndexes = ctx.slides.flatMap((s, i) => (s.hidden ? [] : [i]))
  const pageOfModelIndex = new Map(modelIndexes.map((mi, page) => [mi, page] as const))
  try {
    const [linkLists, runLinkLists] = await Promise.all([
      Promise.all(modelIndexes.map((mi) => window.slidesApi.getSlideLinks(mi))),
      Promise.all(modelIndexes.map((mi) => window.slidesApi.getRunLinks(mi))),
    ])
    const visible = modelIndexes.map((mi) => ctx.slides[mi]!)
    return collectExportPdfLinks(visible, linkLists, runLinkLists, pageOfModelIndex)
  } catch {
    return []
  }
}

/**
 * Export as PDF: each page (skipping hidden ones) rendered to vector SVG (text
 * stays text; a page the SVG backend cannot build falls back to its 2x PNG);
 * main process printToPDF in a hidden window.
 *
 * `outPath` skips the save dialog — the headless CLI entry already knows where
 * the file goes. Resolves true only when a PDF was written.
 */
export async function exportPdf(ctx: ActionCtx, outPath?: string): Promise<boolean> {
  if (!outPath && !cap('exportPdf')) return false
  const visible = ctx.slides.filter((s) => !s.hidden)
  if (visible.length === 0) {
    ctx.setStatus(t('appExportNoSlides'))
    return false
  }
  const target = outPath ?? (await window.slidesApi.pickExportPdfPath(`${exportBaseName(ctx)}.pdf`))
  if (!target) return false
  ctx.setStatus(t('appExportPdfProgress'))
  try {
    const { pages, fontCss } = await renderSlidesToPdfPages(visible, ctx.images)
    const links = await collectPdfLinks(ctx)
    const r = await window.slidesApi.exportPdf({
      filePath: target,
      pages,
      widthPx: visible[0].widthPx,
      heightPx: visible[0].heightPx,
      links,
      fontCss,
    })
    ctx.setStatus(
      r.ok
        ? t('appExportPdfDone', { path: r.path ?? '' })
        : t('appExportPdfFailed', { error: r.error ?? t('appUnknownError') }),
    )
    return r.ok
  } catch (err) {
    ctx.setStatus(t('appExportPdfFailed', { error: String(err) }))
    return false
  }
}
