import { useEffect } from 'react'
import { TransferBar, TransferBarStack, type TransferBarView } from '../TransferBars'
import { announce } from '../uniwork-live'
import { useI18n, type StringKey, type TFunc } from '../locale'
import { useZipRuns } from '../uniwork-zip-download/zip-download-store'
import { pluralKey, runErrorMessage } from './copy'
import type { FolderUploadRun } from './use-folder-upload'
import './folder-upload.css'

const SUCCESS_MS = 10_000
const CANCELED_MS = 6_000

/**
 * `${runId}:${phase}` of every end state already said, for the life of the
 * window: a bar that mounts again (a screen came back, a retry changed the
 * count) must not say the same end again.
 */
const announced = new Set<string>()
const END_PHASES = ['done', 'canceled', 'failed'] as const

interface BarView extends TransferBarView {
  /** the one command of the end state */
  action: { label: StringKey; onClick: () => void } | null
}

function view(
  t: TFunc,
  run: FolderUploadRun,
  handlers: { onOpenFolder?: (folderId: string) => void; onView: () => void },
): BarView {
  const idle = { percent: null, action: null, clock: null }
  const folder = run.mode === 'folder'
  const counts = { done: run.done, total: run.total, name: run.name }
  switch (run.phase) {
    case 'planning':
      return {
        ...idle,
        tone: 'progress',
        text: t(folder ? 'fuBarPreparing' : 'fuBarPreparingFiles', { name: run.name }),
      }
    case 'waiting':
      return {
        ...idle,
        tone: 'progress',
        text: t('fuBarWaiting'),
      }
    case 'uploading':
    case 'finishing':
      return {
        ...idle,
        tone: 'progress',
        text: t(folder ? 'fuBarRunning' : 'fuBarRunningFiles', counts),
        percent: run.total > 0 ? Math.min(100, Math.round((run.done / run.total) * 100)) : 0,
      }
    case 'canceled':
      return {
        ...idle,
        tone: 'info',
        text:
          run.done > 0
            ? t(pluralKey('fuBarCanceled', run.done), { count: run.done })
            : t('fuBarCanceledNone'),
        clock: CANCELED_MS,
      }
    case 'failed':
      return {
        ...idle,
        tone: 'error',
        text:
          runErrorMessage(t, run.error, run) ??
          t(folder ? 'fuBarFailed' : 'fuBarFailedFiles', { name: run.name }),
        // a failed run that set files aside (could not open them) can say which
        action: run.failures.length > 0 ? { label: 'fuBarView', onClick: handlers.onView } : null,
      }
    case 'done':
      if (run.failed > 0) {
        return {
          ...idle,
          tone: 'warn',
          text: t('fuBarPartial', { done: run.done, total: run.total, failed: run.failed }),
          action: { label: 'fuBarView', onClick: handlers.onView },
        }
      }
      return {
        ...idle,
        tone: 'ok',
        text: folder
          ? t(pluralKey('fuBarDone', run.done), { count: run.done, name: run.name })
          : t(pluralKey('fuBarDoneFiles', run.done), { count: run.done }),
        action:
          folder && run.rootFolderId && handlers.onOpenFolder
            ? {
                label: 'fuBarOpenFolder',
                onClick: () => handlers.onOpenFolder?.(run.rootFolderId as string),
              }
            : null,
        clock: SUCCESS_MS,
      }
  }
}

function Bar({
  run,
  onCancel,
  onOpenReport,
  onOpenFolder,
  onClose,
}: {
  run: FolderUploadRun
  onCancel: () => void
  onOpenReport: () => void
  onOpenFolder?: (folderId: string) => void
  onClose: () => void
}) {
  const { t } = useI18n()
  const bar = view(t, run, {
    onOpenFolder:
      onOpenFolder &&
      ((id) => {
        onOpenFolder(id)
        onClose()
      }),
    onView: onOpenReport,
  })
  const settled = bar.tone !== 'progress'

  // an end state is said once per run and phase; the running count is never announced (it changes too often)
  useEffect(() => {
    if (!settled) {
      // a retry is under way: its next end is news again
      for (const phase of END_PHASES) announced.delete(`${run.runId}:${phase}`)
      return
    }
    const key = `${run.runId}:${run.phase}`
    if (announced.has(key)) return
    announced.add(key)
    announce(bar.text, { assertive: bar.tone === 'warn' || bar.tone === 'error' })
    // the text is the change; `t` is not stable
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled, run.runId, run.phase])

  const action = bar.action
  return (
    <TransferBar
      bar={bar}
      phase={run.phase}
      testId="folder-upload-bar"
      onClose={onClose}
      action={
        settled
          ? action && { label: t(action.label), onClick: action.onClick }
          : { label: t('fuBarCancelAll'), onClick: onCancel }
      }
    />
  )
}

/** One overall bar per run (never one per file), stacked at the foot of the main pane */
export function FolderUploadBars({
  runs,
  onCancel,
  onOpenReport,
  onOpenFolder,
  onClose,
}: {
  runs: readonly FolderUploadRun[]
  onCancel: (runId: string) => void
  onOpenReport: (runId: string) => void
  onOpenFolder?: (folderId: string) => void
  onClose: (runId: string) => void
}) {
  const { t } = useI18n()
  const shared = useZipRuns().length > 0
  return (
    <TransferBarStack edge="left" active={runs.length > 0} shared={shared} label={t('uhUpload')}>
      {runs.map((run) => (
        <Bar
          key={run.runId}
          run={run}
          onCancel={() => onCancel(run.runId)}
          onOpenReport={() => onOpenReport(run.runId)}
          onOpenFolder={onOpenFolder}
          onClose={() => onClose(run.runId)}
        />
      ))}
    </TransferBarStack>
  )
}
