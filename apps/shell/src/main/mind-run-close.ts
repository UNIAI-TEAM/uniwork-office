import { dialog, type BrowserWindow } from 'electron'
import { getUiLang } from '@genoffice/i18n'
import { isAiRunning } from './ai-run-registry'
import { tUniworkDocs } from './uniwork-docs/strings'

/**
 * A document that closes while Mind works in it is asked about once, before its save prompt
 * (UNI-3062): closing ends the turn, and what was changed so far stays in the document. True when
 * the close may go on.
 */
export async function mayLeaveMindRun(wcId: number, win: BrowserWindow): Promise<boolean> {
  if (!isAiRunning(wcId)) return true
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
  return response === 0
}
