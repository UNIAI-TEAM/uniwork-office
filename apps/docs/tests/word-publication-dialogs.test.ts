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

// The Organizer reads the styles again after every edit. A read still running when
// the file ends loses jsdom's globals halfway and fails the run as an unhandled error.
const reads = vi.hoisted((): Promise<unknown>[] => [])
vi.mock('@genoffice/docx-engine', async (importOriginal) => {
  const engine = await importOriginal<typeof import('@genoffice/docx-engine')>()
  return {
    ...engine,
    readDocxStylesXml: (...args: Parameters<typeof engine.readDocxStylesXml>) => {
      const read = engine.readDocxStylesXml(...args)
      reads.push(read)
      return read
    },
  }
})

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
afterEach(async () => {
  for (const { root, host } of roots.splice(0)) {
    act(() => root.unmount())
    host.remove()
  }
  await Promise.allSettled(reads.splice(0))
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

  it('names the current document styles in the Organizer, and cancels only the naming step', async () => {
    const blank = await buildBlankDocx()
    const notice = vi.fn()
    const close = vi.fn()
    const upsert = vi.fn()
    const host = render(
      createElement(StyleOrganizerDialog, {
        docName: 'Publication.docx',
        docBytes: blank,
        pending: {},
        onUpsert: upsert,
        onDelete: vi.fn(),
        onNotice: notice,
        onClose: close,
      }),
    )
    const trigger = () => buttons(host, 'Save as a New Style Set…')
    await vi.waitFor(() => expect(trigger().disabled).toBe(false))
    act(() => trigger().click())
    const name = host.querySelector<HTMLInputElement>('form input')!
    expect(document.activeElement).toBe(name)
    expect(host.querySelector<HTMLButtonElement>('button[type=submit]')!.disabled).toBe(true)
    act(() => name.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    expect(document.activeElement).toBe(trigger())
    expect(close).not.toHaveBeenCalled()
    act(() => trigger().click())
    const input = host.querySelector<HTMLInputElement>('form input')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        input,
        '  Editorial  ',
      )
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    click(host, 'OK')
    expect([...host.querySelectorAll('option')].find((o) => o.text === 'Editorial')?.value).toMatch(
      /^custom:/,
    )
    expect(JSON.parse(localStorage.getItem('uniwork.docs.styleSets')!)[0]).toMatchObject({
      name: 'Editorial',
      xml: expect.stringContaining('w:style'),
    })
    expect(notice).toHaveBeenCalledOnce()
    expect(upsert).not.toHaveBeenCalled()
    expect(close).not.toHaveBeenCalled()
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
    await vi.waitFor(() => expect(buttons(host, 'Save as a New Style Set…').disabled).toBe(false))
    const file = new File([source.slice().buffer as ArrayBuffer], 'Source.docx')
    Object.defineProperty(file, 'arrayBuffer', { value: async () => source.slice().buffer })
    const input = host.querySelector<HTMLInputElement>('input[type="file"]')!
    await act(async () => {
      Object.defineProperty(input, 'files', { configurable: true, value: [file] })
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await vi.waitFor(() => {
      expect(host.querySelector('option[value="LetterTitle"]')).not.toBeNull()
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
