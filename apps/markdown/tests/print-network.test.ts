// @vitest-environment node
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

/** the print page is a local file: a picture on another computer is refused while it loads */

const fake = vi.hoisted(() => ({
  listener: undefined as
    ((details: object, respond: (answer: { cancel: boolean }) => void) => void) | undefined,
  refused: [] as boolean[],
  ask: (url: string) => {
    fake.listener?.({ url, webContentsId: 7 }, (answer) => fake.refused.push(answer.cancel))
  },
}))

vi.mock('electron', () => ({
  BrowserWindow: class {
    webContents = {
      id: 7,
      session: {
        webRequest: {
          onBeforeRequest: (_filter: unknown, listener: never) => (fake.listener = listener),
        },
      },
      printToPDF: async () => Buffer.from('%PDF'),
    }
    loadFile = async () => {
      fake.ask('file://nethost/share/a.png')
      fake.ask('file:////nethost/share/a.png')
    }
    destroy = () => {}
  },
}))

import { printMarkdownPdf } from '../src/main/print-pdf'

describe('the Markdown print window', () => {
  it('refuses another computer while the page loads', async () => {
    await printMarkdownPdf('<p>x</p>', undefined, join(tmpdir(), 'note.md'))
    expect(fake.refused).toEqual([true, true])
  })
})
