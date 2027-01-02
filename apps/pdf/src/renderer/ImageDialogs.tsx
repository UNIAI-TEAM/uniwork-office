/**
 * Image pixel-edit dialogs (ported from docs' PictureDialogs): remove background
 * (tolerance cutout) + crop. Both return baked PNG pixels — PDF images are bitmaps,
 * so every edit lands as a replaceImage op on the pending-edit pipeline.
 *
 * Remove background: tolerance slider with live preview; the preview computes on a
 * ≤520px downsampled copy, applying recomputes at the source resolution.
 * Crop: drag 8 handles (or drag inside the box to move); applying returns the cropped
 * pixels plus the kept-region fractions so App can shrink the page footprint to match.
 */
import { useEffect, useId, useRef, useState } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { dialogTitle, fieldLabel, rangeAt, useCropPreview, useCutoutPreview } from '@genoffice/ui'
import type { CropFractions } from './image-bake'
import type { StringKey, TFunc } from './i18n/locale'
import { isTopDialog, useModalDialog } from './modal-dialog'
import { isConfirmKey } from './shortcuts'

/** Longest side of the preview canvas (px) */
const PREVIEW_MAX = 520
/** Window width and height around the crop preview: dialog margins and padding, title, hint, buttons */
const CROP_CHROME = { w: 108, h: 282 }

const fitPreview = (
  naturalWidth: number,
  naturalHeight: number,
  maxWidth: number,
  maxHeight: number,
): { w: number; h: number } => {
  const scale = Math.min(1, maxWidth / naturalWidth, maxHeight / naturalHeight)
  return {
    w: Math.max(1, Math.round(naturalWidth * scale)),
    h: Math.max(1, Math.round(naturalHeight * scale)),
  }
}

interface PictureSize {
  width: number
  height: number
}

/** The size a PNG states in its header: the preview has its room before the picture is decoded */
export function pngSize(b64: string): PictureSize | null {
  try {
    const head = Uint8Array.from(atob(b64.slice(0, 32)), (ch) => ch.charCodeAt(0))
    const view = new DataView(head.buffer)
    if (view.getUint32(0) !== 0x89504e47 || view.getUint32(12) !== 0x49484452) return null
    const width = view.getUint32(16)
    const height = view.getUint32(20)
    return width && height ? { width, height } : null
  } catch {
    return null
  }
}

const cropView = ({ width, height }: PictureSize): { w: number; h: number } =>
  fitPreview(
    width,
    height,
    Math.max(80, Math.min(PREVIEW_MAX, window.innerWidth - CROP_CHROME.w)),
    Math.max(80, Math.min(PREVIEW_MAX, window.innerHeight - CROP_CHROME.h)),
  )

/** A sentence about the result under the preview; one that blocks is shown as what went wrong is */
interface StageNote {
  key: StringKey
  blocks: boolean
}

/** The preview, and under it the room for what went wrong: the dialog has one height in every state */
function PictureStage({
  t,
  title,
  loaded,
  error,
  note,
  children,
}: {
  t: TFunc
  title: string
  loaded: boolean
  error: StringKey | null
  note?: StageNote | null
  children: ReactNode
}) {
  const errorId = useId()
  // what went wrong comes first: there is no result to say anything about
  const said = error ? { key: error, blocks: true } : (note ?? null)
  return (
    <>
      <div
        className={`pdf-picture-stage${said?.blocks ? ' failed' : ''}`}
        role="group"
        aria-label={title}
        aria-describedby={said ? errorId : undefined}
      >
        {children}
        {!loaded && !error && <span className="pdf-picture-loading">{t('imageLoading')}</span>}
      </div>
      <div className="pdf-picture-error-slot">
        {said && (
          <p
            id={errorId}
            className={said.blocks ? 'pdf-picture-error' : 'pdf-picture-note'}
            role={said.blocks ? 'alert' : 'status'}
          >
            {t(said.key)}
          </p>
        )}
      </div>
    </>
  )
}

const toDataUrl = (b64: string): string => `data:image/png;base64,${b64}`
const toBase64 = (dataUrl: string): string => dataUrl.split(',')[1] ?? ''

export { cropImagePng } from '@genoffice/ui'

/* ================= Remove background ================= */

export function CutoutDialog({
  t,
  image,
  onApply,
  onCancel,
}: {
  t: TFunc
  /** Source pixels (base64 PNG, no data: prefix) */
  image: string
  /** Apply: background-removed PNG (base64) */
  onApply: (png: string) => void
  onCancel: () => void
}): ReactElement {
  const {
    tolerance,
    loaded,
    error: failed,
    removedPct,
    applying,
    guard,
    canvasRef,
    onTolerance,
    apply,
  } = useCutoutPreview(toDataUrl(image), (url) => onApply(toBase64(url)))
  const error: StringKey | null =
    failed && (failed === 'loadFailed' ? 'imageLoadFail' : 'imageProcessFail')
  // Cancel is off while applying, and so is Escape
  const dialogRef = useModalDialog(onCancel, { escape: !applying })
  const sliderRef = useRef<HTMLInputElement>(null)

  const [room] = useState(() => {
    const size = pngSize(image)
    return size && fitPreview(size.width, size.height, PREVIEW_MAX, PREVIEW_MAX)
  })

  // the slider is the first field, but it cannot take the focus until the picture is there
  useEffect(() => {
    if (loaded && document.activeElement?.closest('.modal-actions')) sliderRef.current?.focus()
  }, [loaded])

  return (
    <div className="modal-backdrop">
      <div
        ref={dialogRef}
        className="modal dlg pdf-cutout-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={dialogTitle(t('imageCutout'))}
      >
        <h2>{dialogTitle(t('imageCutout'))}</h2>
        <div className="dlg-body">
          <PictureStage
            t={t}
            title={dialogTitle(t('imageCutout'))}
            loaded={loaded}
            error={error}
            note={guard && { key: 'imageCutoutAlmostAll', blocks: guard === 'block' }}
          >
            <canvas
              ref={canvasRef}
              width={room?.w}
              height={room?.h}
              hidden={!loaded && !room}
              style={{ visibility: loaded ? undefined : 'hidden' }}
            />
          </PictureStage>
          <label className="pdf-cutout-tolerance">
            <span className="dlg-label">{fieldLabel(t('imageCutoutTolerance'))}</span>
            <input
              ref={sliderRef}
              type="range"
              min={0}
              max={100}
              step={1}
              value={tolerance}
              style={rangeAt(tolerance, 0, 100)}
              disabled={!loaded || applying}
              onChange={(e) => onTolerance(Number(e.target.value))}
            />
            <span className="pdf-cutout-value">{tolerance}</span>
          </label>
          <p className="pdf-dlg-note">
            {t('imageCutoutHint')}
            {/* no result, no percentage; its room stays */}
            <span style={{ visibility: loaded && !error ? undefined : 'hidden' }}>
              {t('imageCutoutRemoved', { pct: removedPct })}
            </span>
          </p>
        </div>
        <div className="modal-actions">
          <button type="button" onClick={onCancel} disabled={applying}>
            {t('cancel')}
          </button>
          <button
            type="button"
            className="btn-primary"
            onClick={apply}
            disabled={!loaded || !!error || applying || guard === 'block'}
          >
            {applying ? t('imageProcessing') : t('imageApply')}
          </button>
        </div>
      </div>
    </div>
  )
}

/* ================= Crop ================= */

type CropHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'move'

export function CropDialog({
  t,
  image,
  title,
  extraFooter,
  onApply,
  onCancel,
}: {
  t: TFunc
  /** Source pixels (base64 PNG, no data: prefix) */
  image: string
  /** Dialog heading (defaults to the image-crop title) */
  title?: string
  /** Extra controls between the hint and the action buttons */
  extraFooter?: ReactNode
  /** Apply: cropped PNG (base64) + kept-region fractions (0..1, l<r, t<b) */
  onApply: (png: string, crop: CropFractions) => void
  onCancel: () => void
}): ReactElement {
  const {
    loaded,
    error: failed,
    crop,
    view: decoded,
    startDrag,
    apply,
  } = useCropPreview(
    toDataUrl(image),
    'image/png',
    (url, region) => onApply(toBase64(url), region),
    undefined,
    CROP_CHROME,
  )
  const error: StringKey | null =
    failed && (failed === 'loadFailed' ? 'imageLoadFail' : 'imageProcessFail')
  // the preview has its room before the picture is decoded
  const size = pngSize(image)
  const view = decoded ?? (size && cropView(size))
  const applyRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useModalDialog(onCancel)

  // Apply cannot take the focus until the picture is there; a control reached by then keeps it
  const openFocus = useRef<Element | null>(null)
  useEffect(() => {
    openFocus.current = document.activeElement
  }, [])
  useEffect(() => {
    if (loaded && document.activeElement === openFocus.current) applyRef.current?.focus()
  }, [loaded])

  // Enter applies from anywhere but a button, which it presses. The dialog has already answered
  // an Enter in the checkbox: that one arrives here prevented.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isConfirmKey(e) || e.defaultPrevented || !loaded || error) return
      if (!isTopDialog(dialogRef.current) || (e.target as Element).closest?.('button')) return
      e.preventDefault()
      apply()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [apply, loaded, error, dialogRef])

  const HANDLES: CropHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']
  const heading = dialogTitle(title ?? t('imageCrop'))
  const px = (v: number, total: number) => Math.round(v * total)

  return (
    <div className="modal-backdrop">
      <div
        ref={dialogRef}
        className="modal dlg pdf-crop-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={heading}
      >
        <h2>{heading}</h2>
        <div className="dlg-body">
          <PictureStage t={t} title={heading} loaded={loaded} error={error}>
            {!loaded && view && <div style={{ width: view.w, height: view.h }} />}
            {loaded && view && (
              <div className="pdf-crop-view" style={{ width: view.w, height: view.h }}>
                <img
                  src={toDataUrl(image)}
                  width={view.w}
                  height={view.h}
                  draggable={false}
                  alt=""
                />
                {/* the four masks outside the crop box */}
                <div
                  className="pdf-crop-shade"
                  style={{ left: 0, top: 0, width: '100%', height: px(crop.t, view.h) }}
                />
                <div
                  className="pdf-crop-shade"
                  style={{
                    left: 0,
                    bottom: 0,
                    width: '100%',
                    height: view.h - px(crop.b, view.h),
                  }}
                />
                <div
                  className="pdf-crop-shade"
                  style={{
                    left: 0,
                    top: px(crop.t, view.h),
                    width: px(crop.l, view.w),
                    height: px(crop.b, view.h) - px(crop.t, view.h),
                  }}
                />
                <div
                  className="pdf-crop-shade"
                  style={{
                    right: 0,
                    top: px(crop.t, view.h),
                    width: view.w - px(crop.r, view.w),
                    height: px(crop.b, view.h) - px(crop.t, view.h),
                  }}
                />
                <div
                  className="pdf-crop-box"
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
                      className="pdf-crop-handle"
                      data-handle={pos}
                      onMouseDown={startDrag(pos)}
                    />
                  ))}
                </div>
              </div>
            )}
          </PictureStage>
          <p className="pdf-dlg-note">{t('imageCropHint')}</p>
          {extraFooter && <div className="dlg-check-list">{extraFooter}</div>}
        </div>
        <div className="modal-actions">
          <button type="button" onClick={onCancel}>
            {t('cancel')}
          </button>
          <button
            ref={applyRef}
            type="button"
            className="btn-primary"
            onClick={apply}
            disabled={!loaded || !!error}
          >
            {t('imageApply')}
          </button>
        </div>
      </div>
    </div>
  )
}
