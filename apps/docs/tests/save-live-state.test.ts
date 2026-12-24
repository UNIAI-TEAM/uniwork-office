/** What a save takes from, and leaves of, the document the user has on screen. */
import { describe, expect, it, vi } from 'vitest'
import { createElement, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import {
  parseDocx,
  readSectionSettings,
  type HeaderFooter,
  type SectionInfo,
} from '@genoffice/docx-engine'
import { HF_COMMIT_EVENT } from '../src/renderer/editor/hf-editor'
import { editKey } from '../src/renderer/hf-sections'
import { save } from '../src/renderer/file-actions'
import { isDocDirty } from '../src/renderer/doc-dirty'
import { openInRenderer } from './helpers/save-context'

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

describe('an agent save to an explicit path', () => {
  it('tells the main process which document is open, so a new one is not taken for the last file', async () => {
    const saveDocxTo = vi.fn(async (path: string) => ({ ok: true, path }))
    window.desktop = { saveDocxTo } as unknown as typeof window.desktop
    const target = { path: '/out/B.docx', overwrite: false }

    const fresh = await openInRenderer(null)
    expect(await save(fresh.ctx, false, false, undefined, target)).toBe(true)
    expect(saveDocxTo).toHaveBeenLastCalledWith(target.path, expect.anything(), false, null)

    const opened = await openInRenderer('/in/A.docx')
    expect(await save(opened.ctx, false, false, undefined, target)).toBe(true)
    expect(saveDocxTo).toHaveBeenLastCalledWith(target.path, expect.anything(), false, '/in/A.docx')
  })
})

describe('a Save As that was written but cannot be read back', () => {
  it('shows the new file, which the next Save writes to', async () => {
    const { ctx, render, state } = await openInRenderer('/in/A.docx')
    const saveDocx = vi.fn(async (..._args: unknown[]) => ({ ok: true }))
    window.desktop = {
      saveDocxAs: async () => ({
        ok: true,
        path: '/out/B.docx',
        dataUrl: 'data:application/octet-stream;base64,AAAA',
      }),
      saveDocx,
    } as unknown as typeof window.desktop
    ctx.dirtyRef.current = true
    expect(await save(ctx, true)).toBe(false)
    expect(state.doc).toMatchObject({ filePath: '/out/B.docx', fileName: 'B.docx' })
    expect(isDocDirty(render())).toBe(true)

    expect(await save(render(), false)).toBe(true)
    expect(saveDocx).toHaveBeenCalledWith('/out/B.docx', expect.anything(), false)
  })
})

describe('a change beside the body text while the file is being written', () => {
  const written: Uint8Array[] = []
  /** save once, running `during` while the main process writes */
  const saveWhile = async (f: Awaited<ReturnType<typeof openInRenderer>>, during: () => void) => {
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
    const f = await openInRenderer('/in/A.docx')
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
    const f = await openInRenderer('/in/A.docx')
    await saveWhile(f, () => {
      f.state[dirty] = true
      f.state[key] = value
    })
    expect(f.state[key]).toBe(value)
    expect(f.ctx.saveIncompleteRef.current).toBe(true)
  })

  it('a picture watermark of the file, removed during the save, is gone after the next one', async () => {
    const f = await openInRenderer('/in/A.docx')
    const pictures = async () => (await parseDocx(written.at(-1)!)).watermarkPicture ?? null
    f.state.watermarkPicture = {
      image: { base64: PNG, mime: 'image/png', widthPx: 1, heightPx: 1 },
    }
    f.state.watermarkDirty = true
    await saveWhile(f, () => {})
    expect(await pictures()).not.toBeNull()

    // the picture now lives in the file only: removing it leaves the pending values as they are
    await saveWhile(f, () => {
      f.state.watermarkDirty = true
    })
    expect(isDocDirty(f.render())).toBe(true)
    await saveWhile(f, () => {})
    expect(await pictures()).toBeNull()
    expect(isDocDirty(f.render())).toBe(false)
  })

  it('a header still being typed is in the first file written', async () => {
    const f = await openInRenderer('/in/A.docx')
    const key = editKey(
      (f.state.sections as SectionInfo[]).at(-1)!.lastBlockIndex,
      'header',
      'default',
    )
    // the App keeps the strips in React state and hands the save what it last rendered
    const App = () => {
      const [edits, setEdits] = useState<Record<string, HeaderFooter>>({})
      f.state.sectionHfEdits = edits
      f.state.setSectionHfEdits = setEdits
      useEffect(() => {
        const commit = () => setEdits({ [key]: { text: 'Typed', pageNumber: false } })
        window.addEventListener(HF_COMMIT_EVENT, commit, { once: true })
        return () => window.removeEventListener(HF_COMMIT_EVENT, commit)
      }, [])
      return null
    }
    const root = createRoot(document.createElement('div'))
    flushSync(() => root.render(createElement(App)))
    await new Promise((resolve) => setTimeout(resolve, 20))
    try {
      await saveWhile(f, () => {})
      expect((await parseDocx(written.at(-1)!)).headerText).toBe('Typed')
      expect(f.ctx.saveIncompleteRef.current).toBe(false)
    } finally {
      root.unmount()
    }
  })
})
