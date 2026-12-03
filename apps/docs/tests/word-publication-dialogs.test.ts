import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  buildBlankDocx,
  listStylesXml,
  readDocxStylesXml,
  writeDocxStyles,
  type StyleUpsert,
} from '@genoffice/docx-engine'
import { StyleOrganizerDialog } from '../src/renderer/components/StyleOrganizerDialog'
import { FieldDialog } from '../src/renderer/components/FieldDialog'
import { LocaleProvider, setModuleLang } from '../src/renderer/i18n/locale'
import { resetCapabilitiesForTest } from '../src/renderer/capabilities'

Object.assign(window, { desktop: { onLanguageChanged: () => () => undefined } })
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const roots: Array<{ root: Root; host: HTMLElement }> = []
function render(children: React.ReactNode) {
  setModuleLang('en')
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push({ root, host })
  act(() => root.render(createElement(LocaleProvider, { initial: 'en', children })))
  return host
}
const buttons = (host: HTMLElement, text: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent === text)!
const click = (host: HTMLElement, text: string) => act(() => buttons(host, text).click())
function select(element: HTMLSelectElement, value: string) {
  act(() => {
    element.value = value
    element.dispatchEvent(new Event('change', { bubbles: true }))
  })
}
afterEach(() => {
  for (const { root, host } of roots.splice(0)) {
    act(() => root.unmount())
    host.remove()
  }
  vi.restoreAllMocks()
  localStorage.clear()
  resetCapabilitiesForTest()
})

describe('reachable publication dialogs in English', () => {
  it('edits actual field switches, supports undo/cancel, and submits the selected format', () => {
    const submit = vi.fn()
    const close = vi.fn()
    const host = render(
      createElement(FieldDialog, { instr: 'PAGE', onSubmit: submit, onClose: close }),
    )
    act(() => host.querySelector<HTMLButtonElement>('button[name="options"]')!.click())
    const options = host.querySelector<HTMLElement>('.field-options-dialog')!
    select(options.querySelector('select[name="format"]')!, '\\* ROMAN')
    act(() => options.querySelector<HTMLButtonElement>('button[name="add"]')!.click())
    expect(options.querySelector<HTMLInputElement>('input[name="optionsCode"]')!.value).toContain(
      'ROMAN',
    )
    act(() => options.querySelector<HTMLButtonElement>('button[name="undo"]')!.click())
    expect(options.querySelector<HTMLInputElement>('input[name="optionsCode"]')!.value).toBe('PAGE')
    act(() => options.querySelector<HTMLButtonElement>('button[name="add"]')!.click())
    click(options, 'OK')
    click(host.querySelector<HTMLElement>('.field-dialog')!, 'OK')
    expect(submit).toHaveBeenCalledWith('PAGE \\* ROMAN')
    expect(close).toHaveBeenCalledOnce()
    const cancelSubmit = vi.fn()
    const cancelled = render(
      createElement(FieldDialog, { instr: 'DATE', onSubmit: cancelSubmit, onClose: vi.fn() }),
    )
    click(cancelled, 'Cancel')
    expect(cancelSubmit).not.toHaveBeenCalled()
  })

  it('copies a template style and its parent, saves the result, and leaves the selected template intact', async () => {
    const blank = await buildBlankDocx()
    const source = await writeDocxStyles(blank, [
      { styleId: 'LetterBase', name: 'Letter Base', rPr: { font: 'Georgia', sizeHalfPoints: 26 } },
      { styleId: 'LetterTitle', name: 'Letter Title', basedOn: 'LetterBase', rPr: { bold: true } },
    ])
    const dir = await mkdtemp(join(tmpdir(), 'word-style-dialog-'))
    const sourcePath = join(dir, 'Source.docx')
    await writeFile(sourcePath, source)
    let edits: Record<string, StyleUpsert> = {}
    function Harness() {
      const [pending, setPending] = useState(edits)
      return createElement(StyleOrganizerDialog, {
        docName: 'Publication.docx',
        docBytes: blank,
        pending,
        onUpsert: (up) => {
          edits = { ...edits, [up.styleId]: up }
          setPending(edits)
          return null
        },
        onDelete: vi.fn(),
        onNotice: vi.fn(),
        onClose: vi.fn(),
      })
    }
    const host = render(createElement(Harness))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    const file = new File([source.slice().buffer as ArrayBuffer], 'Source.docx')
    Object.defineProperty(file, 'arrayBuffer', { value: async () => source.slice().buffer })
    const input = host.querySelector<HTMLInputElement>('input[type="file"]')!
    await act(async () => {
      Object.defineProperty(input, 'files', { configurable: true, value: [file] })
      input.dispatchEvent(new Event('change', { bubbles: true }))
      await new Promise((resolve) => setTimeout(resolve, 30))
    })
    const lists = host.querySelectorAll<HTMLSelectElement>('.style-organizer-columns select')
    select(lists[1], 'LetterTitle')
    click(host, '← Copy')
    expect(Object.keys(edits)).toEqual(['LetterBase', 'LetterTitle'])
    const outputPath = join(dir, 'Publication.docx')
    await writeFile(outputPath, await writeDocxStyles(blank, Object.values(edits)))
    const saved = listStylesXml(await readDocxStylesXml(new Uint8Array(await readFile(outputPath))))
    expect(saved.find((s) => s.styleId === 'LetterTitle')?.basedOn).toBe('LetterBase')
    expect(saved.find((s) => s.styleId === 'LetterBase')?.xml).toContain('Georgia')
    expect(new Uint8Array(await readFile(sourcePath))).toEqual(source)
    select(host.querySelector<HTMLSelectElement>('select[aria-label="Style Sets"]')!, 'modern')
    click(host, 'OK')
    expect(edits.Normal.sourceXml).toContain('w:style')
  })
})
