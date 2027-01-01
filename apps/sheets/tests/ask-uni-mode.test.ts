import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// The sheets AI panel is the chat alone (UNI-3062): no "Ask Mind" switch in its header and no second
// view behind it. The button on a selection asks into this same chat.

const HERE = dirname(fileURLToPath(import.meta.url))

describe('sheets panel wiring (source)', () => {
  const panel = readFileSync(resolve(HERE, '../src/renderer/ai/AiChatPanel.tsx'), 'utf8')

  it('has no switch in its header and mounts no second view', () => {
    expect(panel).not.toMatch(
      /AskUniMode|askUniChatPaneProps|askUniLiveText|\baskUni\b|leaveAskUni/,
    )
  })

  it('keeps one polite live region, saying what the chat says', () => {
    const start = panel.indexOf('ref={asideRef}')
    const render = panel.slice(start, panel.indexOf('</aside>', start))
    expect(render.match(/aria-live="polite"/g)).toHaveLength(1)
    expect(render).toMatch(/aria-live="polite"[^>]*>\s*\{liveText\}/)
  })

  it('still keys the attached skills on the workbook path and its UniWork state', () => {
    expect(panel).toContain('scopeKey: askUniBindingKey')
    const app = readFileSync(resolve(HERE, '../src/renderer/App.tsx'), 'utf8')
    expect(app).toContain(
      "askUniBindingKey: `${workbookFile.path ?? workbookFile.name}|${workbookFile.uniworkBound ? 'u' : 'l'}`",
    )
    expect(app).not.toContain('askUniDocumentName')
  })

  it('hands the panel the key the app built', () => {
    const shell = readFileSync(resolve(HERE, '../src/renderer/ExcelShell.tsx'), 'utf8')
    const start = shell.indexOf('<AiChatPanel')
    expect(shell.slice(start, start + 400)).toContain(
      '{...(askUniBindingKey !== undefined ? { askUniBindingKey } : {})}',
    )
  })

  it('announces and focuses a refusal in the chat composer itself', () => {
    expect(panel).toContain('uniworkGate.setPanelOpen(isOpen, onExpand)')
  })
})
