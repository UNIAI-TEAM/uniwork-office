import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, RefObject } from 'react'
import { AnnotationMode, TextLayer } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { PDFDocumentProxy, PDFPageProxy, PageViewport, RenderTask } from 'pdfjs-dist'
import { pdfRectToCss, quadToRect } from './annotations'
import { markupLineRotation } from '../shared/markup-line'
import type { LocalMarkup, PageGeom } from './annotations'
import { summarizeDraw, startNightImageOverlayRender } from './night-image-overlay'
import type { NightImageOverlayPlan } from './night-image-overlay'
import { swapTextLayer } from './text-layer-swap'
import { PAGE_TURN, releaseDrawnPage, renderTurn, type RenderTurn } from './render-turns'
import { MAX_PAGE_RENDER_PIXELS } from './view-config'

function smoothPageImageUpscaling(context: CanvasRenderingContext2D): () => void {
  const drawImage = context.drawImage
  context.drawImage = (...args: [CanvasImageSource, ...number[]]) => {
    const [, , , sourceWidth, sourceHeight, , , destWidth, destHeight] = args
    // PDF.js disables interpolation at high zoom for images without /Interpolate.
    // Smooth enlarged image draws on the viewer canvas, including scanned text.
    if (!context.imageSmoothingEnabled && args.length === 9) {
      const { a, b, c, d } = context.getTransform()
      if (
        Math.abs(destWidth) * Math.hypot(a, b) > Math.abs(sourceWidth) ||
        Math.abs(destHeight) * Math.hypot(c, d) > Math.abs(sourceHeight)
      ) {
        context.imageSmoothingEnabled = true
        try {
          Reflect.apply(drawImage, context, args)
        } finally {
          context.imageSmoothingEnabled = false
        }
        return
      }
    }
    Reflect.apply(drawImage, context, args)
  }
  return () => {
    context.drawImage = drawImage
  }
}

/** Which items in the container are within the (expanded) viewport — shared lazy-render basis
    for pages/thumbnails. Rebuild the observer when enabled flips (sidebar toggles unmount/remount the root) */
export function useVisibleSet(
  rootRef: RefObject<HTMLElement | null>,
  count: number,
  rootMargin: string,
  enabled = true,
): { visible: Set<number>; setItemRef: (idx: number) => (el: HTMLElement | null) => void } {
  const [visible, setVisible] = useState<Set<number>>(new Set())
  const itemRefs = useRef<(HTMLElement | null)[]>([])
  useEffect(() => {
    const root = rootRef.current
    if (!enabled || !root || count === 0) return
    const io = new IntersectionObserver(
      (entries) => {
        setVisible((prev) => {
          const next = new Set(prev)
          for (const e of entries) {
            const idx = Number((e.target as HTMLElement).dataset.idx)
            if (e.isIntersecting) next.add(idx)
            else next.delete(idx)
          }
          return next
        })
      },
      { root, rootMargin },
    )
    for (const el of itemRefs.current) if (el) io.observe(el)
    return () => io.disconnect()
  }, [rootRef, count, rootMargin, enabled])
  return {
    visible,
    setItemRef: (idx) => (el) => {
      itemRefs.current[idx] = el
    },
  }
}

interface RenderedPageBase {
  page: PDFPageProxy
  baseCanvas: HTMLCanvasElement
  viewport: PageViewport
  dpr: number
  plan: NightImageOverlayPlan | null
  operators: number
  hasOverlay: boolean
}

/** How long a finished page bitmap waits for its text; well under the post-save barrier */
const TEXT_WAIT_MS = 500

function releaseCanvasPixels(canvas: HTMLCanvasElement): void {
  canvas.width = 0
  canvas.height = 0
}

function removeNightOverlayCanvases(holder: HTMLElement): void {
  for (const el of holder.querySelectorAll<HTMLCanvasElement>('canvas.pdf-night-images')) {
    releaseCanvasPixels(el)
    el.remove()
  }
}

function createNightOverlayCanvas(viewport: PageViewport): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.className = 'pdf-night-images'
  canvas.style.width = `${Math.floor(viewport.width)}px`
  canvas.style.height = `${Math.floor(viewport.height)}px`
  return canvas
}

/** Single page: renders canvas + text layer (select/copy) when visible, released once off-viewport */
export function PdfPage({
  doc,
  pageNo,
  scale,
  rotationDelta,
  visible,
  nightMode = false,
  onRenderState,
  onSelectionLost,
}: {
  doc: PDFDocumentProxy
  pageNo: number
  scale: number
  /** Unsaved rotation delta (clockwise degrees) */
  rotationDelta: number
  visible: boolean
  /** When true, embedded raster images stay un-inverted in a sibling overlay canvas */
  nightMode?: boolean
  onRenderState: (doc: PDFDocumentProxy, pageNo: number, pending: boolean) => void
  /** A redraw changed the text of a page the text selection runs through, and cleared it */
  onSelectionLost?: () => void
}) {
  const holderRef = useRef<HTMLDivElement>(null)
  const nightModeRef = useRef(nightMode)
  nightModeRef.current = nightMode
  const selectionLostRef = useRef(onSelectionLost)
  selectionLostRef.current = onSelectionLost
  const renderedRef = useRef<RenderedPageBase | null>(null)
  /** a render was started since the page was last hidden: PDF.js holds its data */
  const fetchedRef = useRef(false)
  const visibleRef = useRef(visible)
  visibleRef.current = visible

  useEffect(() => {
    const holder = holderRef.current
    if (!holder) return
    // Offscreen pages still release their bitmap. For an in-place rerender (save
    // reload, zoom, rotation), keep the previous canvas visible until its replacement
    // is fully rendered so the page never flashes white between document instances.
    if (!visible) {
      const fetched = fetchedRef.current
      fetchedRef.current = false
      renderedRef.current = null
      for (const el of holder.querySelectorAll<HTMLCanvasElement>('canvas')) {
        releaseCanvasPixels(el)
      }
      holder.replaceChildren()
      // PDF.js keeps a rendered page's operator list and decoded images until told
      // to let go; a render still running finishes first, and a page shown again
      // fetches them anew
      if (fetched) {
        void doc.getPage(pageNo).then(
          (page) => !visibleRef.current && page.cleanup(),
          () => undefined,
        )
      }
      // A page captured by the post-save barrier may scroll out before its replacement
      // renders. Its overlays are no longer mounted, so treat the cleared offscreen page
      // as settled instead of making the whole document wait for the timeout.
      onRenderState(doc, pageNo, false)
      return
    }
    // Visibility may change while a save reload is running. Register newly visible
    // pages dynamically so global preview cleanup cannot outrun their bitmap swap.
    onRenderState(doc, pageNo, true)
    fetchedRef.current = true
    let cancelled = false
    let renderTask: RenderTask | null = null
    let textLayer: TextLayer | null = null
    let imageTask: RenderTask | null = null
    let turn: RenderTurn | null = null
    void (async () => {
      const page = await doc.getPage(pageNo)
      if (cancelled) return
      turn = renderTurn(PAGE_TURN)
      try {
        await turn.ready
      } catch {
        return
      }
      const held = turn
      // a heavy page keeps the turn until its memory is collected
      let handedOn = false
      const release = (operators: number): void => {
        handedOn = true
        void releaseDrawnPage(page, operators).finally(() => held.done())
      }
      const draw = async (): Promise<void> => {
        // the effect may have ended in the tick the turn was granted
        if (cancelled) return
        const viewport = page.getViewport({ scale, rotation: (page.rotate + rotationDelta) % 360 })
        // Cap at 2x: on hi-dpi screens a 3x-dpr full-page bitmap doubles memory with no visible gain.
        // Deep zoom trades dpr for the pixel budget instead — the page is already magnified.
        const dpr = Math.min(
          window.devicePixelRatio || 1,
          2,
          Math.sqrt(MAX_PAGE_RENDER_PIXELS / (viewport.width * viewport.height)),
        )
        const canvas = document.createElement('canvas')
        canvas.width = Math.floor(viewport.width * dpr)
        canvas.height = Math.floor(viewport.height * dpr)
        canvas.style.width = `${Math.floor(viewport.width)}px`
        canvas.style.height = `${Math.floor(viewport.height)}px`
        const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true })
        const restoreDrawImage = context && smoothPageImageUpscaling(context)
        try {
          renderTask = page.render({
            canvas,
            viewport,
            // FormLayer renders interactive widgets as HTML. Exclude their saved appearance
            // streams from the page bitmap or filled values are drawn twice after a reload.
            annotationMode: AnnotationMode.ENABLE_FORMS,
            transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
          })
          await renderTask.promise
        } catch {
          releaseCanvasPixels(canvas)
          // cancelled, or a page that cannot be drawn: what it built so far goes the same way
          release(summarizeDraw(renderTask).operators)
          renderTask = null
          return
        } finally {
          restoreDrawImage?.()
        }
        const { operators, plan } = summarizeDraw(renderTask)
        renderTask = null
        if (cancelled) {
          releaseCanvasPixels(canvas)
          release(operators)
          return
        }
        const textDiv = document.createElement('div')
        textDiv.className = 'textLayer'
        const fillText = async () => {
          textLayer = new TextLayer({
            textContentSource: page.streamTextContent(),
            container: textDiv,
            viewport,
          })
          try {
            await textLayer.render()
          } finally {
            textLayer = null
          }
        }
        // A redraw fills its text first, so that bitmap and text change in the same step:
        // old text over the new bitmap could be edited or marked in the wrong place, and
        // a page without text would clear the user's selection
        const previousText = holder.querySelector<HTMLElement>(':scope > .textLayer')
        const filling = previousText ? fillText() : null
        let textComplete = false
        if (filling) {
          // Slow text does not hold the bitmap back for long: the page then changes with
          // the text read so far, and the old text, which no longer fits, goes
          let timer = 0
          await Promise.race([
            filling.then(
              () => (textComplete = true),
              () => {},
            ),
            new Promise((resolve) => (timer = window.setTimeout(resolve, TEXT_WAIT_MS))),
          ])
          window.clearTimeout(timer)
          if (cancelled) {
            releaseCanvasPixels(canvas)
            release(operators)
            return
          }
        }
        let imageCanvas: HTMLCanvasElement | null = null
        if (nightModeRef.current && plan) {
          const overlay = createNightOverlayCanvas(viewport)
          const handle = startNightImageOverlayRender({
            page,
            baseCanvas: canvas,
            imageCanvas: overlay,
            viewport,
            dpr,
            annotationMode: AnnotationMode.ENABLE_FORMS,
            plan,
            wrapContext: smoothPageImageUpscaling,
          })
          if (handle) {
            imageTask = handle.task
            try {
              await handle.promise
              imageCanvas = overlay
            } catch {
              releaseCanvasPixels(overlay)
            } finally {
              imageTask = null
            }
          }
        }
        release(operators)
        if (cancelled) {
          releaseCanvasPixels(canvas)
          if (imageCanvas) releaseCanvasPixels(imageCanvas)
          return
        }
        const attachOverlay = nightModeRef.current && imageCanvas !== null
        if (!attachOverlay && imageCanvas) {
          releaseCanvasPixels(imageCanvas)
          imageCanvas = null
        }
        for (const el of [...holder.children]) if (el !== previousText) el.remove()
        if (attachOverlay && imageCanvas) holder.prepend(canvas, imageCanvas)
        else holder.prepend(canvas)
        if (!previousText) holder.append(textDiv)
        else if (!swapTextLayer(previousText, textDiv, textComplete)) selectionLostRef.current?.()
        renderedRef.current = {
          page,
          baseCanvas: canvas,
          viewport,
          dpr,
          plan,
          operators,
          hasOverlay: attachOverlay,
        }
        // Notify after the bitmap swap, but before the browser paints. A post-save
        // reload uses this to remove the matching edit previews in the same frame.
        onRenderState(doc, pageNo, false)
        await (filling ?? fillText())
      }
      try {
        await draw()
      } finally {
        // anything thrown before the release must not leave the queue held
        if (!handedOn) held.done()
      }
    })().catch(() => {
      // A destroyed document can reject getPage as well as the raster/text
      // task. Only a real bitmap swap (or leaving the viewport) settles the barrier.
    })
    return () => {
      cancelled = true
      renderTask?.cancel()
      textLayer?.cancel()
      imageTask?.cancel()
      turn?.leave()
    }
  }, [doc, pageNo, scale, rotationDelta, visible, onRenderState])

  // Sync the un-inverted image overlay when nightMode toggles on an already-rendered page
  // without re-rendering the base canvas or resetting the text layer / selection.
  useEffect(() => {
    const holder = holderRef.current
    const rendered = renderedRef.current
    if (!holder || !visible || !rendered) return
    if (!nightMode) {
      if (rendered.hasOverlay) {
        removeNightOverlayCanvases(holder)
        rendered.hasOverlay = false
      }
      return
    }
    if (!rendered.plan || rendered.hasOverlay) return
    const plan = rendered.plan
    let cancelled = false
    let task: RenderTask | null = null
    const turn = renderTurn(PAGE_TURN)
    void (async () => {
      try {
        await turn.ready
      } catch {
        return
      }
      const stale = (): boolean =>
        cancelled || renderedRef.current !== rendered || !rendered.baseCanvas.isConnected
      let overlay: HTMLCanvasElement | null = null
      let handle: ReturnType<typeof startNightImageOverlayRender> = null
      try {
        if (!stale()) {
          overlay = createNightOverlayCanvas(rendered.viewport)
          handle = startNightImageOverlayRender({
            page: rendered.page,
            baseCanvas: rendered.baseCanvas,
            imageCanvas: overlay,
            viewport: rendered.viewport,
            dpr: rendered.dpr,
            annotationMode: AnnotationMode.ENABLE_FORMS,
            plan,
            wrapContext: smoothPageImageUpscaling,
          })
        }
      } finally {
        if (!handle) {
          if (overlay) releaseCanvasPixels(overlay)
          turn.done()
        }
      }
      if (!handle || !overlay) return
      task = handle.task
      const drawn = await handle.promise.then(
        () => true,
        () => false,
      )
      task = null
      void releaseDrawnPage(rendered.page, rendered.operators).finally(() => turn.done())
      if (!drawn || stale()) {
        releaseCanvasPixels(overlay)
        return
      }
      removeNightOverlayCanvases(holder)
      rendered.baseCanvas.after(overlay)
      rendered.hasOverlay = true
    })()
    return () => {
      cancelled = true
      task?.cancel()
      turn.leave()
    }
  }, [nightMode, visible])

  // Capture the container: React may clear holderRef before passive unmount cleanup runs.
  useEffect(() => {
    const holder = holderRef.current
    return () => {
      renderedRef.current = null
      if (!holder) return
      for (const el of holder.querySelectorAll<HTMLCanvasElement>('canvas')) {
        releaseCanvasPixels(el)
      }
    }
  }, [])

  return <div ref={holderRef} className="pdf-page-content" />
}

/** Overlay for unsaved markups. Purely visual (pointer-events: none) so the text
 *  underneath stays selectable; clicking is handled by the page-level hit test. */
export function MarkupOverlay({
  markups,
  geom,
  scale,
  selectedId,
}: {
  markups: LocalMarkup[]
  geom: PageGeom
  scale: number
  selectedId: string | null
}) {
  return (
    <>
      {markups.flatMap((m) =>
        m.quads.map((q, i) => {
          const [r, g, b] = m.color
          const rect = quadToRect(q)
          const style: CSSProperties = pdfRectToCss(geom, rect, scale)
          // Ordinary content on a page rotated by 90/270 runs top to bottom on screen: the
          // stroke is then a vertical line on the baseline side (left at 90, right at 270)
          // instead of the box's bottom edge, which is only the end of the line
          const pageRot = ((geom.rot % 360) + 360) % 360
          const sideways = pageRot % 180 !== 0 && markupLineRotation(pageRot, rect) === 0
          const baselineLeft = pageRot === 90
          if (m.type === 'highlight') {
            style.background = `rgba(${r * 255}, ${g * 255}, ${b * 255}, 0.4)`
          } else if (m.type === 'squiggly') {
            // Wavy line pinned to the quad's baseline edge; the stretched viewBox keeps
            // the wave periodic at any quad width while non-scaling-stroke keeps the
            // stroke 2px at any zoom (matches the saved annotation's appearance)
            const bar = `rgb(${r * 255}, ${g * 255}, ${b * 255})`
            const points = Array.from({ length: 21 }, (_, k) => {
              const y = k % 2 === 0 ? 3 : k % 4 === 1 ? 0.7 : 5.3
              return sideways ? `${baselineLeft ? y : 6 - y},${k * 5}` : `${k * 5},${y}`
            }).join(' ')
            return (
              <div
                key={`${m.id}-${i}`}
                className={`pdf-markup pdf-markup-squiggly${m.id === selectedId ? ' pdf-markup-selected' : ''}`}
                style={style}
              >
                <svg
                  width={sideways ? '6' : '100%'}
                  height={sideways ? '100%' : '6'}
                  viewBox={sideways ? '0 0 6 100' : '0 0 100 6'}
                  preserveAspectRatio="none"
                  style={{
                    position: 'absolute',
                    overflow: 'visible',
                    ...(sideways
                      ? { top: 0, ...(baselineLeft ? { left: 0 } : { right: 0 }) }
                      : { bottom: 0, left: 0 }),
                  }}
                  aria-hidden
                >
                  <polyline
                    points={points}
                    fill="none"
                    stroke={bar}
                    strokeWidth={2}
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>
              </div>
            )
          } else {
            const bar = `rgb(${r * 255}, ${g * 255}, ${b * 255})`
            if (m.type === 'underline') {
              if (sideways) style[baselineLeft ? 'borderLeft' : 'borderRight'] = `2px solid ${bar}`
              else style.borderBottom = `2px solid ${bar}`
            } else {
              style.backgroundImage = `linear-gradient(${bar}, ${bar})`
              if (sideways) {
                style.backgroundSize = '2px 100%'
                style.backgroundPosition = baselineLeft ? '46% 0' : '54% 0'
              }
            }
          }
          return (
            <div
              key={`${m.id}-${i}`}
              className={`pdf-markup pdf-markup-${m.type}${m.id === selectedId ? ' pdf-markup-selected' : ''}`}
              style={style}
            />
          )
        }),
      )}
    </>
  )
}
