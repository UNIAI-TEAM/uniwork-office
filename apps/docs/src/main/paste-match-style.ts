import type { Clipboard, WebContents } from 'electron'
import { holdsHidden } from '../shared/hidden-copy'

/**
 * Edit > Paste and Match Style on the document. The text alone would lose Hide
 * from AI, so a copy with hidden words is sent as its HTML.
 */
export function pasteMatchStyle(
  contents: Pick<WebContents, 'send'>,
  clipboard: Pick<Clipboard, 'readText' | 'readHTML'>,
): void {
  const html = clipboard.readHTML()
  if (holdsHidden(html)) {
    contents.send('menu:command', 'paste-match-style-hidden', html)
    return
  }
  const text = clipboard.readText()
  if (text) contents.send('menu:command', 'paste-match-style', text)
}
