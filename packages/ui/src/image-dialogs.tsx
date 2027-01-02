/**
 * Picture pixel-edit dialogs shared by the office apps: remove background (tolerance cutout)
 * and crop. Ported from apps/pdf ImageDialogs (itself a port of docs' PictureDialogs); apps
 * pass their own strings through `labels` and import `image-dialogs.css` for the chrome.
 *
 * Both take the source as a data URL and hand back a base64 PNG (no data: prefix).
 */
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  ReactElement,
  ReactNode,
} from 'react'
import { removeBackground, sampleBackgroundColors, type PixelImage, type RGB } from './cutout'
import {
  SUBJECT_TOLERANCE,
  cutoutGuardOf,
  type CutoutGuard,
  type CutoutJudge,
} from './cutout-guard'
import { useModalKeys } from './modal-keys'
import { CROP_EDGE_LABELS } from './strings-crop-edges'
import type { Lang } from '@genoffice/i18n'

export interface ImageDialogLabels {
  cancel: string
  apply: string
  applying: string
  loading: string
  loadFailed: string
  processFailed: string
  cutoutTitle: string
  tolerance: string
  cutoutHint: (removedPct: number) => string
  /** shown when the result takes nearly the whole picture: says so and how to help it */
  cutoutAlmostAll: string
  cropTitle: string
  cropHint: string
}

/** Kept region of a crop, as 0..1 fractions of the image (l<r, t<b) */
export interface CropFractions {
  l: number
  t: number
  r: number
  b: number
}

/** Remove-background tolerance (0..100) the slider starts from */
export const DEFAULT_CUTOUT_TOLERANCE = 30

/** Longest side of the preview canvas (px) */
const PREVIEW_MAX = 520
const CROP_HANDLE_GUTTER = 6

export const fitCropPreview = (
  naturalWidth: number,
  naturalHeight: number,
  maxWidth = PREVIEW_MAX,
  maxHeight = PREVIEW_MAX,
): { w: number; h: number } => {
  const scale = Math.min(1, maxWidth / naturalWidth, maxHeight / naturalHeight)
  return {
    w: Math.max(1, Math.round(naturalWidth * scale)),
    h: Math.max(1, Math.round(naturalHeight * scale)),
  }
}

/** Checkerboard backdrop visualising transparent areas (document-neutral, not themed) */
const CHECKERBOARD: CSSProperties = {
  background: 'repeating-conic-gradient(#d5d5d5 0% 25%, #ffffff 0% 50%) 0 0 / 16px 16px',
}

const toBase64 = (dataUrl: string): string => dataUrl.split(',')[1] ?? ''

/** Keep PNG transparency, or preserve a JPEG source when the host requests it. */
export function cropImageDataUrl(
  img: HTMLImageElement,
  crop: CropFractions,
  mime: 'image/png' | 'image/jpeg',
): string {
  const w = img.naturalWidth
  const h = img.naturalHeight
  const sx = Math.round(crop.l * w)
  const sy = Math.round(crop.t * h)
  const sw = Math.max(1, Math.round((crop.r - crop.l) * w))
  const sh = Math.max(1, Math.round((crop.b - crop.t) * h))
  const c = document.createElement('canvas')
  c.width = sw
  c.height = sh
  c.getContext('2d')!.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh)
  return mime === 'image/jpeg' ? c.toDataURL(mime, 0.92) : c.toDataURL(mime)
}

export function cropImagePng(img: HTMLImageElement, crop: CropFractions): string {
  return toBase64(cropImageDataUrl(img, crop, 'image/png'))
}

type ErrorKey = 'loadFailed' | 'processFailed'

function loadPicture(src: string, ready: (img: HTMLImageElement) => void, failed: () => void) {
  const img = new Image()
  img.onload = () => (img.naturalWidth && img.naturalHeight ? ready(img) : failed())
  img.onerror = failed
  img.src = src
  return () => {
    img.onload = img.onerror = null
  }
}

function Stage({
  labels,
  error,
  loaded,
  style,
  children,
}: {
  labels: ImageDialogLabels
  error: ErrorKey | null
  loaded: boolean
  style?: CSSProperties
  children: ReactNode
}) {
  return (
    <div className="gs-imgdlg-stage" style={{ ...CHECKERBOARD, ...style }}>
      {error ? <span className="gs-imgdlg-error">{labels[error]}</span> : children}
      {!loaded && !error && <span className="gs-imgdlg-dim">{labels.loading}</span>}
    </div>
  )
}

/* ================= Remove background ================= */

// Both app-specific dialog shells use the same preview pixels and encode the full-resolution selection.
export function useCutoutPreview(
  image: string,
  onApply: (pngDataUrl: string) => void,
  /** the part of the picture its file shows: the rest is left out of the result */
  part?: CropFractions,
) {
  const partL = part?.l ?? 0
  const partT = part?.t ?? 0
  const partR = part?.r ?? 1
  const partB = part?.b ?? 1
  const [tolerance, setTolerance] = useState(DEFAULT_CUTOUT_TOLERANCE)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState<ErrorKey | null>(null)
  const [removedPct, setRemovedPct] = useState(0)
  const [applying, setApplying] = useState(false)
  /** the result takes nearly the whole picture: 'block' refuses Apply, 'warn' only says so */
  const [guard, setGuard] = useState<CutoutGuard | null>(null)

  const canvasRef = useRef<HTMLCanvasElement>(null)
  const pixels = useRef<{
    full: PixelImage
    preview: PixelImage
    colors: RGB[]
    judge: CutoutJudge
  } | null>(null)
  const applyTimer = useRef<number | undefined>(undefined)
  const rafRef = useRef<number | null>(null)

  const renderPreview = useCallback((tol: number) => {
    const source = pixels.current
    const canvas = canvasRef.current
    if (!source || !canvas) return
    const pv = source.preview
    const result = removeBackground(pv, tol, source.colors)
    canvas.getContext('2d')!.putImageData(new ImageData(result.data, pv.width, pv.height), 0, 0)
    setRemovedPct(Math.round((result.removedCount / (pv.width * pv.height)) * 100))
    setGuard(source.judge(result.data))
  }, [])

  useLayoutEffect(() => {
    setLoaded(false)
    setError(null)
    setApplying(false)
    setTolerance(DEFAULT_CUTOUT_TOLERANCE)
    setRemovedPct(0)
    setGuard(null)
    const cancelLoad = loadPicture(
      image,
      (img) => {
        const x = Math.round(partL * img.naturalWidth)
        const y = Math.round(partT * img.naturalHeight)
        const w = Math.round(partR * img.naturalWidth) - x
        const h = Math.round(partB * img.naturalHeight) - y
        const grab = (dw: number, dh: number): PixelImage => {
          const c = document.createElement('canvas')
          c.width = dw
          c.height = dh
          const ctx = c.getContext('2d')!
          if (w === img.naturalWidth && h === img.naturalHeight) ctx.drawImage(img, 0, 0, dw, dh)
          else ctx.drawImage(img, x, y, w, h, 0, 0, dw, dh)
          const d = ctx.getImageData(0, 0, dw, dh)
          return { data: d.data, width: dw, height: dh }
        }
        try {
          const full = grab(w, h)
          const scale = Math.min(1, PREVIEW_MAX / Math.max(w, h))
          const preview =
            scale < 1
              ? grab(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)))
              : full
          const colors = sampleBackgroundColors(full)
          const judge = cutoutGuardOf(
            preview.data,
            removeBackground(preview, SUBJECT_TOLERANCE, colors).data,
            // a scaled-down preview: what it cannot be sure of is asked of the picture itself
            preview === full
              ? undefined
              : {
                  data: full.data,
                  subject: () => removeBackground(full, SUBJECT_TOLERANCE, colors).data,
                },
          )
          pixels.current = { full, preview, colors, judge }
          const canvas = canvasRef.current
          if (canvas) {
            canvas.width = preview.width
            canvas.height = preview.height
          }
          setLoaded(true)
          renderPreview(DEFAULT_CUTOUT_TOLERANCE)
        } catch {
          pixels.current = null
          setLoaded(false)
          setError('processFailed')
        }
      },
      () => setError('loadFailed'),
    )
    return () => {
      cancelLoad()
      pixels.current = null
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
      rafRef.current = null
      window.clearTimeout(applyTimer.current)
      applyTimer.current = undefined
    }
  }, [image, partL, partT, partR, partB, renderPreview])

  const onTolerance = (v: number) => {
    setTolerance(v)
    if (rafRef.current != null) cancelAnimationFrame(rafRef.current)
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null
      renderPreview(v)
    })
  }
  const apply = () => {
    const source = pixels.current
    if (!source || applying || guard === 'block' || applyTimer.current !== undefined) return
    const { full, colors, judge } = source
    setApplying(true)
    // let the "processing…" state paint before the heavy recompute
    applyTimer.current = window.setTimeout(() => {
      try {
        const result = removeBackground(full, tolerance, colors)
        // what is applied is judged itself: the preview may be a frame behind the slider
        if (judge.refuses(result.data)) {
          applyTimer.current = undefined
          setApplying(false)
          // a frame still waiting would draw over this verdict: draw it now
          if (rafRef.current !== null) {
            cancelAnimationFrame(rafRef.current)
            rafRef.current = null
            renderPreview(tolerance)
          }
          setGuard('block')
          return
        }
        const c = document.createElement('canvas')
        c.width = full.width
        c.height = full.height
        c.getContext('2d')!.putImageData(new ImageData(result.data, full.width, full.height), 0, 0)
        onApply(c.toDataURL('image/png'))
      } catch {
        applyTimer.current = undefined
        setApplying(false)
        setError('processFailed')
      }
    }, 30)
  }

  return { tolerance, loaded, error, removedPct, applying, guard, canvasRef, onTolerance, apply }
}

export function CutoutDialog({
  labels,
  image,
  onApply,
  onCancel,
}: {
  labels: ImageDialogLabels
  /** source picture as a data URL */
  image: string
  /** background-removed PNG (base64, no data: prefix) */
  onApply: (png: string) => void
  onCancel: () => void
}): ReactElement {
  const { tolerance, loaded, error, removedPct, applying, guard, canvasRef, onTolerance, apply } =
    useCutoutPreview(image, (url) => onApply(toBase64(url)))
  const guardId = useId()
  const modalKeys = useModalKeys(onCancel, { restoreFocus: true })

  return (
    <div
      className="gs-imgdlg-mask"
      ref={modalKeys.ref}
      onKeyDown={modalKeys.onKeyDown}
      onClick={onCancel}
    >
      <div
        className="gs-imgdlg"
        role="dialog"
        aria-modal="true"
        aria-label={labels.cutoutTitle}
        style={{ maxWidth: PREVIEW_MAX + 48 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="gs-imgdlg-title">{labels.cutoutTitle}</div>
        <Stage labels={labels} error={error} loaded={loaded} style={{ maxHeight: PREVIEW_MAX }}>
          <canvas
            ref={canvasRef}
            style={{ maxWidth: '100%', maxHeight: PREVIEW_MAX, display: loaded ? 'block' : 'none' }}
          />
        </Stage>
        <label className="gs-imgdlg-slider">
          <span>{labels.tolerance}</span>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={tolerance}
            disabled={!loaded || applying}
            onChange={(e) => onTolerance(Number(e.target.value))}
          />
          <span className="gs-imgdlg-slider-value">{tolerance}</span>
        </label>
        <div className="gs-imgdlg-hint">{labels.cutoutHint(removedPct)}</div>
        {guard && (
          <div
            id={guardId}
            className={guard === 'block' ? 'gs-imgdlg-error' : 'gs-imgdlg-hint'}
            role={guard === 'block' ? 'alert' : 'status'}
          >
            {labels.cutoutAlmostAll}
          </div>
        )}
        <div className="gs-imgdlg-actions">
          <button type="button" className="gs-imgdlg-btn" onClick={onCancel} disabled={applying}>
            {labels.cancel}
          </button>
          <button
            type="button"
            className="gs-imgdlg-btn primary"
            onClick={apply}
            disabled={!loaded || !!error || applying || guard === 'block'}
            aria-describedby={guard ? guardId : undefined}
          >
            {applying ? labels.applying : labels.apply}
          </button>
        </div>
      </div>
    </div>
  )
}

/* ================= Crop ================= */

type CropHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'move'

export type CropEdge = Exclude<CropHandle, 'move'>

/** minimum crop-box side (preview px), prevents dragging to 0 */
const MIN_CROP_PX = 16
const HANDLES: CropEdge[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']
export const CROP_EDGES = HANDLES
/** keyboard edge nudge as a fraction of the image; Shift takes the coarse step */
export const CROP_EDGE_STEP = 0.01
export const CROP_EDGE_STEP_COARSE = 0.1

/**
 * Move one crop edge by (dx, dy) fractions of the image. Shares the drag
 * clamp so a keyboard nudge and a pointer drag cannot disagree: each side is
 * limited to the image bounds and to MIN_CROP_PX away from its opposite.
 */
export function nudgeCropEdge(
  crop: CropFractions,
  handle: CropEdge,
  dx: number,
  dy: number,
  minW: number,
  minH: number,
): CropFractions {
  let { l, t, r, b } = crop
  if (handle.includes('w')) l = Math.max(0, Math.min(l + dx, r - minW))
  if (handle.includes('e')) r = Math.min(1, Math.max(r + dx, l + minW))
  if (handle.includes('n')) t = Math.max(0, Math.min(t + dy, b - minH))
  if (handle.includes('s')) b = Math.min(1, Math.max(b + dy, t + minH))
  return { l, t, r, b }
}

/** Fraction a handle reports as its slider value: the vertical side for a
 * top/bottom edge (including corners), the horizontal side otherwise. */
export function cropEdgeValue(crop: CropFractions, handle: CropEdge): number {
  if (handle.includes('n')) return crop.t
  if (handle.includes('s')) return crop.b
  if (handle.includes('w')) return crop.l
  return crop.r
}

/** Arrow key to edge nudge, or null when the key does not move this edge. */
export function cropEdgeArrowDelta(
  key: string,
  handle: CropEdge,
  coarse: boolean,
): { dx: number; dy: number } | null {
  const step = coarse ? CROP_EDGE_STEP_COARSE : CROP_EDGE_STEP
  const dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0
  const dy = key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0
  if (dx === 0 && dy === 0) return null
  const movesX = handle.includes('w') || handle.includes('e')
  const movesY = handle.includes('n') || handle.includes('s')
  if (dx !== 0 && !movesX) return null
  if (dy !== 0 && !movesY) return null
  return { dx: movesX ? dx : 0, dy: movesY ? dy : 0 }
}

const HANDLE_CURSOR: Record<string, string> = {
  nw: 'nwse-resize',
  se: 'nwse-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
}

function handleStyle(pos: CropHandle): CSSProperties {
  const base: CSSProperties = { cursor: HANDLE_CURSOR[pos] }
  if (pos.includes('n')) base.top = -5
  if (pos.includes('s')) base.bottom = -5
  if (pos.includes('w')) base.left = -5
  if (pos.includes('e')) base.right = -5
  if (pos === 'n' || pos === 's') {
    base.left = '50%'
    base.marginLeft = -5
  }
  if (pos === 'e' || pos === 'w') {
    base.top = '50%'
    base.marginTop = -5
  }
  return base
}

/** Keep the decoded pixels, crop bounds and active drag together for one source image. */
export function useCropPreview(
  image: string,
  mime: 'image/png' | 'image/jpeg',
  onApply: (dataUrl: string, crop: CropFractions) => void,
  /** the box the preview opens with; the whole picture when left out */
  initial?: CropFractions,
  /** window width and height the dialog takes around the preview */
  { w: chromeW, h: chromeH }: { w: number; h: number } = { w: 92, h: 220 },
) {
  const initialRef = useRef(initial)
  initialRef.current = initial
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState<ErrorKey | null>(null)
  const [crop, setCrop] = useState<CropFractions>({ l: 0, t: 0, r: 1, b: 1 })
  /** preview display size (CSS px) */
  const [view, setView] = useState<{ w: number; h: number } | null>(null)
  const imgRef = useRef<HTMLImageElement | null>(null)
  const dragRef = useRef<{
    handle: CropHandle
    startX: number
    startY: number
    start: CropFractions
  } | null>(null)

  const updateView = useCallback(() => {
    const img = imgRef.current
    if (!img) return
    const maxWidth = Math.max(80, Math.min(PREVIEW_MAX, window.innerWidth - chromeW))
    const maxHeight = Math.max(80, Math.min(PREVIEW_MAX, window.innerHeight - chromeH))
    setView(fitCropPreview(img.naturalWidth, img.naturalHeight, maxWidth, maxHeight))
  }, [chromeW, chromeH])

  useEffect(() => {
    window.addEventListener('resize', updateView)
    return () => window.removeEventListener('resize', updateView)
  }, [updateView])

  useLayoutEffect(() => {
    imgRef.current = null
    dragRef.current = null
    setLoaded(false)
    setError(null)
    setView(null)
    setCrop(initialRef.current ?? { l: 0, t: 0, r: 1, b: 1 })
    return loadPicture(
      image,
      (img) => {
        imgRef.current = img
        updateView()
        setLoaded(true)
      },
      () => setError('loadFailed'),
    )
  }, [image, updateView])

  const apply = useCallback(() => {
    const img = imgRef.current
    if (!img) return
    try {
      onApply(cropImageDataUrl(img, crop, mime), crop)
    } catch {
      setError('processFailed')
    }
  }, [crop, mime, onApply])

  const startDrag = (handle: CropHandle) => (e: ReactMouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    dragRef.current = { handle, startX: e.clientX, startY: e.clientY, start: crop }
  }

  useEffect(() => {
    if (!view) return
    const minW = MIN_CROP_PX / view.w
    const minH = MIN_CROP_PX / view.h
    const onMove = (e: MouseEvent) => {
      const drag = dragRef.current
      if (!drag) return
      const dx = (e.clientX - drag.startX) / view.w
      const dy = (e.clientY - drag.startY) / view.h
      const s = drag.start
      if (drag.handle !== 'move') {
        setCrop(nudgeCropEdge(s, drag.handle, dx, dy, minW, minH))
        return
      }
      const w = s.r - s.l
      const h = s.b - s.t
      const l = Math.min(Math.max(0, s.l + dx), 1 - w)
      const t = Math.min(Math.max(0, s.t + dy), 1 - h)
      setCrop({ l, t, r: l + w, b: t + h })
    }
    const onUp = () => {
      dragRef.current = null
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [view])

  return { loaded, error, crop, setCrop, view, startDrag, apply }
}

export function CropDialog({
  labels,
  image,
  onApply,
  onCancel,
  extraFooter,
  lang = 'en',
}: {
  labels: ImageDialogLabels
  /** source picture as a data URL */
  image: string
  /** cropped PNG (base64, no data: prefix) plus the kept-region fractions */
  onApply: (png: string, crop: CropFractions) => void
  onCancel: () => void
  /** extra controls between the hint and the action buttons */
  extraFooter?: ReactNode
  /** language of the edge handle names */
  lang?: Lang
}): ReactElement {
  const { loaded, error, crop, setCrop, view, startDrag, apply } = useCropPreview(
    image,
    'image/png',
    (url, region) => onApply(toBase64(url), region),
  )

  // Esc / Tab / initial focus come from useModalKeys on the backdrop.
  const modalKeys = useModalKeys(onCancel, { restoreFocus: true })
  // useModalKeys lands on the first control, which is Cancel, so Enter would
  // cancel while the hint promises "Enter to apply". Apply is disabled until
  // the picture is in; once it is, hand that default focus to Apply unless the
  // user already moved on to a handle.
  const applyRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!loaded || error) return
    const backdrop = modalKeys.ref.current
    const active = document.activeElement
    const first = backdrop?.querySelector('input, textarea, select, button')
    if (!backdrop?.contains(active) || active === backdrop || active === first) {
      applyRef.current?.focus()
    }
  }, [loaded, error, modalKeys.ref])

  const minSide = useCallback(
    () => ({
      w: view ? MIN_CROP_PX / view.w : 0,
      h: view ? MIN_CROP_PX / view.h : 0,
    }),
    [view],
  )

  const onHandleKeyDown = (e: ReactKeyboardEvent, handle: CropEdge) => {
    const delta = cropEdgeArrowDelta(e.key, handle, e.shiftKey)
    if (!delta) return
    const min = minSide()
    const next = nudgeCropEdge(crop, handle, delta.dx, delta.dy, min.w, min.h)
    if (next.l === crop.l && next.t === crop.t && next.r === crop.r && next.b === crop.b) return
    e.preventDefault()
    e.stopPropagation()
    setCrop(next)
  }

  const px = (v: number, total: number) => Math.round(v * total)

  return (
    <div
      className="gs-imgdlg-mask"
      ref={modalKeys.ref}
      onKeyDown={modalKeys.onKeyDown}
      onClick={onCancel}
    >
      <div
        className="gs-imgdlg gs-imgdlg-crop"
        role="dialog"
        aria-modal="true"
        aria-label={labels.cropTitle}
        style={{ width: PREVIEW_MAX + 48 + CROP_HANDLE_GUTTER * 2 }}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || !loaded || error) return
          // a focused edge or button owns Enter: a global Enter must not apply
          // a crop the user did not ask for
          if ((e.target as HTMLElement | null)?.closest?.('button, [role="slider"]')) return
          e.preventDefault()
          apply()
        }}
      >
        <div className="gs-imgdlg-title">{labels.cropTitle}</div>
        <Stage
          labels={labels}
          error={error}
          loaded={loaded}
          style={{ padding: CROP_HANDLE_GUTTER }}
        >
          {loaded && view && (
            <div className="gs-imgdlg-crop-view" style={{ width: view.w, height: view.h }}>
              <img src={image} width={view.w} height={view.h} draggable={false} alt="" />
              {/* the four dimmed regions outside the crop box */}
              <div
                className="gs-imgdlg-shade"
                style={{ left: 0, top: 0, width: '100%', height: px(crop.t, view.h) }}
              />
              <div
                className="gs-imgdlg-shade"
                style={{ left: 0, bottom: 0, width: '100%', height: view.h - px(crop.b, view.h) }}
              />
              <div
                className="gs-imgdlg-shade"
                style={{
                  left: 0,
                  top: px(crop.t, view.h),
                  width: px(crop.l, view.w),
                  height: px(crop.b, view.h) - px(crop.t, view.h),
                }}
              />
              <div
                className="gs-imgdlg-shade"
                style={{
                  right: 0,
                  top: px(crop.t, view.h),
                  width: view.w - px(crop.r, view.w),
                  height: px(crop.b, view.h) - px(crop.t, view.h),
                }}
              />
              <div
                className="gs-imgdlg-crop-box"
                style={{
                  left: `${crop.l * 100}%`,
                  top: `${crop.t * 100}%`,
                  width: `${(crop.r - crop.l) * 100}%`,
                  height: `${(crop.b - crop.t) * 100}%`,
                }}
                onMouseDown={startDrag('move')}
              >
                {HANDLES.map((pos) => (
                  <div
                    key={pos}
                    className="gs-imgdlg-handle"
                    style={handleStyle(pos)}
                    role="slider"
                    tabIndex={0}
                    aria-label={CROP_EDGE_LABELS[lang][pos]}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(cropEdgeValue(crop, pos) * 100)}
                    aria-orientation={
                      pos.includes('n') || pos.includes('s') ? 'vertical' : 'horizontal'
                    }
                    data-crop-edge={pos}
                    onMouseDown={startDrag(pos)}
                    onKeyDown={(e) => onHandleKeyDown(e, pos)}
                  />
                ))}
              </div>
            </div>
          )}
        </Stage>
        <div className="gs-imgdlg-hint">{labels.cropHint}</div>
        {extraFooter}
        <div className="gs-imgdlg-actions">
          <button type="button" className="gs-imgdlg-btn" onClick={onCancel}>
            {labels.cancel}
          </button>
          <button
            type="button"
            className="gs-imgdlg-btn primary"
            ref={applyRef}
            onClick={apply}
            disabled={!loaded || !!error}
          >
            {labels.apply}
          </button>
        </div>
      </div>
    </div>
  )
}
