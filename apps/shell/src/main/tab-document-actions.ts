import type { WebContents } from 'electron'
import type { TabSummary } from '../shared/tabs-api'

export type TabDocumentAction = 'save' | 'saveAs' | 'print'
export type TabDocumentTarget = { id: string; webContents: WebContents; filePath?: string }

export interface TabDocumentActionDeps {
  tabs: {
    list(): TabSummary[]
    activateTab(id: string): void
    canDetachTab(id: string): boolean
    webContentsForTab(id: string): WebContents | undefined
  }
  savePdf(contents: WebContents): void
  savePdfAs(target: TabDocumentTarget): void
  printPdf(contents: WebContents): void
  saveMarkdown(contents: WebContents, mode: 'save' | 'saveAs'): void
  printMarkdown(contents: WebContents): void
  saveHtml(contents: WebContents, mode: 'save' | 'saveAs'): void
  printHtml(contents: WebContents): void
}

/** Resolve the clicked tab, then use its editor's existing save and print workflows. */
export function runTabDocumentAction(
  deps: TabDocumentActionDeps,
  id: string,
  action: TabDocumentAction,
): void {
  const tab = deps.tabs.list().find((item) => item.id === id)
  const contents = deps.tabs.webContentsForTab(id)
  const kind: string | undefined = tab?.kind
  if (
    !tab ||
    kind === 'home' ||
    kind === 'help' ||
    !deps.tabs.canDetachTab(id) ||
    !contents ||
    contents.isDestroyed()
  )
    return
  // a page has no Save As and no Print
  if (kind === 'note' && action !== 'save') return
  deps.tabs.activateTab(id)
  // and its Save is its own, the one it runs before it closes
  if (kind === 'note') return contents.send('note:flush')
  const command = action === 'saveAs' ? 'save-as' : action
  switch (tab.kind) {
    case 'docs':
      contents.send('menu:command', command)
      break
    case 'sheets':
      contents.send('menu:action', command)
      break
    case 'slides':
      contents.send('slides:menu', command)
      break
    case 'pdf':
      if (action === 'print') deps.printPdf(contents)
      else if (action === 'saveAs')
        deps.savePdfAs({ id, webContents: contents, filePath: tab.filePath })
      else deps.savePdf(contents)
      break
    case 'markdown':
      if (action === 'print') deps.printMarkdown(contents)
      else deps.saveMarkdown(contents, action)
      break
    case 'html':
      if (action === 'print') deps.printHtml(contents)
      else deps.saveHtml(contents, action)
      break
  }
}
