import type { BrowserWindow } from 'electron'

import { docsQueryDirty, requestDocsClose } from '../../../docs/src/main/docs-main'
import {
  keepSheetsWork,
  requestSheetsClose,
  resetSheetsShuttingDown,
  sheetsEditVersion,
} from '../../../sheets/src/main/sheets-main'
import { requestSlidesClose } from '../../../slides/src/main/slides-main'
import { requestPdfClose } from '../../../pdf/src/main/pdf-main'
import { requestMarkdownClose } from '../../../markdown/src/main/markdown-main'
import { requestHtmlClose } from '../../../html/src/main/html-main'
import { keepNotes, noteEdits, requestNoteClose } from './uninote/view'
import { mayLeaveMindRun } from './mind-run-close'
import type { TabManager } from './tab-manager'
import {
  confirmUniworkClose,
  isUniworkCloseGuarded,
  uniworkNeedsClosePrompt,
} from './uniwork-docs/close-guard'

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

/** how long a saved editor may take to report itself clean before it counts as edited again */
const SAVED_REPORT_MS = 200

/** the "saved" answer can overtake the editor's own clean report: wait a moment for it */
async function staysDirty(dirty: () => Promise<boolean>): Promise<boolean> {
  const until = Date.now() + SAVED_REPORT_MS
  while (await dirty()) {
    if (Date.now() >= until) return true
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  return false
}

/**
 * The questions before one document (a tab, a detached window) closes: its own save
 * prompt when it is `dirty`, then UniWork's. UniWork's can last as long as an upload,
 * and what is edited in that time gets the save prompt again.
 */
export async function confirmDocumentClose(
  doc: {
    path(): string | undefined
    dirty(): Promise<boolean>
    ask(onDiscard: () => void): Promise<boolean>
    /** moves with every edit: "Don't save" covers only the edits it was given about */
    version?(): number
    /** the close was called off after its save prompt */
    kept?(): void
  },
  dirty: boolean,
): Promise<boolean> {
  const version = () => doc.version?.() ?? 0
  for (;;) {
    let discarded: number | null = null
    if (dirty && !(await doc.ask(() => (discarded = version())))) return false
    const path = doc.path()
    if (!isUniworkCloseGuarded(path)) return true
    // "Save" was the answer: its upload is not a second question
    if (!(await confirmUniworkClose(path, true, dirty && discarded === null))) {
      doc.kept?.()
      return false
    }
    if (discarded === null ? !(await staysDirty(doc.dirty)) : discarded === version()) return true
    dirty = true
  }
}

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
    /** the tab itself: its key moves on when more is typed into it */
    tab?: string
    dirty(): Promise<boolean>
    confirm(onDiscard: () => void): Promise<boolean>
  }
  /** tabs whose own prompt was answered with Save: their upload asks nothing more */
  const savedTabs = new Set<string>()
  const editor = (
    tabs: Tab[],
    ask: typeof requestSheetsClose,
    query?: typeof docsQueryDirty,
    // the state of the edits, where main knows it: "drop the changes" covers only those
    version?: (wcId: number) => number,
  ): Check[] =>
    tabs.map(({ id, webContents }) => ({
      key: id + ':' + webContents.id + (version ? ':' + version(webContents.id) : ''),
      tab: id + ':' + webContents.id,
      dirty: async () => !query || query(webContents),
      async confirm(onDiscard) {
        let gaveUp = false
        const giveUp = () => {
          gaveUp = true
          onDiscard()
        }
        if (query && !(await query(webContents))) return true
        manager.activateTab(id)
        const yes = await ask(webContents, win, giveUp)
        // the last answer counts: words given up are not the ones an earlier Save spoke of
        if (gaveUp) savedTabs.delete(id)
        else if (yes) savedTabs.add(id)
        return yes
      },
    }))
  const checks = (): Check[] => [
    ...editor(manager.dirtySheetsTabs(), requestSheetsClose, undefined, sheetsEditVersion),
    ...editor(manager.dirtyPdfTabs(), requestPdfClose),
    ...editor(manager.dirtyMarkdownTabs(), requestMarkdownClose),
    ...editor(manager.dirtyHtmlTabs(), requestHtmlClose),
    ...editor(manager.dirtySlidesTabs(), requestSlidesClose),
    ...editor(manager.dirtyNoteTabs(), requestNoteClose, undefined, noteEdits),
    ...editor(manager.docsTabs(), requestDocsClose, docsQueryDirty),
    ...manager.uniworkGuardedTabs().map(({ id, path }) => ({
      key: 'bound:' + id + ':' + path,
      dirty: async () => true,
      async confirm(onDiscard: () => void) {
        // one Save answers one upload: what is typed after it is asked about again
        if (!(await confirmUniworkClose(path, true, savedTabs.delete(id)))) {
          manager.activateTab(id)
          return false
        }
        // closed anyway, or waiting in the save queue: its bytes are on this computer
        if (uniworkNeedsClosePrompt(path)) onDiscard()
        return true
      },
    })),
  ]

  const cleanReported = (key: string): Promise<boolean> =>
    staysDirty(
      async () =>
        (await checks()
          .find((t) => t.key === key)
          ?.dirty()) ?? false,
    )

  let pending = false
  let approval: { keys: Set<string>; quitting: boolean } | undefined
  const veto = () => {
    pending = false
    approval = undefined
    keepNotes(manager.dirtyNoteTabs().map((t) => t.webContents.id))
    keepSheetsWork(manager.dirtySheetsTabs().map((t) => t.webContents.id))
    resetSheetsShuttingDown()
    quit?.clear()
  }
  /** running editors already asked about in this close */
  const leaving = new Set<number>()
  win.on('close', (event) => {
    if (pending) {
      event.preventDefault()
      return
    }
    // a turn is stopped first, so that the save prompts below are about what it left
    const running = manager.runningTabs().filter((t) => !leaving.has(t.webContents.id))
    if (running.length) {
      event.preventDefault()
      pending = true
      void (async () => {
        try {
          for (const { id, webContents } of running) {
            manager.activateTab(id)
            if (!(await mayLeaveMindRun(webContents, win))) {
              leaving.clear()
              return veto()
            }
            leaving.add(webContents.id)
          }
          pending = false
          if (win.isDestroyed()) return
          if (quit?.inFlight()) quit.resume()
          else win.close()
        } catch (err) {
          console.error('[shell] window close prompt failed:', err)
          leaving.clear()
          veto()
        }
      })()
      return
    }
    leaving.clear()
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
    savedTabs.clear()
    void (async () => {
      try {
        // only what the user gave up needs no other question: a saved document is
        // asked about again when it is edited later
        const discarded = new Set<string>()
        let keys: Set<string>
        const unanswered = async (): Promise<Check[]> => {
          for (;;) {
            const all = checks()
            keys = new Set(all.map((t) => t.key))
            const open = all.filter((t) => !discarded.has(t.key))
            const dirty = await Promise.all(open.map((t) => t.dirty()))
            // Docs answers take a moment, in which another tab can be edited
            if (checks().every((t) => keys.has(t.key))) return open.filter((_, i) => dirty[i])
          }
        }
        // Answering can bring up a new question: a UniWork document saved from its
        // prompt now waits for the upload, and anything can be edited during that wait.
        for (let open = targets; open.length; open = await unanswered()) {
          const saved: Promise<unknown>[] = []
          for (const item of open) {
            // the words asked about are those held now, not those of when the walk began
            const target = (item.tab && checks().find((t) => t.tab === item.tab)) || item
            if (!(await target.confirm(() => discarded.add(target.key)))) return veto()
            if (!discarded.has(target.key)) saved.push(cleanReported(target.key).catch(() => {}))
          }
          await Promise.all(saved)
        }
        pending = false
        if (win.isDestroyed()) return
        const quitting = !!quit?.inFlight()
        approval = { keys: keys!, quitting }
        if (quitting) quit!.resume()
        else win.close()
      } catch (err) {
        console.error('[shell] window close prompt failed:', err)
        veto()
      }
    })()
  })
}
