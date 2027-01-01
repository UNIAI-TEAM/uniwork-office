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
import { useEffect, useRef } from 'react'
import type { CSSProperties, ReactElement, ReactNode } from 'react'
import { useCropPreview, useCutoutPreview } from '@genoffice/ui'
import type { CropFractions } from './image-bake'
import type { TFunc } from './i18n/locale'
import { isCancelKey, isConfirmKey } from './shortcuts'

/** Longest side of the preview canvas (px) */
const PREVIEW_MAX = 520
const CROP_HANDLE_GUTTER = 6

/** Checkerboard backdrop: visualizes transparent areas (theme-neutral, like docs/slides) */
const CHECKERBOARD: CSSProperties = {
  background: 'repeating-conic-gradient(#d5d5d5 0% 25%, #ffffff 0% 50%) 0 0 / 16px 16px',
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
  const { tolerance, loaded, error, removedPct, applying, guard, canvasRef, onTolerance, apply } =
    useCutoutPreview(toDataUrl(image), (url) => onApply(toBase64(url)))
  const dialogRef = useRef<HTMLDivElement>(null)
  const previouslyFocused = useRef<HTMLElement | null>(null)

  // Focus the first field on mount; return focus to the opener on unmount
  useEffect(() => {
    previouslyFocused.current = document.activeElement as HTMLElement | null
    const root = dialogRef.current
    if (root && !root.contains(document.activeElement)) {
      root.querySelector<HTMLElement>('input, textarea, select, button')?.focus()
    }
    return () => {
      previouslyFocused.current?.focus?.()
    }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isCancelKey(e)) {
        e.preventDefault()
        onCancel()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  return (
    <div className="pdf-modal-mask" onClick={onCancel}>
      <div
        ref={dialogRef}
        className="pdf-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t('imageCutout')}
        style={{ maxWidth: PREVIEW_MAX + 48 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="pdf-modal-title">{t('imageCutout')}</div>
        <div
          style={{
            ...CHECKERBOARD,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: 160,
            maxHeight: PREVIEW_MAX,
            borderRadius: 4,
            overflow: 'hidden',
          }}
        >
          {error ? (
            <span
              role="alert"
              style={{
                color: 'var(--pdf-error)',
                background: 'var(--surface)',
                padding: '4px 10px',
                borderRadius: 4,
              }}
            >
              {t(error === 'loadFailed' ? 'imageLoadFail' : 'imageProcessFail')}
            </span>
          ) : (
            <canvas
              ref={canvasRef}
              style={{
                maxWidth: '100%',
                maxHeight: PREVIEW_MAX,
                display: loaded ? 'block' : 'none',
              }}
            />
          )}
          {!loaded && !error && (
            <span style={{ color: 'var(--text-dim)' }}>{t('imageLoading')}</span>
          )}
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12 }}>
          <span style={{ whiteSpace: 'nowrap' }}>{t('imageCutoutTolerance')}</span>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={tolerance}
            disabled={!loaded || applying}
            onChange={(e) => onTolerance(Number(e.target.value))}
            style={{ flex: 1 }}
          />
          <span style={{ width: 32, textAlign: 'right' }}>{tolerance}</span>
        </label>
        <div style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 4 }}>
          {t('imageCutoutHint', { pct: removedPct })}
        </div>
        {guard && (
          <div
            id="cutout-guard"
            className="cutout-guard"
            role={guard === 'block' ? 'alert' : 'status'}
            style={{
              fontSize: 12,
              marginTop: 4,
              color: guard === 'block' ? 'var(--pdf-error)' : 'var(--text-dim)',
            }}
          >
            {t('imageCutoutAlmostAll')}
          </div>
        )}
        <div className="pdf-modal-actions">
          <button className="pdf-modal-btn" onClick={onCancel} disabled={applying}>
            {t('cancel')}
          </button>
          <button
            className="pdf-modal-btn primary"
            onClick={apply}
            disabled={!loaded || !!error || applying || guard === 'block'}
            aria-describedby={guard ? 'cutout-guard' : undefined}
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
  onApply,
  onCancel,
  title,
  extraFooter,
}: {
  t: TFunc
  /** Source pixels (base64 PNG, no data: prefix) */
  image: string
  /** Apply: cropped PNG (base64) + kept-region fractions (for the footprint shrink) */
  onApply: (png: string, crop: CropFractions) => void
  onCancel: () => void
  /** Dialog title; defaults to the image-crop label */
  title?: string
  /** Extra controls rendered between the hint and the action buttons (e.g. a scope checkbox) */
  extraFooter?: ReactNode
}): ReactElement {
  const { loaded, error, crop, view, startDrag, apply } = useCropPreview(
    toDataUrl(image),
    'image/png',
    (url, region) => onApply(toBase64(url), region),
  )
  const dialogRef = useRef<HTMLDivElement>(null)
  const previouslyFocused = useRef<HTMLElement | null>(null)

  // Focus the first field on mount; return focus to the opener on unmount
  useEffect(() => {
    previouslyFocused.current = document.activeElement as HTMLElement | null
    const root = dialogRef.current
    if (root && !root.contains(document.activeElement)) {
      root.querySelector<HTMLElement>('input, textarea, select, button')?.focus()
    }
    return () => {
      previouslyFocused.current?.focus?.()
    }
  }, [])

  // Esc cancels / Enter applies
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isCancelKey(e)) {
        e.preventDefault()
        onCancel()
      } else if (
        isConfirmKey(e) &&
        loaded &&
        !error &&
        !(e.target as Element | null)?.closest?.('button')
      ) {
        e.preventDefault()
        apply()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel, apply, loaded, error])

  const handleStyle = (pos: CropHandle): CSSProperties => {
    const base: CSSProperties = {
      position: 'absolute',
      width: 10,
      height: 10,
      background: 'var(--surface)',
      border: '1.5px solid var(--accent)',
      borderRadius: 2,
      boxSizing: 'border-box',
      zIndex: 2,
    }
    const cursors: Record<string, string> = {
      nw: 'nwse-resize',
      se: 'nwse-resize',
      ne: 'nesw-resize',
      sw: 'nesw-resize',
      n: 'ns-resize',
      s: 'ns-resize',
      e: 'ew-resize',
      w: 'ew-resize',
    }
    base.cursor = cursors[pos]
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

  const HANDLES: CropHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

  return (
    <div className="pdf-modal-mask" onClick={onCancel}>
      <div
        ref={dialogRef}
        className="pdf-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t('imageCrop')}
        style={{
          width: PREVIEW_MAX + 48 + CROP_HANDLE_GUTTER * 2,
          maxWidth: 'calc(100vw - 32px)',
          maxHeight: 'calc(100vh - 32px)',
          boxSizing: 'border-box',
          overflowY: 'auto',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="pdf-modal-title">{title ?? t('imageCrop')}</div>
        <div
          style={{
            ...CHECKERBOARD,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: 160,
            borderRadius: 4,
            padding: CROP_HANDLE_GUTTER,
            boxSizing: 'border-box',
            overflow: 'hidden',
          }}
        >
          {error ? (
            <span
              role="alert"
              style={{
                color: 'var(--pdf-error)',
                background: 'var(--surface)',
                padding: '4px 10px',
                borderRadius: 4,
              }}
            >
              {t(error === 'loadFailed' ? 'imageLoadFail' : 'imageProcessFail')}
            </span>
          ) : loaded && view ? (
            <div
              style={{ position: 'relative', width: view.w, height: view.h, userSelect: 'none' }}
            >
              <img
                src={toDataUrl(image)}
                width={view.w}
                height={view.h}
                draggable={false}
                style={{ display: 'block' }}
                alt=""
              />
              {/* the four masks outside the crop box */}
              {(() => {
                const px = (v: number, total: number) => Math.round(v * total)
                const dim: CSSProperties = {
                  position: 'absolute',
                  background: 'rgba(0,0,0,0.45)',
                }
                return (
                  <>
                    <div
                      style={{ ...dim, left: 0, top: 0, width: '100%', height: px(crop.t, view.h) }}
                    />
                    <div
                      style={{
                        ...dim,
                        left: 0,
                        bottom: 0,
                        width: '100%',
                        height: view.h - px(crop.b, view.h),
                      }}
                    />
                    <div
                      style={{
                        ...dim,
                        left: 0,
                        top: px(crop.t, view.h),
                        width: px(crop.l, view.w),
                        height: px(crop.b, view.h) - px(crop.t, view.h),
                      }}
                    />
                    <div
                      style={{
                        ...dim,
                        right: 0,
                        top: px(crop.t, view.h),
                        width: view.w - px(crop.r, view.w),
                        height: px(crop.b, view.h) - px(crop.t, view.h),
                      }}
                    />
                  </>
                )
              })()}
              {/* crop box + handles */}
              <div
                style={{
                  position: 'absolute',
                  left: `${crop.l * 100}%`,
                  top: `${crop.t * 100}%`,
                  width: `${(crop.r - crop.l) * 100}%`,
                  height: `${(crop.b - crop.t) * 100}%`,
                  border: '1.5px solid var(--accent)',
                  boxSizing: 'border-box',
                  cursor: 'move',
                }}
                onMouseDown={startDrag('move')}
              >
                {HANDLES.map((pos) => (
                  <div key={pos} style={handleStyle(pos)} onMouseDown={startDrag(pos)} />
                ))}
              </div>
            </div>
          ) : (
            <span style={{ color: 'var(--text-dim)' }}>{t('imageLoading')}</span>
          )}
        </div>
        <div style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 8 }}>
          {t('imageCropHint')}
        </div>
        {extraFooter}
        <div className="pdf-modal-actions">
          <button className="pdf-modal-btn" onClick={onCancel}>
            {t('cancel')}
          </button>
          <button className="pdf-modal-btn primary" onClick={apply} disabled={!loaded || !!error}>
            {t('imageApply')}
          </button>
        </div>
      </div>
    </div>
  )
}
