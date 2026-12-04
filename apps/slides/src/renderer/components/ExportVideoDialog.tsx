/**
 * Export as Video: resolution, seconds per slide, whether saved timings and narrations drive
 * the show; then the encoding progress with a cancel button, in the same sheet.
 */
import React, { useEffect, useId, useRef, useState } from 'react'
import { useEscOverlay } from '../esc-overlay'
import { useI18n } from '../i18n/locale'
import type { VideoExportOptions, VideoExportResult } from '../video-export/export-video'

const DEFAULT_SECONDS = 5

export function ExportVideoDialog({
  slideCount,
  run,
  onClose,
}: {
  slideCount: number
  /** Starts the export once the user confirms; resolves when it ends however it ends */
  run: (
    opts: VideoExportOptions,
    onProgress: (fraction: number) => void,
    signal: AbortSignal,
  ) => Promise<VideoExportResult>
  onClose: () => void
}) {
  const { t } = useI18n()
  const titleId = useId()
  const [height, setHeight] = useState<1080 | 720>(1080)
  const [seconds, setSeconds] = useState(String(DEFAULT_SECONDS))
  const [useTimings, setUseTimings] = useState(true)
  const [hasTimings, setHasTimings] = useState(false)
  const [progress, setProgress] = useState<number | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const running = progress != null
  useEffect(() => {
    if (running) cancelRef.current?.focus()
  }, [running])
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    dialogRef.current?.querySelector<HTMLElement>('select, button')?.focus()
    return () => {
      abortRef.current?.abort()
      previous?.focus()
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    void Promise.all(
      Array.from({ length: slideCount }, (_, i) => window.slidesApi.getShowTiming(i)),
    )
      .then((list) => {
        if (!cancelled)
          setHasTimings(list.some((x) => x.advanceMs != null || x.narrationIds.length > 0))
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [slideCount])

  const secs = Math.min(600, Math.max(1, Number(seconds) || DEFAULT_SECONDS))

  const start = async () => {
    if (abortRef.current) return
    const ac = new AbortController()
    abortRef.current = ac
    setProgress(0)
    try {
      await run(
        { height, defaultSlideMs: secs * 1000, useTimings: hasTimings && useTimings },
        setProgress,
        ac.signal,
      )
    } finally {
      abortRef.current = null
      onClose()
    }
  }

  const cancel = () => {
    if (progress == null) onClose()
    else abortRef.current?.abort()
  }
  useEscOverlay(true, cancel)

  return (
    <div className="modal-backdrop" onClick={cancel}>
      <div
        ref={dialogRef}
        className="modal export-video-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key !== 'Tab') return
          const controls = [
            ...e.currentTarget.querySelectorAll<HTMLElement>(
              'button:not(:disabled), input:not(:disabled), select:not(:disabled)',
            ),
          ]
          const first = controls[0],
            last = controls.at(-1)
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault()
            last?.focus()
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault()
            first?.focus()
          }
        }}
      >
        <h2 id={titleId}>{t('appExportVideoTitle')}</h2>
        {progress == null ? (
          <>
            <label>
              {t('appExportVideoResolution')}
              <select
                aria-label={t('appExportVideoResolution')}
                value={height}
                onChange={(e) => setHeight(Number(e.target.value) === 720 ? 720 : 1080)}
              >
                <option value={1080}>Full HD (1080p)</option>
                <option value={720}>HD (720p)</option>
              </select>
            </label>
            <label>
              {t('appExportVideoSeconds')}
              <input
                type="number"
                min={1}
                max={600}
                step={1}
                value={seconds}
                onChange={(e) => setSeconds(e.target.value)}
              />
            </label>
            <label className="export-video-check">
              <input
                type="checkbox"
                disabled={!hasTimings}
                checked={hasTimings && useTimings}
                onChange={(e) => setUseTimings(e.target.checked)}
              />
              {t('appExportVideoUseTimings')}
            </label>
          </>
        ) : (
          <div
            className="export-video-progress"
            role="progressbar"
            aria-label={t('appExportVideoTitle')}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.floor(progress * 100)}
          >
            <div className="export-video-progress-bar" style={{ width: `${progress * 100}%` }} />
            <span>{t('appExportVideoProgress', { percent: Math.floor(progress * 100) })}</span>
          </div>
        )}
        <div className="modal-actions">
          <button ref={cancelRef} onClick={cancel}>
            {t('appExportVideoCancel')}
          </button>
          {progress == null && (
            <button className="primary" onClick={() => void start()}>
              {t('appExportVideoCreate')}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
