/** What a save takes from, and leaves of, the document the user has on screen. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Editor } from '@tiptap/core'
import { parseDocx, readSections } from '@genoffice/docx-engine'
import { buildDocx } from '../../../packages/docx-engine/tests/helpers/build-docx'
import { editorExtensions } from '../src/renderer/editor/extensions'
import { blocksToPmDoc, pmDocOptions } from '../src/renderer/editor/convert'
import { noteDocumentSwapped, save, type FileActionContext } from '../src/renderer/file-actions'
import { EMPTY_HF_VARIANTS } from '../src/renderer/doc-state'

;(globalThis as { CSS?: unknown }).CSS ??= { escape: (s: string) => s }

const editors: Editor[] = []
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy()
})

async function fixture(filePath: string | null) {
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
  const ctx = new Proxy(state, {
    get(target, prop: string) {
      if (prop === 'setDoc')
        return (update: (prev: unknown) => unknown) => {
          target.doc = update(target.doc)
        }
      if (prop in target) return target[prop]
      return /^(set|on)[A-Z]/.test(prop) ? () => {} : undefined
    },
  }) as unknown as FileActionContext
  return { ctx, state }
}

describe('an agent save to an explicit path', () => {
  it('tells the main process which document is open, so a new one is not taken for the last file', async () => {
    const saveDocxTo = vi.fn(async (path: string) => ({ ok: true, path }))
    window.desktop = { saveDocxTo } as unknown as typeof window.desktop
    const target = { path: '/out/B.docx', overwrite: false }

    const fresh = await fixture(null)
    expect(await save(fresh.ctx, false, false, undefined, target)).toBe(true)
    expect(saveDocxTo).toHaveBeenLastCalledWith(target.path, expect.anything(), false, null)

    const opened = await fixture('/in/A.docx')
    expect(await save(opened.ctx, false, false, undefined, target)).toBe(true)
    expect(saveDocxTo).toHaveBeenLastCalledWith(target.path, expect.anything(), false, '/in/A.docx')
  })
})
