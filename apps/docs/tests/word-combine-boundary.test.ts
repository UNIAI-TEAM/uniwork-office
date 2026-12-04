import { afterEach, describe, expect, it, vi } from 'vitest'
import { Editor } from '@tiptap/core'
import { parseDocx, readSections } from '@genoffice/docx-engine'
import { buildDocx } from '../../../packages/docx-engine/tests/helpers/build-docx'
import { editorExtensions } from '../src/renderer/editor/extensions'
import { blocksToPmDoc } from '../src/renderer/editor/convert'
import { combineDocuments } from '../src/renderer/editor/combine'
import { setPermRegionsEnabled } from '../src/renderer/editor/perm-regions'
import { combineWithFile } from '../src/renderer/combine-actions'
import { setModuleLang } from '../src/renderer/i18n/locale'
import type { DocState } from '../src/renderer/doc-state'

vi.mock('../src/renderer/file-actions', () => ({ currentDocGeneration: () => 1 }))
vi.mock('../src/renderer/capabilities', () => ({ cap: () => true }))
const editors: Editor[] = []
afterEach(() => {
  editors.splice(0).forEach((e) => e.destroy())
  vi.unstubAllGlobals()
})
const para = (text: string) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`
async function setup() {
  setModuleLang('en')
  const parsed = await parseDocx(
    await buildDocx({ bodyXml: para('Ordinary document for review.') }),
  )
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: editorExtensions,
    content: blocksToPmDoc(parsed.blocks, readSections(parsed)),
  })
  editors.push(editor)
  const doc = { parsed, fileName: 'Original.docx', filePath: 'original.docx' } as DocState
  const other = await buildDocx({ bodyXml: para('Ordinary document for final review.') })
  const pick = vi.fn(async () => ({ name: 'Revision.docx', data: other.buffer }))
  Object.defineProperty(window, 'desktop', { value: { pickWordImport: pick }, configurable: true })
  return { editor, doc, other, pick }
}

describe('Combine import lifetime and edit boundaries', () => {
  it('cancellation leaves content and status untouched', async () => {
    const { editor, doc, pick } = await setup()
    pick.mockResolvedValueOnce(null as never)
    const before = editor.state.doc
    const status = vi.fn()
    await combineWithFile(() => ({ editor, doc, allowed: true }), status)
    expect(editor.state.doc).toBe(before)
    expect(status).not.toHaveBeenCalled()
  })
  it('does not apply a picked revision after editing or switching the active document', async () => {
    const { editor, doc, other, pick } = await setup()
    let resolve!: (value: { name: string; data: ArrayBuffer }) => void
    pick.mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolve = r
        }),
    )
    const status = vi.fn()
    const pending = combineWithFile(() => ({ editor, doc, allowed: true }), status)
    editor.commands.insertContentAt(1, 'New ')
    const edited = editor.state.doc
    resolve({ name: 'Revision.docx', data: other.buffer as ArrayBuffer })
    await pending
    expect(editor.state.doc).toBe(edited)
    expect(status).not.toHaveBeenCalled()
    let live = doc
    pick.mockImplementationOnce(async () => {
      live = { ...doc }
      return { name: 'Revision.docx', data: other.buffer }
    })
    await combineWithFile(() => ({ editor, doc: live, allowed: true }), status)
    expect(editor.state.doc).toBe(edited)
    expect(status).not.toHaveBeenCalled()
  })
  it('refuses late loss of permission and direct Combine outside an open region', async () => {
    const { editor, doc, other, pick } = await setup()
    let allowed = true
    pick.mockImplementationOnce(async () => {
      allowed = false
      return { name: 'Revision.docx', data: other.buffer }
    })
    const before = editor.state.doc
    await combineWithFile(() => ({ editor, doc, allowed }), vi.fn())
    expect(editor.state.doc).toBe(before)
    setPermRegionsEnabled(editor, true)
    const revision = await parseDocx(other)
    const options = {
      author: 'Review author',
      date: '2026-11-17T10:00:00Z',
      keepRevisions: true,
      formatting: true,
    }
    expect(combineDocuments(editor, blocksToPmDoc(revision.blocks).content!, options).blocked).toBe(
      true,
    )
    expect(editor.state.doc).toBe(before)
    editor.setEditable(false)
    expect(combineDocuments(editor, [], options).blocked).toBe(true)
  })
})
