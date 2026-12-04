import { act, createElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Editor } from '@tiptap/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildBlankDocx, parseDocx, saveDocx } from '@genoffice/docx-engine'
import { AutoCorrectDialog } from '../src/renderer/components/AutoCorrectDialog'
import { EquationModal } from '../src/renderer/components/EquationModal'
import { insertTableAt } from '../src/renderer/components/ribbon-tabs'
import { LocaleProvider, setModuleLang } from '../src/renderer/i18n/locale'
import {
  AUTOCORRECT_KEY,
  autocorrectLists,
  autocorrectPrefs,
  resetAutocorrectPrefs,
  setAutocorrectList,
  setAutocorrectPref,
  upsertEntry,
} from '../src/renderer/autocorrect-pref'
import { editorExtensions } from '../src/renderer/editor/extensions'
import { autoCompleteKey, autocorrectKey } from '../src/renderer/editor/autocorrect'
import {
  autoTextEntries,
  deleteAutoText,
  insertAutoText,
  saveAutoText,
  selectionClip,
  selectionSnippet,
  type AutoTextEntry,
} from '../src/renderer/editor/auto-text'
import { blocksToPmDoc, pmDocToSavePlan, type PmNode } from '../src/renderer/editor/convert'
import { setPermRegionsEnabled } from '../src/renderer/editor/perm-regions'

const editors: Editor[] = []
const roots: { root: Root; host: HTMLElement }[] = []
const textNode = (text: string) => ({ type: 'text', text })
const para = (text = '', attrs: Record<string, unknown> = {}) => ({
  type: 'docParagraph',
  attrs,
  content: text ? [textNode(text)] : [],
})
function editorWith(content: object[] = [para()]) {
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: editorExtensions,
    content: { type: 'doc', content },
  })
  editor.view.dom.setAttribute('contenteditable', 'true')
  editor.storage.autocorrect.hooks = {
    bulletNumId: vi.fn(() => 'B9'),
    numberedNumId: vi.fn(() => 'N9'),
    insertTable: (cols) => insertTableAt(editor, 1, cols, true),
    autoText: autoTextEntries,
    insertAutoText: (entry) => {
      void insertAutoText(editor, entry)
    },
  }
  editor.commands.setTextSelection(1)
  editors.push(editor)
  return editor
}
function type(editor: Editor, text: string) {
  for (const ch of text) {
    const { view } = editor
    const { from, to } = view.state.selection
    const fallback = () => view.state.tr.insertText(ch, from, to)
    const handled = view.someProp('handleTextInput', (fn) => fn(view, from, to, ch, fallback))
    if (!handled && editor.isEditable) view.dispatch(fallback())
  }
}
function press(editor: Editor, key: string) {
  return editor.view.someProp('handleKeyDown', (fn) =>
    fn(editor.view, new KeyboardEvent('keydown', { key })),
  )
}
function autoKey(editor: Editor, key: string) {
  const plugin = autocorrectKey.get(editor.state)!
  return plugin.props.handleKeyDown!.call(
    plugin,
    editor.view,
    new KeyboardEvent('keydown', { key }),
  )
}
function end(editor: Editor) {
  editor.commands.setTextSelection(editor.state.doc.content.size - 1)
}
class TestDataTransfer {
  private values = new Map<string, string>()
  setData(type: string, value: string) {
    this.values.set(type, value)
  }
  getData(type: string) {
    return this.values.get(type) ?? ''
  }
  get types() {
    return [...this.values.keys()]
  }
}
class TestClipboardEvent extends Event {
  clipboardData: TestDataTransfer | null
  constructor(type: string, init?: { clipboardData?: TestDataTransfer }) {
    super(type)
    this.clipboardData = init?.clipboardData ?? null
  }
}
beforeEach(() => {
  localStorage.clear()
  resetAutocorrectPrefs()
  setModuleLang('en')
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('desktop', { onLanguageChanged: () => () => {} })
  vi.stubGlobal('DataTransfer', TestDataTransfer)
  vi.stubGlobal('ClipboardEvent', TestClipboardEvent)
})
afterEach(async () => {
  for (const { root, host } of roots.splice(0)) {
    await act(async () => root.unmount())
    host.remove()
  }
  editors.splice(0).forEach((editor) => editor.destroy())
  vi.unstubAllGlobals()
})
async function mount(child: ReactNode) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  roots.push({ root, host })
  await act(async () =>
    root.render(createElement(LocaleProvider, { initial: 'en', children: child })),
  )
  return host
}
async function click(element: Element) {
  await act(async () => (element as HTMLElement).click())
}
async function input(element: HTMLInputElement, value: string, composing = false) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(element, value)
    element.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: composing }))
  })
}
function named(host: Element, selector: string, text: string): HTMLElement {
  const el = [...host.querySelectorAll<HTMLElement>(selector)].find(
    (node) => node.textContent?.trim() === text,
  )
  expect(el, text).toBeDefined()
  return el!
}
function checkbox(host: Element, text: string): HTMLInputElement {
  return named(host, 'label', text).querySelector('input')!
}
const emptyAutoText = {
  entries: [],
  canInsert: true,
  suggestedName: '',
  onAdd: vi.fn(),
  onInsert: vi.fn(),
  onDelete: vi.fn(),
}

describe('AutoCorrect options connected to actual consumers', () => {
  it('adds a formatted replacement in the English dialog, applies it while typing, and disables it with the master', async () => {
    const editor = editorWith()
    const host = await mount(
      createElement(AutoCorrectDialog, {
        onClose: vi.fn(),
        autoText: emptyAutoText,
        selection: { text: 'Alex Doe', html: '<p><strong>Alex</strong> Doe</p>' },
      }),
    )
    await input(named(host, 'label', 'Replace:').querySelector('input')!, 'sig')
    await click(named(host, 'button', 'Add'))
    expect(autocorrectLists().replace.find(([from]) => from === 'sig')).toEqual([
      'sig',
      'Alex Doe',
      '<p><strong>Alex</strong> Doe</p>',
    ])
    type(editor, 'sig ')
    expect(editor.state.doc.textContent).toBe('Alex Doe ')
    expect(editor.state.doc.firstChild!.firstChild!.marks.some((m) => m.type.name === 'bold')).toBe(
      true,
    )
    await click(checkbox(host, 'Automatically correct spelling and formatting as you type'))
    type(editor, 'sig ')
    expect(editor.state.doc.textContent).toBe('Alex Doe sig ')
    expect(checkbox(host, 'Replace text as you type').disabled).toBe(true)
    await click(named(host, 'button', 'Restore Defaults'))
    expect(autocorrectPrefs().enabled).toBe(true)
    expect(autocorrectLists().replace.some(([from]) => from === 'sig')).toBe(false)
  })

  it('edits the math list and recognized functions, consumed by the actual equation input', async () => {
    const host = await mount(
      createElement(AutoCorrectDialog, {
        onClose: vi.fn(),
        autoText: emptyAutoText,
        selection: null,
      }),
    )
    await click(named(host, '[role="tab"]', 'Math AutoCorrect'))
    await input(named(host, 'label', 'Replace:').querySelector('input')!, '\\RR')
    await input(named(host, 'label', 'With:').querySelector('input')!, 'R')
    await click(named(host, 'button', 'Add'))
    await click(named(host, 'button', 'Recognized Functions…'))
    const functions = host.querySelector('.ac-exceptions')!
    await input(functions.querySelector('input')!, 'erf')
    await click(named(functions, 'button', 'Add'))
    await click(named(functions, 'button', 'Close'))
    const eq = await mount(createElement(EquationModal, { editor: editorWith(), onClose: vi.fn() }))
    const latex = named(eq, 'label', 'LaTeX').querySelector('input')!
    for (const ch of 'erf(') await input(latex, latex.value + ch)
    expect(latex.value).toBe('\\operatorname{erf}(')
    await input(latex, '')
    for (const ch of '\\RR ') await input(latex, latex.value + ch)
    expect(latex.value).toBe('R ')
    await input(latex, 'sin')
    await input(latex, 'sin ', true)
    expect(latex.value).toBe('sin ')
    setAutocorrectPref('enabled', false)
    await input(latex, 'sin')
    await input(latex, 'sin ')
    expect(latex.value).toBe('sin ')
  })

  it('edits an initial-capital exception from the nested dialog', async () => {
    const host = await mount(
      createElement(AutoCorrectDialog, {
        onClose: vi.fn(),
        autoText: emptyAutoText,
        selection: null,
      }),
    )
    await click(named(host, 'button', 'Exceptions…'))
    const exceptions = host.querySelector('.ac-exceptions')!
    await click(named(exceptions, '[role="tab"]', 'INitial CAps'))
    await input(exceptions.querySelector('input')!, 'MYsql')
    await click(named(exceptions, 'button', 'Add'))
    const editor = editorWith()
    type(editor, 'MYsql THe ')
    expect(editor.state.doc.textContent).toBe('MYsql The ')
  })

  it('splits bullet and number preferences and gates hyperlink creation immediately', async () => {
    const host = await mount(
      createElement(AutoCorrectDialog, {
        onClose: vi.fn(),
        autoText: emptyAutoText,
        selection: null,
      }),
    )
    await click(named(host, '[role="tab"]', 'AutoFormat As You Type'))
    await click(checkbox(host, 'Automatic bulleted lists'))
    expect(autocorrectPrefs()).toMatchObject({ autoBullets: false, autoNumbers: true })
    await click(checkbox(host, 'Internet and network paths with hyperlinks'))
    const editor = editorWith([para('https://example.com')])
    end(editor)
    press(editor, ' ')
    expect(editor.state.doc.firstChild!.firstChild!.marks).toHaveLength(0)
    await click(checkbox(host, 'Internet and network paths with hyperlinks'))
    press(editor, ' ')
    expect(
      editor.state.doc.firstChild!.firstChild!.marks.some((mark) => mark.type.name === 'link'),
    ).toBe(true)
    const disabled = editorWith([para('https://example.com')])
    setAutocorrectPref('enabled', false)
    end(disabled)
    press(disabled, 'Enter')
    expect(disabled.state.doc.firstChild!.firstChild!.marks).toHaveLength(0)
  })
})

describe('AutoCorrect live state, protection, and persistence', () => {
  it('rejects malformed persisted entries and preserves explicit newer switches over migrated ones', () => {
    localStorage.setItem(
      AUTOCORRECT_KEY,
      JSON.stringify({ autoLists: false, autoNumbers: true, symbols: false, replaceText: true }),
    )
    expect(autocorrectPrefs()).toMatchObject({
      autoBullets: false,
      autoNumbers: true,
      fractions: false,
      replaceText: true,
    })
    localStorage.setItem(
      'aidocs.autocorrect.lists',
      JSON.stringify({ replace: [['teh', 'the'], ['bad', ''], ['', 'bad'], 9] }),
    )
    expect(autocorrectLists().replace).toEqual([['teh', 'the']])
    localStorage.setItem(AUTOCORRECT_KEY, '{')
    expect(autocorrectPrefs().enabled).toBe(true)
    localStorage.setItem('aidocs.autocorrect.lists', '{')
    expect(autocorrectLists().replace.some(([from]) => from === '(c)')).toBe(true)
  })

  it('replaces a typed line inside a table cell with a nested table and undoes it atomically', () => {
    const editor = editorWith([
      para(),
      {
        type: 'docTable',
        content: [
          {
            type: 'docTableRow',
            content: [
              {
                type: 'docTableCell',
                content: [para('+--+--+')],
              },
            ],
          },
        ],
      },
    ])
    let at = 0
    editor.state.doc.descendants((node, pos) => {
      if (node.isTextblock && node.textContent === '+--+--+') at = pos + node.nodeSize - 1
    })
    editor.commands.setTextSelection(at)
    expect(autoKey(editor, 'Enter')).toBe(true)
    expect(editor.state.doc.child(1).type.name).toBe('docTable')
    const cell = editor.state.doc.child(1).firstChild!.firstChild!
    expect(cell.content.content.some((node) => node.type.name === 'docNestedTable')).toBe(true)
    expect(cell.textContent).toBe('')
    editor.commands.undo()
    expect(editor.state.doc.child(1).textContent).toBe('+--+--+')
  })

  it.each(['enabled', 'autoComplete'] as const)(
    'dismisses a displayed tip when %s changes before Enter',
    (rule) => {
      const editor = editorWith()
      type(editor, 'Nove')
      expect(editor.view.dom.querySelector('.doc-autocomplete-tip')).not.toBeNull()
      setAutocorrectPref(rule, false)
      expect(autoCompleteKey.getState(editor.state)).toBeNull()
      expect(editor.view.dom.querySelector('.doc-autocomplete-tip')).toBeNull()
      expect(autoKey(editor, 'Enter')).toBe(false)
      expect(editor.state.doc.textContent).toBe('Nove')
    },
  )

  it('dismisses stale hints on a preference change from another window', () => {
    const editor = editorWith()
    type(editor, 'Nove')
    localStorage.setItem(AUTOCORRECT_KEY, '{"enabled":false}')
    window.dispatchEvent(new StorageEvent('storage', { key: AUTOCORRECT_KEY }))
    expect(editor.view.dom.querySelector('.doc-autocomplete-tip')).toBeNull()
  })

  it('hides correction controls on read-only and never reverses edits there', () => {
    const editor = editorWith()
    type(editor, 'THe ')
    const correction = editor.view.dom.querySelector('.doc-ac-fix')!
    correction.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    expect(document.querySelector('.ac-smart-button')).not.toBeNull()
    editor.setEditable(false)
    expect(document.querySelector('.ac-smart-button')).toBeNull()
    const before = editor.state.doc
    press(editor, 'Backspace')
    type(editor, '(c)')
    expect(editor.state.doc.eq(before)).toBe(true)
  })

  it('the smart button changes text back and records a stop-correcting exception', async () => {
    const editor = editorWith()
    type(editor, 'THe ')
    editor.view.dom
      .querySelector('.doc-ac-fix')!
      .dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    await click(document.querySelector('.ac-smart-button')!)
    await click(
      named(
        document.querySelector('.ac-smart-menu')!,
        'button',
        'Stop Automatically Correcting "THe"',
      ),
    )
    expect(editor.state.doc.textContent).toBe('THe ')
    expect(autocorrectLists().initialCaps).toContain('THe')
    type(editor, 'THe ')
    expect(editor.state.doc.textContent).toBe('THe THe ')
  })

  it('corrects allowed text while refusing locked text and numbering allocation', () => {
    setAutocorrectList('replace', [['teh', 'the']])
    const editor = editorWith([para('teh'), para('teh', { permEditable: true })])
    setPermRegionsEnabled(editor, true)
    editor.commands.setTextSelection(4)
    type(editor, ' ')
    expect(editor.state.doc.child(0).textContent).toBe('teh')
    end(editor)
    type(editor, ' ')
    expect(editor.state.doc.child(1).textContent).toBe('the ')
    const locked = editorWith([para('-')])
    setPermRegionsEnabled(locked, true)
    end(locked)
    type(locked, ' ')
    expect(locked.state.doc.textContent).toBe('-')
    expect(locked.storage.autocorrect.hooks!.bulletNumId).not.toHaveBeenCalled()
  })

  it.each(['---', '+--+--+'])(
    'a locked %s line survives a refused structural correction',
    (line) => {
      const editor = editorWith([para(line)])
      setPermRegionsEnabled(editor, true)
      end(editor)
      const before = editor.state.doc
      autoKey(editor, 'Enter')
      expect(editor.state.doc.eq(before)).toBe(true)
      expect(editor.storage.permRegions.blocked).toBeGreaterThan(0)
    },
  )

  it('typing rules ignore a multi-character insertion and active composition', () => {
    const editor = editorWith()
    const plugin = autocorrectKey.get(editor.state)!
    const textInput = (text: string) =>
      plugin.props.handleTextInput!.call(plugin, editor.view, 1, 1, text, () =>
        editor.state.tr.insertText(text),
      )
    expect(textInput('(c)')).toBe(false)
    const composing = vi.spyOn(editor.view, 'composing', 'get').mockReturnValue(true)
    expect(textInput('"')).toBe(false)
    expect(autoKey(editor, 'Enter')).toBe(false)
    composing.mockRestore()
    expect(editor.state.doc.textContent).toBe('')
  })

  it('saved replacements keep real formatting and Backspace/Undo/Redo preserve their text', async () => {
    const parsed = await parseDocx(await buildBlankDocx())
    const editor = editorWith()
    editor.commands.setContent(blocksToPmDoc(parsed.blocks) as never)
    setAutocorrectList(
      'replace',
      upsertEntry([], 'sig', 'Alex Doe', '<p><strong>Alex</strong> Doe</p>'),
    )
    type(editor, 'sig ')
    const plan = pmDocToSavePlan(editor.getJSON() as PmNode, parsed.blocks)
    const again = await parseDocx(await saveDocx(parsed, plan.saveBlocks))
    const reopened = editorWith()
    reopened.commands.setContent(blocksToPmDoc(again.blocks) as never)
    expect(reopened.state.doc.textContent).toBe('Alex Doe ')
    expect(
      reopened.state.doc.firstChild!.firstChild!.marks.some((mark) => mark.type.name === 'bold'),
    ).toBe(true)
    press(editor, 'Backspace')
    expect(editor.state.doc.textContent).toBe('sig ')
    editor.commands.undo()
    expect(editor.state.doc.textContent).toBe('Alex Doe ')
    editor.commands.redo()
    expect(editor.state.doc.textContent).toBe('sig ')
  })
})

describe('AutoText local list and guarded paste consumer', () => {
  it('routes a formatted inline completion through the same paste pipeline as the dialog and clears a deleted entry tip', () => {
    const source = editorWith([
      {
        type: 'docParagraph',
        content: [{ type: 'text', text: 'Alex', marks: [{ type: 'bold' }] }],
      },
    ])
    source.commands.setTextSelection({ from: 1, to: 5 })
    expect(selectionClip(source)?.text).toBe('Alex')
    saveAutoText(source, 'Signature')
    const editor = editorWith()
    const paste = vi.spyOn(editor.view, 'pasteHTML')
    type(editor, 'By Sign')
    autoKey(editor, 'Enter')
    expect(paste).toHaveBeenCalledOnce()
    expect(editor.state.doc.textContent).toBe('By Alex')
    expect(editor.state.doc.childCount).toBe(1)
    expect(
      editor.state.doc.firstChild!.lastChild!.marks.some((mark) => mark.type.name === 'bold'),
    ).toBe(true)
    type(editor, ' Sign')
    expect(autoCompleteKey.getState(editor.state)?.entry).toBeDefined()
    deleteAutoText('Signature')
    expect(autoCompleteKey.getState(editor.state)).toBeNull()
  })

  it('captures formatted selection, inserts multiple paragraphs in one undo, and deletes the saved entry', async () => {
    const source = editorWith([para('Kind regards'), para('Alex Doe')])
    source.commands.setTextSelection({ from: 1, to: source.state.doc.content.size - 1 })
    expect(selectionClip(source)).toBeNull()
    expect(selectionSnippet(source)).toContain('Kind regards')
    expect(saveAutoText(source, 'Signature')).toBe(true)
    const [entry] = autoTextEntries()
    expect(entry.text).toBe('Kind regards\n\nAlex Doe')
    const editor = editorWith()
    type(editor, 'Sign')
    expect(autoCompleteKey.getState(editor.state)?.entry?.name).toBe('Signature')
    expect(autoKey(editor, 'Enter')).toBe(true)
    await Promise.resolve()
    expect(editor.state.doc.textContent).toBe('Kind regardsAlex Doe')
    expect(editor.state.doc.childCount).toBe(2)
    editor.commands.undo()
    expect(editor.state.doc.textContent).toBe('Sign')
    deleteAutoText('Signature')
    expect(autoTextEntries()).toEqual([])
  })

  it('keeps the typed prefix when an inline permission region rejects a block AutoText paste', async () => {
    const entry: AutoTextEntry = {
      name: 'Signature',
      text: 'Regards\n\nAlex',
      html: '<p>Regards</p><p>Alex</p>',
    }
    const editor = editorWith([
      {
        type: 'docParagraph',
        content: [
          textNode('Locked '),
          { type: 'docPermBoundary', attrs: { side: 'start', id: '1' } },
          textNode('Sign'),
          { type: 'docPermBoundary', attrs: { side: 'end', id: '1' } },
          textNode(' tail'),
        ],
      },
    ])
    editor.storage.autocorrect.hooks!.autoText = () => [entry]
    setPermRegionsEnabled(editor, true)
    editor.commands.setTextSelection(13)
    type(editor, 'a')
    const before = editor.state.doc
    expect(autoCompleteKey.getState(editor.state)?.entry).toEqual(entry)
    autoKey(editor, 'Enter')
    await Promise.resolve()
    expect(editor.state.doc.eq(before)).toBe(true)
    expect(editor.storage.permRegions.blocked).toBeGreaterThan(0)
  })

  it('AutoText cannot insert in a read-only editor, and its dialog disables insertion', async () => {
    const entry: AutoTextEntry = { name: 'Signature', text: 'Alex', html: '<p>Alex</p>' }
    const editor = editorWith([para('Keep')])
    editor.setEditable(false)
    expect(await insertAutoText(editor, entry)).toBe(false)
    expect(editor.state.doc.textContent).toBe('Keep')
    const insert = vi.fn()
    const host = await mount(
      createElement(AutoCorrectDialog, {
        onClose: vi.fn(),
        selection: null,
        autoText: { ...emptyAutoText, entries: [entry], canInsert: false, onInsert: insert },
      }),
    )
    await click(named(host, '[role="tab"]', 'AutoText'))
    const option = named(host, '[role="option"]', 'Signature')
    await click(option)
    expect((named(host, 'button', 'Insert') as HTMLButtonElement).disabled).toBe(true)
    await act(async () => {
      option.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    })
    expect(insert).not.toHaveBeenCalled()
  })
})
