/** What a save takes from, and leaves of, the document the user has on screen. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Editor } from '@tiptap/core'
import { parseDocx, readSectionSettings, readSections } from '@genoffice/docx-engine'
import { buildDocx } from '../../../packages/docx-engine/tests/helpers/build-docx'
import { editorExtensions } from '../src/renderer/editor/extensions'
import { blocksToPmDoc, pmDocOptions } from '../src/renderer/editor/convert'
import { noteDocumentSwapped, save, type FileActionContext } from '../src/renderer/file-actions'
import { isDocDirty } from '../src/renderer/doc-dirty'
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
        if (prop === 'settleFontSettings') return async () => render()
        if (prop in now) return now[prop]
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

describe('a change beside the body text while the file is being written', () => {
  const written: Uint8Array[] = []
  /** save once, running `during` while the main process writes */
  const saveWhile = async (f: Awaited<ReturnType<typeof fixture>>, during: () => void) => {
    window.desktop = {
      saveDocx: async (_path: string, data: ArrayBuffer) => {
        written.push(new Uint8Array(data))
        during()
        return { ok: true }
      },
    } as unknown as typeof window.desktop
    expect(await save(f.render(), false, false)).toBe(true)
  }
  const topMargin = async () => readSectionSettings(await parseDocx(written.at(-1)!)).marginTop

  it('page margins set during the save stay, and the next save writes them', async () => {
    const f = await fixture('/in/A.docx')
    const margins = (marginTop: number) => {
      f.state.section = { ...(f.state.section as object), marginTop }
      f.state.sectionDirty = true
    }
    margins(2000)
    await saveWhile(f, () => margins(3000))
    expect(await topMargin()).toBe(2000)
    expect(f.state.section).toMatchObject({ marginTop: 3000 })
    expect(isDocDirty(f.render())).toBe(true)
    // the close prompt's Save goes on until nothing is left behind
    expect(f.ctx.saveIncompleteRef.current).toBe(true)

    await saveWhile(f, () => {})
    expect(await topMargin()).toBe(3000)
    expect(f.ctx.saveIncompleteRef.current).toBe(false)
    expect(isDocDirty(f.render())).toBe(false)
  })

  it.each([
    ['page colour', 'pageColor', 'pageColorDirty', 'FF0000'],
    ['watermark', 'watermark', 'watermarkDirty', 'DRAFT'],
    ['comment text', 'comments', 'commentsDirty', [{ id: '1', author: 'A', text: 'new' }]],
    ['footnote', 'footnotes', 'notesDirty', [{ id: 1, text: 'new' }]],
    ['header', 'sectionHfEdits', 'sectionHfEdits', { '0:header': { text: 'new' } }],
  ])('%s: kept and still unsaved', async (_name, key, dirty, value) => {
    const f = await fixture('/in/A.docx')
    await saveWhile(f, () => {
      f.state[dirty] = true
      f.state[key] = value
    })
    expect(f.state[key]).toBe(value)
    expect(f.ctx.saveIncompleteRef.current).toBe(true)
  })

  it('an open header committed by the save itself is part of it: the document ends up saved', async () => {
    const f = await fixture('/in/A.docx')
    const commit = () => {
      f.state.pageColor = '00FF00'
      f.state.pageColorDirty = true
    }
    window.addEventListener('ai-docs-commit-tables', commit, { once: true })
    await saveWhile(f, () => {})
    expect(f.ctx.saveIncompleteRef.current).toBe(false)
    expect(isDocDirty(f.render())).toBe(false)
    expect(f.state.pageColor).toBe('00FF00')
  })
})
