/** A document open in the Docs renderer, for tests that run the real save(). */
import { afterEach } from 'vitest'
import { Editor } from '@tiptap/core'
import { parseDocx, readSectionSettings, readSections } from '@genoffice/docx-engine'
import { buildDocx } from '../../../../packages/docx-engine/tests/helpers/build-docx'
import { editorExtensions } from '../../src/renderer/editor/extensions'
import { blocksToPmDoc, pmDocOptions } from '../../src/renderer/editor/convert'
import { noteDocumentSwapped, type FileActionContext } from '../../src/renderer/file-actions'
import { EMPTY_HF_VARIANTS } from '../../src/renderer/doc-state'

;(globalThis as { CSS?: unknown }).CSS ??= { escape: (s: string) => s }

const editors: Editor[] = []
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy()
})

export async function openInRenderer(filePath: string | null) {
  noteDocumentSwapped()
  const parsed = await parseDocx(
    await buildDocx({ bodyXml: '<w:p><w:r><w:t>body</w:t></w:r></w:p>' }),
  )
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: editorExtensions,
    editorProps: { handleScrollToSelection: () => true },
    content: blocksToPmDoc(parsed.blocks, readSections(parsed), pmDocOptions(parsed)),
  })
  editors.push(editor)
  const state: Record<string, unknown> = {
    editor,
    doc: { parsed, filePath, fileName: 'fixture.docx', hash: 'fixture' },
    dirtyRef: { current: false },
    saveInFlightRef: { current: false },
    saveIncompleteRef: { current: false },
    inkAnnotations: [],
    section: readSectionSettings(parsed),
    sections: readSections(parsed),
    sectionsDirty: [],
    pgNumDirtySections: [],
    hfVariants: EMPTY_HF_VARIANTS,
    hfVariantsDirty: [],
    sectionHfEdits: {},
    hfLinks: {},
    styleUpserts: {},
    pendingNumbering: { newDefs: [], restartNums: [] },
  }
  /** the context of one render: values as they are now, setters that reach the live state */
  const render = (): FileActionContext =>
    new Proxy({ ...state } as Record<string, unknown>, {
      get(now, prop: string) {
        if (prop in now) return now[prop]
        if (prop === 'settleFontSettings') return async () => render()
        if (/^on[A-Z]/.test(prop)) return () => {}
        if (!/^set[A-Z]/.test(prop)) return undefined
        const key = prop[3]!.toLowerCase() + prop.slice(4)
        return (next: unknown) => {
          state[key] = typeof next === 'function' ? next(state[key]) : next
        }
      },
      ownKeys: (now) => Reflect.ownKeys(now),
    }) as unknown as FileActionContext
  return { ctx: render(), render, state }
}
