import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { JSDOM } from 'jsdom'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const inspectorSrc = readFileSync(join(here, '../src/renderer/preview/inspector.js'), 'utf8')

/** The app answers the preview's gx:ready with the frame's mode; the answer can come late. */
function makePreview() {
  const messages: Array<Record<string, unknown>> = []
  const hostMessages: Array<(e: { data: Record<string, unknown> }) => void> = []
  const dom = new JSDOM('<!doctype html><html><body><p data-gx-sid="1">Hello</p></body></html>', {
    runScripts: 'dangerously',
  })
  Object.assign(dom.window, {
    requestAnimationFrame: () => 0,
    __gxPreviewPort: {
      start: () => {},
      addEventListener: (type: string, fn: (e: { data: Record<string, unknown> }) => void) => {
        if (type === 'message') hostMessages.push(fn)
      },
      postMessage: (msg: Record<string, unknown>) => messages.push(msg),
    },
  })
  dom.window.eval(inspectorSrc.replace('__GX_VERSION__', '1'))
  const tell = (data: Record<string, unknown>) => hostMessages.forEach((fn) => fn({ data }))
  const p = dom.window.document.querySelector('p')!
  const commits = () => messages.filter((m) => m.type === 'gx:textEditCommit')
  return { p, tell, commits }
}

describe('an inline edit begun before the app answered gx:ready', () => {
  it('stays open when the answer repeats the mode, so no typed key is lost', () => {
    const { p, tell, commits } = makePreview()
    tell({ type: 'gx:beginTextEdit', sid: 1 })
    p.firstChild!.textContent = 'Hello Prin'
    tell({ type: 'gx:setMode', mode: 'inspect' })
    expect(p.getAttribute('contenteditable')).toBe('true')
    expect(commits()).toEqual([])
  })

  it('is committed when the mode really changes', () => {
    const { p, tell, commits } = makePreview()
    tell({ type: 'gx:beginTextEdit', sid: 1 })
    p.firstChild!.textContent = 'Hello there'
    tell({ type: 'gx:setMode', mode: 'view' })
    expect(p.getAttribute('contenteditable')).toBeNull()
    expect(commits()).toMatchObject([{ sid: 1, newText: 'Hello there' }])
  })
})
