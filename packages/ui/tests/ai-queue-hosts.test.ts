/** @vitest-environment node */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const apps = join(dirname(fileURLToPath(import.meta.url)), '../../../apps')

/** the editor panels that queue messages while a reply runs (UNI-3062) */
const PANELS = [
  'docs/src/renderer/ai/AiPanel.tsx',
  'html/src/renderer/ai/AiPanel.tsx',
  'markdown/src/renderer/ai/AiPanel.tsx',
  'pdf/src/renderer/ai/AiPanel.tsx',
  'slides/src/renderer/ai/AiPanel.tsx',
  'sheets/src/renderer/ai/AiChatPanel.tsx',
]

it.each(PANELS)(
  '%s holds a row that is being edited, and queues no draft still preparing',
  (file) => {
    const source = readFileSync(join(apps, file), 'utf8')
    expect(source).toContain('onEditing={msgQueue.setEditing}')
    const enqueue = source.slice(source.indexOf('const enqueueDraft ='))
    expect(enqueue.slice(0, enqueue.indexOf('msgQueue.enqueue('))).toContain(
      'skillAttachments.isPreparing()',
    )
  },
)
