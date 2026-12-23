import type { BrowserWindow } from 'electron'

import { docsQueryDirty, requestDocsClose } from '../../../docs/src/main/docs-main'
import { requestSheetsClose, resetSheetsShuttingDown } from '../../../sheets/src/main/sheets-main'
import { requestSlidesClose } from '../../../slides/src/main/slides-main'
import { requestPdfClose } from '../../../pdf/src/main/pdf-main'
import { requestMarkdownClose } from '../../../markdown/src/main/markdown-main'
import { requestHtmlClose } from '../../../html/src/main/html-main'
import type { TabManager } from './tab-manager'
import { confirmUniworkClose } from './uniwork-docs/close-guard'

/**
 * The app-quit side of the guard. Cancelling a window's close event also
 * cancels an in-flight app.quit(); on macOS, where closing the last window does
 * not quit, ⌘Q from a tab that needs the async prompt path (any docs tab) would
 * then close the window and leave the app running. With this wired in, a
 * confirmed close re-issues the quit instead of just the window close.
 */
export interface QuitFlight {
  /** an app quit (⌘Q, Dock / app menu Quit) is in progress */
  inFlight(): boolean
  /** the quit was vetoed (a prompt was cancelled or failed) */
  clear(): void
  /** re-issue the quit once every prompt has been answered */
  resume(): void
}

/** a saved editor reports itself clean at most this long after its "saved" answer */
const SAVED_REPORT_MS = 200

/**
 * Unsaved-changes guard for the shell window: closing the whole window walks
 * every dirty sheets/pdf/slides/docs tab through the same
 * save/don't-save/cancel prompt the tab close path uses, and any cancel
 * aborts the close. docs dirtiness lives renderer-side, so any live docs tab
 * forces the async path and gets queried there (clean tabs pass through
 * without activation).
 *
 * Installed separately from index.ts (same helpers as the detached-window
 * guard) so the handler itself stays unit-testable: it takes the window and
 * the tab manager as arguments and therefore needs no Electron to run.
 */
export function installShellCloseGuard(
  win: BrowserWindow,
  manager: TabManager,
  quit?: QuitFlight,
): void {
  type Tab = ReturnType<TabManager['docsTabs']>[number]
  type Check = {
    key: string
    ask?: typeof requestSheetsClose
    dirty(): Promise<boolean>
    confirm(): Promise<boolean>
  }
  const editor = (
    tabs: Tab[],
    ask: typeof requestSheetsClose,
    query?: typeof docsQueryDirty,
  ): Check[] =>
    tabs.map(({ id, webContents }) => ({
      key: id + ':' + webContents.id,
      ask,
      dirty: async () => !query || query(webContents),
      async confirm() {
        if (query && !(await query(webContents))) return true
        manager.activateTab(id)
        return ask(webContents, win)
      },
    }))
  const checks = (): Check[] => [
    ...editor(manager.dirtySheetsTabs(), requestSheetsClose),
    ...editor(manager.dirtyPdfTabs(), requestPdfClose),
    ...editor(manager.dirtyMarkdownTabs(), requestMarkdownClose),
    ...editor(manager.dirtyHtmlTabs(), requestHtmlClose),
    ...editor(manager.dirtySlidesTabs(), requestSlidesClose),
    ...editor(manager.docsTabs(), requestDocsClose, docsQueryDirty),
    ...manager.uniworkGuardedTabs().map(({ id, path }) => ({
      key: 'bound:' + id + ':' + path,
      dirty: async () => true,
      async confirm() {
        if (await confirmUniworkClose(path)) return true
        manager.activateTab(id)
        return false
      },
    })),
  ]

  /**
   * "Don't save" leaves the document unsaved and stays the answer for it. A saved one turns
   * clean, so the answer is used up: what is typed after it has to be asked about again.
   */
  const staysUnsaved = async (key: string): Promise<boolean> => {
    const until = Date.now() + SAVED_REPORT_MS
    for (;;) {
      const now = checks().find((t) => t.key === key)
      if (!now || !(await now.dirty())) return false
      if (Date.now() >= until) return true
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
  }

  let pending = false
  let approval: { keys: Set<string>; quitting: boolean } | undefined
  const veto = () => {
    pending = false
    approval = undefined
    resetSheetsShuttingDown()
    quit?.clear()
  }
  win.on('close', (event) => {
    if (pending) {
      event.preventDefault()
      return
    }
    const targets = checks()
    const replay = approval
    approval = undefined
    if (
      !targets.length ||
      (replay &&
        (!replay.quitting || quit?.inFlight()) &&
        targets.every((t) => replay.keys.has(t.key)))
    )
      return
    event.preventDefault()
    pending = true
    void (async () => {
      try {
        const answered = new Set<string>()
        let keys = new Set<string>()
        const unanswered = async (): Promise<Check[]> => {
          const all = checks()
          keys = new Set(all.map((t) => t.key))
          const open = all.filter((t) => !answered.has(t.key))
          const dirty = await Promise.all(open.map((t) => t.dirty()))
          return open.filter((_, i) => dirty[i])
        }
        // Answering can bring up a new question: a UniWork document saved from its
        // prompt now waits for the upload, and anything can be edited during that wait.
        for (let open = targets; open.length; open = await unanswered()) {
          // Sheets closes without a question once a quit is on, so an edit made since
          // then could only be kept by dropping the quit
          const late = open !== targets && open.some((t) => t.ask === requestSheetsClose)
          if (late && quit?.inFlight()) return veto()
          const settling: Promise<void>[] = []
          for (const target of open) {
            if (!(await target.confirm())) return veto()
            settling.push(
              staysUnsaved(target.key).then(
                (unsaved) => void (unsaved && answered.add(target.key)),
                () => undefined,
              ),
            )
          }
          await Promise.all(settling)
        }
        pending = false
        if (win.isDestroyed()) return
        const quitting = !!quit?.inFlight()
        approval = { keys, quitting }
        if (quitting) quit!.resume()
        else win.close()
      } catch (err) {
        console.error('[shell] window close prompt failed:', err)
        veto()
      }
    })()
  })
}
