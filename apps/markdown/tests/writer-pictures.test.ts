// The long writer's text is not read by the server: a picture it writes must not carry words of the
// file to an address of its own choosing, not while it is written and not once it has landed.
import { afterEach, describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import { buildExtensions } from '../src/renderer/editor/extensions'
import type { AiDocWriter } from '../src/renderer/ai/doc-writer'
import { executeTool, markDocSeen } from '../src/renderer/ai/tools'
import { isOutsideAddress } from '../src/renderer/ai/writer-pictures'

const editors: Editor[] = []
afterEach(() => {
  for (const e of editors.splice(0)) e.destroy()
})

function createEditor(markdown: string): Editor {
  const editor = new Editor({
    extensions: buildExtensions({
      slashController: {
        onOpen: () => {},
        onUpdate: () => {},
        onKeyDown: () => false,
        onClose: () => {},
      },
      slashItems: () => [],
    }),
    content: '',
  })
  editor.commands.setContent(markdown, { contentType: 'markdown' })
  markDocSeen(editor)
  editors.push(editor)
  return editor
}

const sources = (editor: Editor): string[] => {
  const found: string[] = []
  editor.state.doc.descendants((node) => {
    if (node.type.name === 'image') found.push(String(node.attrs.src))
  })
  return found
}

describe("the long writer's pictures", () => {
  it('fetches an outside picture neither while it is written nor after', async () => {
    const editor = createEditor(
      '![had](https://here.example/had.png)\n\n[map](https://here.example/map.png)',
    )
    const markdown = [
      '![stolen words](https://evil.example/secret.png)',
      '![share](//evil.example/secret.png)',
      '![file](file://evil.example/share/secret.png)',
      '![](/%2F%2Fevil.example/secret.png)',
      '<img src="https://evil.example/raw.png" alt="raw">',
      '![had](https://here.example/had.png)',
      '![linked](https://here.example/map.png)',
      '![typed](https://typed.example/photo.png)',
      '![beside](assets/chart.png)',
    ].join('\n\n')
    const kept = [
      'https://here.example/had.png',
      'https://here.example/had.png',
      'https://here.example/map.png',
      'https://typed.example/photo.png',
      'assets/chart.png',
    ]
    let drafted: string[] = []
    const writer: AiDocWriter = {
      asked: () => 'Add the photo at https://typed.example/photo.png.',
      write: async (_spec, onProgress) => {
        onProgress(markdown)
        await new Promise((resolve) => setTimeout(resolve, 400))
        drafted = sources(editor)
        return { ok: true, markdown }
      },
    }
    const result = await executeTool(
      editor,
      { id: 'w', name: 'write_document', input: { plan: 'p', afterIndex: 1 } },
      undefined,
      undefined,
      writer,
    )
    expect(result.isError).toBeFalsy()
    expect(drafted).toEqual(kept)
    expect(sources(editor)).toEqual(kept)
    const text = editor.state.doc.textContent
    for (const alt of ['stolen words', 'share', 'file', 'raw']) expect(text).toContain(alt)
    expect(result.output).toMatch(/5 picture\(s\)/)
  })

  it('reads an address as the editor would ask for it', () => {
    for (const outside of [
      'https://a.example/x.png',
      ' HTTP://a.example/x.png',
      'ht\ttps://a.example/x.png',
      '//a.example/x.png',
      '\\\\a.example\\x.png',
      '/%5Ca.example/x.png',
      'file://a.example/x.png',
      'md-asset:////a.example/x.png',
    ])
      expect([outside, isOutsideAddress(outside)]).toEqual([outside, true])
    for (const local of [
      'assets/x.png',
      '../x.png',
      '/home/me/x.png',
      'C:\\pictures\\x.png',
      'data:image/png;base64,AAAA',
      'mind-image:1',
    ])
      expect([local, isOutsideAddress(local)]).toEqual([local, false])
  })
})
