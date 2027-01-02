/**
 * Picture Format dialogs: remove background (tolerance cutout) + crop.
 *
 * Remove background: same interaction as slides' CutoutDialog — a tolerance slider with live
 * preview; the preview computes on a ≤520px downsampled copy, applying recomputes at the
 * original resolution and returns a transparent PNG dataUrl.
 *
 * Crop: drag 8 handles on the preview (or drag inside the box to move) to pick the kept
 * region; applying bakes the selection into a new dataUrl at the original resolution
 * (png keeps transparency, jpeg stays jpeg). Reuses the .modal-backdrop/.modal styles.
 */
import React, { useEffect, useRef } from 'react'
import type { CropWindow } from '../editor/auto-crop'
import { useCropPreview, fitCropPreview, useCutoutPreview, type CropFractions } from '@genoffice/ui'
import { useI18n } from '../i18n/locale'
import { useModalKeys } from './modal-keys'

/** Longest side of the preview canvas (px) */
const PREVIEW_MAX = 520
const CROP_HANDLE_GUTTER = 6

export { fitCropPreview }

/** Checkerboard backdrop: visualizes transparent areas */
const CHECKERBOARD: React.CSSProperties = {
  background: 'repeating-conic-gradient(#d5d5d5 0% 25%, #ffffff 0% 50%) 0 0 / 16px 16px',
}

/* ================= Remove background ================= */

interface CutoutProps {
  dataUrl: string
  /** the part of the picture its file shows: only that part is read and handed back */
  shown?: CropWindow | null
  /** Apply: the background-removed PNG dataUrl (with alpha channel) */
  onApply: (pngDataUrl: string) => void
  onCancel: () => void
}

/**
 * While the picture loads the dialog itself has the focus, so an early Enter does not press Cancel;
 * then the control it starts on takes it.
 */
function useStartFocus<T extends HTMLElement>(loaded: boolean) {
  const dialog = useRef<HTMLDivElement>(null)
  const start = useRef<T>(null)
  useEffect(() => dialog.current?.focus(), [])
  useEffect(() => {
    if (loaded && document.activeElement === dialog.current) start.current?.focus()
  }, [loaded])
  return { dialog, start }
}

export function CutoutDialog({ dataUrl, shown, onApply, onCancel }: CutoutProps) {
  const { t } = useI18n()
  const { tolerance, loaded, error, removedPct, applying, guard, canvasRef, onTolerance, apply } =
    useCutoutPreview(dataUrl, onApply, initialCropRect(shown))
  const focus = useStartFocus<HTMLInputElement>(loaded)
  const modalKeys = useModalKeys(onCancel)

  return (
    <div
      className="modal-backdrop"
      ref={modalKeys.ref}
      onKeyDown={modalKeys.onKeyDown}
      onClick={onCancel}
    >
      <div
        ref={focus.dialog}
        tabIndex={-1}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cutout-title"
        style={{ maxWidth: PREVIEW_MAX + 48 }}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="cutout-title">{t('ribbonRemoveBg')}</h2>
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
              style={{
                color: 'var(--danger)',
                background: 'var(--surface)',
                padding: '4px 10px',
                borderRadius: 4,
              }}
            >
              {t(error === 'loadFailed' ? 'ribbonImageLoadFail' : 'ribbonImageProcessFail')}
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
            <span style={{ color: 'var(--text-muted)' }}>{t('ribbonLoading')}</span>
          )}
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12 }}>
          <span style={{ whiteSpace: 'nowrap' }}>{t('ribbonCutoutTolerance')}</span>
          <input
            ref={focus.start}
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
        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
          {t('ribbonCutoutHint', { pct: removedPct })}
        </div>
        {guard && (
          <div
            id="cutout-guard"
            className="cutout-guard"
            role={guard === 'block' ? 'alert' : 'status'}
            style={{
              fontSize: 12,
              marginTop: 4,
              color: guard === 'block' ? 'var(--danger)' : 'var(--text-muted)',
            }}
          >
            {t('ribbonCutoutAlmostAll')}
          </div>
        )}
        <div className="modal-actions">
          <button onClick={onCancel} disabled={applying}>
            {t('ribbonCancel')}
          </button>
          <button
            className="primary"
            onClick={apply}
            disabled={!loaded || !!error || applying || guard === 'block'}
            aria-describedby={guard ? 'cutout-guard' : undefined}
          >
            {applying ? t('ribbonProcessing') : t('ribbonApply')}
          </button>
        </div>
      </div>
    </div>
  )
}

/* ================= Crop ================= */

type CropHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'move'

interface CropProps {
  dataUrl: string
  /** the part of the picture its file shows: the crop box starts on it */
  shown?: CropWindow | null
  /** Apply: the cropped dataUrl (png/jpeg follows the original format) */
  onApply: (croppedDataUrl: string) => void
  onCancel: () => void
}

/** The crop box a picture's dialog opens with: what its file shows of it, the whole picture otherwise. */
export function initialCropRect(shown?: CropWindow | null): CropFractions {
  const inside = shown && [shown.l, shown.t, shown.r, shown.b].every((share) => share >= 0)
  if (!inside || shown.l + shown.r >= 1 || shown.t + shown.b >= 1) return { l: 0, t: 0, r: 1, b: 1 }
  return { l: shown.l, t: shown.t, r: 1 - shown.r, b: 1 - shown.b }
}

export function CropDialog({ dataUrl, shown, onApply, onCancel }: CropProps) {
  const { t } = useI18n()
  const { loaded, error, crop, view, startDrag, apply } = useCropPreview(
    dataUrl,
    /^data:image\/jpeg/.test(dataUrl) ? 'image/jpeg' : 'image/png',
    (url) => onApply(url),
    undefined,
    initialCropRect(shown),
  )
  const boxRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    document.body.classList.add('docs-crop-active')
    return () => document.body.classList.remove('docs-crop-active')
  }, [])

  // Enter applies, except on a button, which it presses (Esc/Tab come from useModalKeys).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLButtonElement) return
      if (e.key === 'Enter' && loaded && !error) {
        e.preventDefault()
        apply()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [apply, loaded, error])

  const focus = useStartFocus<HTMLButtonElement>(loaded)
  const modalKeys = useModalKeys(onCancel)

  /** Shared handle style */
  const handleStyle = (pos: CropHandle): React.CSSProperties => {
    const base: React.CSSProperties = {
      position: 'absolute',
      width: 10,
      height: 10,
      background: '#fff',
      border: '1.5px solid #2b5797',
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
    <div
      className="modal-backdrop"
      ref={modalKeys.ref}
      onKeyDown={modalKeys.onKeyDown}
      onClick={onCancel}
    >
      <div
        ref={focus.dialog}
        tabIndex={-1}
        className="modal crop-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="crop-title"
        style={{
          width: PREVIEW_MAX + 48 + CROP_HANDLE_GUTTER * 2,
          maxWidth: 'calc(100vw - 32px)',
          maxHeight: 'calc(100vh - 32px)',
          boxSizing: 'border-box',
          overflowY: 'auto',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="crop-title">{t('ribbonCrop')}</h2>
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
              style={{
                color: 'var(--danger)',
                background: 'var(--surface)',
                padding: '4px 10px',
                borderRadius: 4,
              }}
            >
              {t(error === 'loadFailed' ? 'ribbonImageLoadFail' : 'ribbonImageProcessFail')}
            </span>
          ) : loaded && view ? (
            <div
              ref={boxRef}
              style={{ position: 'relative', width: view.w, height: view.h, userSelect: 'none' }}
            >
              <img
                src={dataUrl}
                width={view.w}
                height={view.h}
                draggable={false}
                style={{ display: 'block' }}
              />
              {/* the four masks outside the crop box */}
              {(() => {
                const px = (v: number, total: number) => Math.round(v * total)
                const dim: React.CSSProperties = {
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
                  border: '1.5px solid #2b5797',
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
            <span style={{ color: 'var(--text-muted)' }}>{t('ribbonLoading')}</span>
          )}
        </div>
        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 8 }}>
          {t('ribbonCropHint')}
        </div>
        <div className="modal-actions">
          <button onClick={onCancel}>{t('ribbonCancel')}</button>
          <button
            ref={focus.start}
            className="primary"
            onClick={apply}
            disabled={!loaded || !!error}
          >
            {t('ribbonApply')}
          </button>
        </div>
      </div>
    </div>
  )
}
