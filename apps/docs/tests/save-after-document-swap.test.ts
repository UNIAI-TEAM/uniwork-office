/**
 * A save whose write ends after another document was opened in the same window: its path and
 * its saved state belong to the document that is gone, so it reports false and lends nothing.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import { Editor } from '@tiptap/core'
import { parseDocx, readSections } from '@genoffice/docx-engine'
import { buildDocx } from '../../../packages/docx-engine/tests/helpers/build-docx'
import { editorExtensions } from '../src/renderer/editor/extensions'
import { blocksToPmDoc, pmDocOptions } from '../src/renderer/editor/convert'
import { noteDocumentSwapped, save, type FileActionContext } from '../src/renderer/file-actions'
import { EMPTY_HF_VARIANTS } from '../src/renderer/doc-state'

;(globalThis as { CSS?: unknown }).CSS ??= { escape: (s: string) => s }

const dirs: string[] = []
const editors: Editor[] = []
afterEach(async () => {
  for (const editor of editors.splice(0)) editor.destroy()
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function documentOf(text: string) {
  const parsed = await parseDocx(
    await buildDocx({ bodyXml: `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>` }),
  )
  return {
    parsed,
    content: blocksToPmDoc(parsed.blocks, readSections(parsed), pmDocOptions(parsed)),
  }
}

async function fixture(filePath: 'fixture.docx' | null) {
  noteDocumentSwapped()
  const dir = await mkdtemp(join(tmpdir(), 'genoffice-save-swap-'))
  dirs.push(dir)
  const first = await documentOf('First')
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: editorExtensions,
    content: first.content,
  })
  editors.push(editor)
  const state = {
    editor,
    doc: {
      parsed: first.parsed,
      filePath: filePath && join(dir, filePath),
      fileName: filePath ?? 'first.docx',
      hash: 'first',
    },
    dirtyRef: { current: true },
    saveInFlightRef: { current: false },
    saveIncompleteRef: { current: false },
    inkAnnotations: [],
    sections: readSections(first.parsed),
    sectionsDirty: [],
    pgNumDirtySections: [],
    hfVariants: EMPTY_HF_VARIANTS,
    hfVariantsDirty: [],
    sectionHfEdits: {},
    hfLinks: {},
    styleUpserts: {},
    pendingNumbering: { newDefs: [], restartNums: [] },
  }
  const noop = () => {}
  const ctx = (): FileActionContext =>
    new Proxy(state, {
      get(target, prop) {
        if (prop === 'setDoc')
          return (updater: (prev: typeof state.doc) => typeof state.doc) => {
            state.doc = updater(state.doc)
          }
        if (prop in target) return Reflect.get(target, prop)
        if (prop === 'settleFontSettings') return undefined
        if (prop === 'endManualHyphenation') return noop
        if (typeof prop === 'string' && /^(set|on)[A-Z]/.test(prop)) return noop
        return undefined
      },
    }) as unknown as FileActionContext
  /** run once, right after the next write */
  let afterWrite: (() => void) | null = null
  const write = async (target: string, data: ArrayBuffer) => {
    await writeFile(target, new Uint8Array(data))
    afterWrite?.()
    afterWrite = null
    return { ok: true, path: target }
  }
  window.desktop = {
    saveDocx: write,
    saveDocxNew: (name: string, data: ArrayBuffer) => write(join(dir, name), data),
  } as unknown as typeof window.desktop
  /** another document takes the editor's place while the next write is on its way */
  const openWhileWriting = async (name: string, path: string | null) => {
    const other = await documentOf(name)
    afterWrite = () => {
      noteDocumentSwapped()
      editor.commands.setContent(other.content)
      state.doc = { parsed: other.parsed, filePath: path, fileName: `${name}.docx`, hash: name }
    }
  }
  const texts = async (name: string) => {
    const zip = await JSZip.loadAsync(await readFile(join(dir, name)))
    const xml = await zip.file('word/document.xml')!.async('string')
    return [...xml.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1])
  }
  return { state, ctx, openWhileWriting, texts }
}

describe('a save that ends after another document was opened', () => {
  it('leaves that document its own path', async () => {
    const { state, ctx, openWhileWriting, texts } = await fixture('fixture.docx')
    await openWhileWriting('Other', '/other.docx')
    expect(await save(ctx(), false, false)).toBe(false)
    expect(state.doc).toMatchObject({ filePath: '/other.docx', fileName: 'Other.docx' })
    expect(await texts('fixture.docx')).toEqual(['First'])
  })

  it('does not lend its new file to a document that has none yet', async () => {
    const { state, ctx, openWhileWriting, texts } = await fixture(null)
    await openWhileWriting('Second', null)
    expect(await save(ctx(), false, false)).toBe(false)
    expect(state.doc.filePath).toBeNull()
    expect(await save(ctx(), false, false)).toBe(true)
    expect(await texts('first.docx')).toEqual(['First'])
    expect(await texts('Second.docx')).toEqual(['Second'])
  })
})
