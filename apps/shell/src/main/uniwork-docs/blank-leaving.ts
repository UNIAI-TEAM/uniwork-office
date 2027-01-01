/**
 * UNI-3062 point 9: between the shell's tabs and the documents this run made blank. Says which
 * close may leave one behind, whether anything was done to it, and hears of the work on one.
 */
import type { WebContents } from 'electron'
import { aiEpochOf, isAiRunning } from '../ai-run-registry'
import type { LeavingTab, LeavingWatch } from '../tab-manager'
import { noteEdits, noteIsDirty, notePageOf } from '../uninote/view'
import type { UniworkDocsService } from './service'

/** how long a view has to say it is alive and loaded; past it the document is kept */
const ALIVE_MS = 2000

type Service = () => UniworkDocsService | undefined

/** somebody did something to what a view shows: that document is kept */
export function workedOnShown(
  service: Service,
  shown: { filePath?: string; docKey?: string } | undefined,
): void {
  if (!shown) return
  const documentId = notePageOf(shown.docKey)?.documentId
  service()?.worked(documentId ? { documentId } : { path: shown.filePath })
}

async function answers(wc: WebContents): Promise<boolean> {
  if (wc.isDestroyed() || wc.isCrashed() || wc.isLoadingMainFrame()) return false
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      wc.executeJavaScript('document.readyState === "complete"').then((loaded) => loaded === true),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), ALIVE_MS)
      }),
    ])
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

export function blankLeaving(service: Service): (tab: LeavingTab) => LeavingWatch | null {
  return ({ kind, filePath, docKey, webContents }) => {
    const docs = service()
    const page = kind === 'note' ? notePageOf(docKey) : null
    const path = page ? undefined : filePath
    if (!docs || (page ? !docs.isBlankPage(page.documentId) : !path || !docs.isBlankHere(path))) {
      return null
    }
    const wcId = webContents.id
    return {
      alive: () => answers(webContents),
      closing: (proven) => {
        const untouched =
          proven &&
          // a Mind turn that runs or ever ran in this view
          !isAiRunning(wcId) &&
          aiEpochOf(wcId) === 0 &&
          !(page && (noteEdits(wcId) > 0 || noteIsDirty(wcId)))
        if (!untouched) {
          workedOnShown(service, { filePath, docKey })
          return () => {}
        }
        return () => void docs.leftBlank(page ? { page } : { path: path! })
      },
    }
  }
}
