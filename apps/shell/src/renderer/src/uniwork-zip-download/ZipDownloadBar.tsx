import { useEffect } from 'react'
import { formatBytes } from '../doclist/format'
import { useI18n } from '../locale'
import { TransferBar, TransferBarStack } from '../TransferBars'
import { announce } from '../uniwork-live'
import { useFolderUploadBarsShown } from '../uniwork-folder-upload/folder-upload-store'
import { viewOf } from './copy'
import { cancelZipRun, closeZipRun, useZipRuns, type StoredZipRun } from './zip-download-store'
import './zip-download.css'

/**
 * `${runId}:${phase}` of every end state already said, for the life of the window: a bar that
 * mounts again (the screen came back) must not say the same end twice.
 */
const announced = new Set<string>()

function Bar({ run }: { run: StoredZipRun }) {
  const { t, dateLocale } = useI18n()
  const bar = viewOf(t, run, (bytes) => formatBytes(bytes, dateLocale))
  const settled = bar.tone !== 'progress'

  // an end state is said once per run and phase; the running percent is never announced
  useEffect(() => {
    if (!settled) return
    const key = `${run.id}:${run.phase}`
    if (announced.has(key)) return
    announced.add(key)
    announce(bar.text, { assertive: bar.tone === 'warn' || bar.tone === 'error' })
    // the text is the change; `t` is not stable
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled, run.id, run.phase])

  const close = () => closeZipRun(run.id)
  const reveal = () => {
    if (run.path) void window.aiOffice.revealPath(run.path)
    // Skipped lines stay readable after the file manager opens.
    if (bar.lines.length === 0) close()
  }
  return (
    <TransferBar
      bar={bar}
      testId="zip-download-bar"
      phase={run.phase}
      onClose={close}
      action={
        bar.cancelable
          ? { label: t('cancel'), onClick: () => void cancelZipRun(run.id) }
          : bar.revealable && run.path
            ? { label: t('uhSourceShowInFolder'), onClick: reveal }
            : null
      }
    >
      {bar.lines.length > 0 && (
        <ul className="zd-bar-lines" data-testid="zip-download-lines">
          {bar.lineParts.map((part, index) => (
            <li key={index}>
              {part.before}
              <bdi>{part.title}</bdi>
              {part.after}
            </li>
          ))}
          {bar.more && <li className="zd-bar-more">{bar.more}</li>}
        </ul>
      )}
    </TransferBar>
  )
}

/** One bar per Download run (never one per file), at the foot of the main pane */
export function ZipDownloadBar() {
  const { t } = useI18n()
  const runs = useZipRuns()
  const shared = useFolderUploadBarsShown()
  return (
    <TransferBarStack
      edge="right"
      active={runs.length > 0}
      shared={shared}
      label={t('dlActDownload')}
    >
      {runs.map((run) => (
        <Bar key={run.id} run={run} />
      ))}
    </TransferBarStack>
  )
}
