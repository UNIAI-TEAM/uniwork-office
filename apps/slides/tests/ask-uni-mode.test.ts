import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// The slides AI panel is the chat alone (UNI-3062): no "Ask Mind" switch in its header and no second
// view behind it. The button on a selection asks into this same chat.

const HERE = dirname(fileURLToPath(import.meta.url))

describe('slides panel wiring (source)', () => {
  const panel = readFileSync(resolve(HERE, '../src/renderer/ai/AiPanel.tsx'), 'utf8')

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

  it('focuses the prefilled composer and the refused-send disclosure at once', () => {
    expect(panel).toContain(
      'if (!(refused && uniworkSendBlockedRef.current)) inputRef.current?.focus()',
    )
    expect(panel).toContain('disclosureRegionRef.current?.focus()')
  })
})
