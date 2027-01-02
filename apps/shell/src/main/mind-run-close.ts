import { dialog, type BrowserWindow, type WebContents } from 'electron'
import { AI_RUN_STOP_CHANNEL } from '@genoffice/electron-utils/ai-run'
import { getUiLang } from '@genoffice/i18n'
import { isAiRunning, isAiStopOverdue, noteAiStopOverdue } from './ai-run-registry'
import { tUniworkDocs } from './uniwork-docs/strings'

/** how long a stopped turn is given to settle its edits */
const STOP_WAIT_MS = 15_000

/**
 * A document that closes while Mind works in it is asked about once, before its save prompt
 * (UNI-3062). "Stop and close" stops the turn and waits for its edits to settle, so that the save
 * question is about all of them and nothing writes after it. A turn still there after the wait
 * keeps the document open, with its "keep or discard" card where a stopped write waits for one.
 * Asked again for the same turn, the editor discards that write and the close goes on whatever
 * happens: a document can always be closed. True when the close may go on.
 */
export async function mayLeaveMindRun(
  wc: Pick<WebContents, 'id' | 'send' | 'isDestroyed'>,
  win: BrowserWindow,
  waitMs = STOP_WAIT_MS,
): Promise<boolean> {
  if (!isAiRunning(wc.id)) return true
  const lang = getUiLang()
  const { response } = await dialog.showMessageBox(win, {
    type: 'warning',
    message: tUniworkDocs(lang, 'mindRunMessage'),
    detail: tUniworkDocs(lang, 'mindRunDetail'),
    buttons: [tUniworkDocs(lang, 'mindRunClose'), tUniworkDocs(lang, 'closeCancel')],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  })
  if (response !== 0) return false
  if (!wc.isDestroyed()) wc.send(AI_RUN_STOP_CHANNEL)
  const until = Date.now() + waitMs
  while (isAiRunning(wc.id) && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  if (!isAiRunning(wc.id) || isAiStopOverdue(wc.id)) return true
  noteAiStopOverdue(wc.id)
  return false
}
