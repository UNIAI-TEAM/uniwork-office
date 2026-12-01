/**
 * The page-only read view (`init.chrome.pages: 'only'`, UNI-2923): a host's quick view shows the
 * document's pages and their scrollbar, nothing else. The client already made the session read-only
 * (the readOnly profile); this marks the page so pages-only.css drops the editor chrome.
 */
import './pages-only.css'
import type { FramePort } from '../../docs/bridge/frame-port'

export const PAGES_ONLY_CLASS = 'uw-pages-only'

export function applyPagesOnly(
  port: Pick<FramePort, 'whenInitialized'>,
  doc: Document = document,
): void {
  port
    .whenInitialized()
    .then((session) => {
      // drawn from the first init only, like the rest of the host chrome
      if (session.chrome?.pages === 'only') doc.documentElement.classList.add(PAGES_ONLY_CLASS)
    })
    .catch(() => {}) // a failed handshake is reported elsewhere
}
