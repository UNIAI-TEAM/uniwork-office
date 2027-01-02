import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/** UNI-3062: wherever the app draws its AI mark, it draws Mind's (UniAiMark holds the drawing). */

const SPARKLE = 'M12 3l1.7 4.6L18 9.3l-4.3 1.7L12 15.6'
const read = (file: string) => readFileSync(join(__dirname, '../../..', file), 'utf8')

describe('the places that draw the AI mark', () => {
  it.each([
    'packages/ui/src/SelectionAskPopover.tsx',
    'packages/ui/src/AiAskBox.tsx',
    'apps/docs/src/renderer/ai/AiPanel.tsx',
    'apps/docs/src/renderer/components/AiAskPopover.tsx',
    'apps/sheets/src/renderer/ai/AiChatPanel.tsx',
    'apps/slides/src/renderer/ai/AiPanel.tsx',
    'apps/pdf/src/renderer/ai/AiPanel.tsx',
    'apps/markdown/src/renderer/ai/AiPanel.tsx',
    'apps/html/src/renderer/ai/AiPanel.tsx',
    'apps/markdown/src/renderer/components/AiAskPopover.tsx',
    'apps/sheets/src/renderer/ai/AiSelectionAsk.tsx',
    'apps/slides/src/renderer/components/AiAskPopover.tsx',
    'apps/pdf/src/renderer/App.tsx',
    'apps/html/src/renderer/components/FloatToolbar.tsx',
    'apps/docs/src/renderer/components/ContextMenu.tsx',
    'apps/shell/src/renderer/src/Home.tsx',
  ])('%s draws Mind’s mark', (file) => {
    const source = read(file)
    expect(source).toContain('<UniAiMark')
    expect(source).not.toContain(SPARKLE)
    expect(source).not.toMatch(/IconSparkle|function AskUniIcon/)
  })
})
