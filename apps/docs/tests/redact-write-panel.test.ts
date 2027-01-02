import { afterEach, describe, expect, it } from 'vitest'
import { mountDocsAiPanel, type DocsAiHarness } from './helpers/docs-ai-run-harness'

/** An edit that reaches the document through the Mind panel, not through a tool called by hand. */

const SECRET = '13800138000'
const MARKER = '{{client phone}}'

let h: DocsAiHarness | null = null
afterEach(() => {
  h?.cleanup()
  h = null
})

async function mountWithSecret(): Promise<DocsAiHarness> {
  h = await mountDocsAiPanel(['Before', `Call ${SECRET} now`])
  const { editor } = h
  editor.state.doc.descendants((node, pos) => {
    const at = node.text?.indexOf(SECRET) ?? -1
    if (at >= 0)
      editor
        .chain()
        .setTextSelection({ from: pos + at, to: pos + at + SECRET.length })
        .setRedaction('client phone')
        .run()
  })
  return h
}

const replace = (index: number, html: string) => ({
  name: 'replace_blocks',
  input: { startBlockIndex: index, endBlockIndex: index, html },
})

describe('the Mind panel over a withheld word', () => {
  it('a paragraph sent back with the label is refused, and the run goes on', async () => {
    const { editor, send, sent, toolTurn, textTurn, turns } = await mountWithSecret()
    const before = editor.state.doc
    await send('say it better')
    await toolTurn([replace(1, `<p>Please call ${MARKER} now</p>`)])
    expect(editor.state.doc).toBe(before)
    expect(turns()).toBe(2)
    // the model is told why, and is still not shown the word
    expect(sent()).toContain(`(block 1, private placeholder ${MARKER})`)
    expect(sent()).not.toContain(SECRET)
    await toolTurn([replace(0, '<p>After</p>')])
    await textTurn('Done.')
    expect(editor.state.doc.child(0).textContent).toBe('After')
    expect(editor.state.doc.child(1)).toBe(before.child(1))
    editor.commands.undo()
    expect(editor.state.doc.toJSON()).toEqual(before.toJSON())
  })
})
