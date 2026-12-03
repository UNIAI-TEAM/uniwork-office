// Historical AutoCorrect feature cases, adapted to English ordinary documents.
import { setModuleLang } from '../src/renderer/i18n/locale'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import { buildBlankDocx, parseDocx } from '@genoffice/docx-engine'
import { blocksToPmDoc } from '../src/renderer/editor/convert'
import {
  AUTOCORRECT_KEY,
  DEFAULT_REPLACE_ENTRIES,
  autocorrectLists,
  autocorrectPrefs,
  resetAutocorrectPrefs,
  setAutocorrectList,
  setAutocorrectPref,
  upsertEntry,
} from '../src/renderer/autocorrect-pref'
import {
  autoCompleteKey,
  autoCompleteMatch,
  autocorrectKey,
  changeBackFix,
  fixesKey,
  matchReplaceEntry,
  stopCorrecting,
} from '../src/renderer/editor/autocorrect'

const editors: Editor[] = []

async function createEditor() {
  const { editorExtensions } = await import('../src/renderer/editor/extensions')
  const parsed = await parseDocx(await buildBlankDocx())
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: editorExtensions,
  })
  editor.commands.setContent(blocksToPmDoc(parsed.blocks) as never)
  editor.view.dom.setAttribute('contenteditable', 'true')
  editor.storage.autocorrect.hooks = {
    bulletNumId: () => 'B9',
    numberedNumId: (numFmt, pattern, start) => `N:${numFmt}:${pattern}:${start}`,
  }
  editor.commands.focus('end')
  editors.push(editor)
  return editor
}

/** feed characters the way the browser does: through handleTextInput, plain insert when no rule fires */
function type(editor: Editor, text: string) {
  for (const ch of text) {
    const { view } = editor
    const { from, to } = view.state.selection
    const deflt = () => view.state.tr.insertText(ch, from, to)
    const handled = view.someProp('handleTextInput', (f) => f(view, from, to, ch, deflt))
    if (!handled) view.dispatch(deflt())
  }
}

function press(editor: Editor, key: string) {
  const { view } = editor
  const event = new KeyboardEvent('keydown', { key, bubbles: true })
  return view.someProp('handleKeyDown', (f) => f(view, event))
}

const enter = (editor: Editor) => press(editor, 'Enter')

/** Enter the way the editor takes it: the AutoFormat rules first, then the paragraph split */
function enterAndSplit(editor: Editor) {
  const { view } = editor
  const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
  const plugin = autocorrectKey.get(view.state)!
  if (!plugin.props.handleKeyDown!.call(plugin, view, event)) editor.commands.splitBlock()
}

const paragraphs = (editor: Editor) => {
  const out: string[] = []
  editor.state.doc.forEach((node) => out.push(node.textContent))
  return out
}

function backspace(editor: Editor) {
  const { view } = editor
  const event = new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true })
  return view.someProp('handleKeyDown', (f) => f(view, event))
}

const firstBlock = (editor: Editor) => editor.state.doc.firstChild!
const text = (editor: Editor) => editor.state.doc.textContent

beforeEach(() => {
  resetAutocorrectPrefs()
  setModuleLang('en')
})
// destroying the view clears ProseMirror's DOMObserver timer, which otherwise fires after jsdom is gone
afterEach(() => editors.splice(0).forEach((e) => e.destroy()))

describe('autocorrect: the dialog switches', () => {
  it('the master switch stops every rule', async () => {
    setAutocorrectPref('enabled', false)
    const editor = await createEditor()
    type(editor, '"a" (c) - ')
    expect(text(editor)).toBe('"a" (c) - ')
    expect(firstBlock(editor).type.name).toBe('docParagraph')
  })
  it('switches saved before the tabs existed still apply to the rules they were split into', () => {
    localStorage.setItem(AUTOCORRECT_KEY, JSON.stringify({ autoLists: false, symbols: false }))
    expect(autocorrectPrefs()).toMatchObject({
      autoBullets: false,
      autoNumbers: false,
      replaceText: false,
      fractions: false,
      smartQuotes: true,
    })
  })
  it('bulleted and numbered lists answer to their own switch', async () => {
    setAutocorrectPref('autoBullets', false)
    const editor = await createEditor()
    type(editor, '- ')
    expect(firstBlock(editor).type.name).toBe('docParagraph')
    editor.commands.undo()
    editor.commands.setContent({ type: 'doc', content: [{ type: 'docParagraph' }] })
    editor.commands.focus('end')
    type(editor, '1. ')
    expect(firstBlock(editor).type.name).toBe('docListItem')
  })
})

describe('autocorrect: replace text as you type', () => {
  it('finds the longest entry, word entries only at a delimiter after a whole word', () => {
    const entries = upsertEntry(DEFAULT_REPLACE_ENTRIES, 'teh', 'the')
    expect(matchReplaceEntry(entries, '(c', ')')).toMatchObject({ to: '\u00a9', word: false })
    expect(matchReplaceEntry(entries, '(C', ')')).toMatchObject({ to: '\u00a9' })
    expect(matchReplaceEntry(entries, '...', '.')).toBeNull()
    expect(matchReplaceEntry(entries, 'a teh', ' ')).toMatchObject({ to: 'the', word: true })
    expect(matchReplaceEntry(entries, 'Teh', ',')).toMatchObject({ to: 'The' })
    expect(matchReplaceEntry(entries, 'ateh', ' ')).toBeNull()
    expect(matchReplaceEntry(entries, 'te', 'h')).toBeNull()
  })
  it('built-in arrows, and an entry added in the dialog', async () => {
    setAutocorrectList('replace', upsertEntry(DEFAULT_REPLACE_ENTRIES, 'teh', 'the'))
    const editor = await createEditor()
    type(editor, 'a ==> b <=> c, teh end')
    expect(text(editor)).toBe('a \u21d2 b \u21d4 c, the end')
  })
  it('a deleted entry no longer fires', async () => {
    setAutocorrectList(
      'replace',
      DEFAULT_REPLACE_ENTRIES.filter(([from]) => from !== '(c)'),
    )
    const editor = await createEditor()
    type(editor, '(c) (r)')
    expect(text(editor)).toBe('(c) \u00ae')
  })
  it('Backspace puts back what was typed', async () => {
    setAutocorrectList('replace', upsertEntry(DEFAULT_REPLACE_ENTRIES, 'teh', 'the'))
    const editor = await createEditor()
    type(editor, 'teh ')
    expect(text(editor)).toBe('the ')
    backspace(editor)
    expect(text(editor)).toBe('teh ')
  })
})

describe('autocorrect: capitals', () => {
  it('two initial capitals, except the listed words', async () => {
    const editor = await createEditor()
    type(editor, 'THe PCs and IDs of OAuth at 5 MHz, USA, HEllo. ')
    expect(text(editor)).toBe('The PCs and IDs of OAuth at 5 MHz, USA, Hello. ')
  })
  it('an exception added in the dialog is left alone', async () => {
    setAutocorrectList('initialCaps', ['MYsql'])
    const editor = await createEditor()
    type(editor, 'MYsql OAuth ')
    expect(text(editor)).toBe('MYsql Oauth ')
  })
  it('names of days', async () => {
    const editor = await createEditor()
    type(editor, 'on monday, not mondays ')
    expect(text(editor)).toBe('on Monday, not mondays ')
  })
  it('a first-letter exception added in the dialog does not end a sentence', async () => {
    setAutocorrectPref('capitalize', true)
    setAutocorrectList('firstLetter', ['viz.'])
    const editor = await createEditor()
    type(editor, 'see viz. apples. pears ')
    expect(text(editor)).toBe('See viz. apples. Pears ')
  })
  it('the first word of a table cell follows its own switch, not the sentence one', async () => {
    setAutocorrectPref('capitalize', true)
    const cell = { type: 'docTableCell', content: [{ type: 'docParagraph' }] }
    const table = { type: 'docTable', content: [{ type: 'docTableRow', content: [cell] }] }
    const editor = await createEditor()
    editor.commands.setContent({ type: 'doc', content: [table, { type: 'docParagraph' }] })
    editor.commands.setTextSelection(4)
    type(editor, 'total ')
    expect(text(editor)).toBe('total ')
    setAutocorrectPref('capitalizeCells', true)
    type(editor, '. ')
    editor.commands.setContent({ type: 'doc', content: [table, { type: 'docParagraph' }] })
    editor.commands.setTextSelection(4)
    type(editor, 'total ')
    expect(text(editor)).toBe('Total ')
  })
})

describe('autocorrect: math names outside equations', () => {
  it('is off until switched on, then replaces a whole token at the space', async () => {
    const editor = await createEditor()
    type(editor, '\\alpha ')
    expect(text(editor)).toBe('\\alpha ')
    setAutocorrectPref('mathOutside', true)
    type(editor, '\\beta x<=y a <= b ')
    expect(text(editor)).toBe('\\alpha \u03b2 x<=y a \u2264 b ')
  })
})

describe('autocorrect: *bold* and _italic_', () => {
  it('is opt-in; the markers go and the words take the format', async () => {
    const editor = await createEditor()
    type(editor, '*a* ')
    expect(text(editor)).toBe('*a* ')
    setAutocorrectPref('boldItalic', true)
    type(editor, '*very bold* and _slanted_ x')
    expect(text(editor)).toBe('*a* very bold and slanted x')
    const marksOf = (word: string) => {
      const at = text(editor).indexOf(word) + 1
      return editor.state.doc
        .resolve(at + 1)
        .marks()
        .map((m) => m.type.name)
    }
    expect(marksOf('very')).toContain('bold')
    expect(marksOf('slanted')).toContain('italic')
    expect(marksOf('and')).not.toContain('bold')
    expect(marksOf('x')).not.toContain('italic')
  })
})

describe('autocorrect: on Enter', () => {
  it('--- becomes a bottom border and the caret goes to a new paragraph below', async () => {
    const editor = await createEditor()
    type(editor, '---')
    expect(enter(editor)).toBe(true)
    expect(editor.state.doc.childCount).toBe(2)
    expect(text(editor)).toBe('')
    expect(firstBlock(editor).attrs.borders).toBe('b')
    expect(JSON.parse(firstBlock(editor).attrs.borderLines as string)).toMatchObject({
      b: { val: 'single', szPt: 0.75 },
    })
    expect(editor.state.doc.child(1).attrs.borders).toBeNull()
    expect(editor.state.selection.$from.parent).toBe(editor.state.doc.child(1))
    backspace(editor)
    expect(editor.state.doc.childCount).toBe(1)
    expect(text(editor)).toBe('---')
    expect(firstBlock(editor).attrs.borders).toBeNull()
  })
  it('=== is a double line; two characters or mixed characters are text', async () => {
    const editor = await createEditor()
    type(editor, '====')
    enter(editor)
    expect(JSON.parse(firstBlock(editor).attrs.borderLines as string).b.val).toBe('double')
    editor.commands.setContent({ type: 'doc', content: [{ type: 'docParagraph' }] })
    editor.commands.focus('end')
    type(editor, '--')
    enter(editor)
    type(editor, '--=')
    enter(editor)
    expect(text(editor)).toBe('----=')
    editor.state.doc.forEach((node) => expect(node.attrs.borders).toBeNull())
  })
  it('is off when Border lines is off', async () => {
    setAutocorrectPref('borderLines', false)
    const editor = await createEditor()
    type(editor, '---')
    enter(editor)
    expect(text(editor)).toBe('---')
    expect(firstBlock(editor).attrs.borders).toBeNull()
  })
  it('+--+--+ becomes a table of that many columns, and one undo brings the line back', async () => {
    const { insertTableAt } = await import('../src/renderer/components/ribbon-tabs')
    const editor = await createEditor()
    editor.storage.autocorrect.hooks!.insertTable = (cols) => insertTableAt(editor, 1, cols, true)
    type(editor, '+--+---+-+')
    expect(enter(editor)).toBe(true)
    expect(text(editor)).toBe('')
    expect(firstBlock(editor).type.name).toBe('docTable')
    expect(firstBlock(editor).firstChild!.childCount).toBe(3)
    editor.commands.undo()
    expect(firstBlock(editor).type.name).toBe('docParagraph')
    expect(text(editor)).toBe('+--+---+-+')
  })
  it('is off when Tables is off', async () => {
    setAutocorrectPref('tables', false)
    const asked: number[] = []
    const editor = await createEditor()
    editor.storage.autocorrect.hooks!.insertTable = (cols) => asked.push(cols)
    type(editor, '+--+')
    enter(editor)
    expect(asked).toEqual([])
    expect(text(editor)).toBe('+--+')
  })
})

describe('autocorrect: indents from the keyboard', () => {
  it('leading spaces become a first-line indent on Enter, which the next paragraph keeps', async () => {
    const editor = await createEditor()
    type(editor, '    body')
    enterAndSplit(editor)
    expect(paragraphs(editor)).toEqual(['body', ''])
    expect(firstBlock(editor).attrs).toMatchObject({ indentFirstLineChars: 200 })
    expect(Number(firstBlock(editor).attrs.indentFirstLine)).toBeGreaterThan(0)
    expect(editor.state.doc.child(1).attrs.indentFirstLineChars).toBe(200)
  })
  it('one space is not an indent, and the switch turns it off', async () => {
    const editor = await createEditor()
    type(editor, ' a')
    enterAndSplit(editor)
    expect(paragraphs(editor)).toEqual([' a', ''])
    setAutocorrectPref('indentSpaces', false)
    type(editor, '    b')
    enterAndSplit(editor)
    expect(paragraphs(editor)).toEqual([' a', '    b', ''])
  })
  it('Tab at the start of a paragraph indents the first line, then the paragraph; Backspace right after takes the last one back', async () => {
    const editor = await createEditor()
    type(editor, 'body')
    editor.commands.setTextSelection(1)
    expect(press(editor, 'Tab')).toBe(true)
    expect(firstBlock(editor).attrs).toMatchObject({ indentFirstLine: 720, indentLeft: null })
    expect(text(editor)).toBe('body')
    press(editor, 'Tab')
    expect(firstBlock(editor).attrs).toMatchObject({ indentFirstLine: 720, indentLeft: 720 })
    backspace(editor)
    expect(firstBlock(editor).attrs).toMatchObject({ indentFirstLine: 720, indentLeft: null })
    expect(text(editor)).toBe('body')
  })
  it('Tab inside the text, in an empty paragraph or with the switch off is not an indent', async () => {
    const editor = await createEditor()
    const plugin = autocorrectKey.get(editor.state)!
    const tab = () =>
      plugin.props.handleKeyDown!.call(
        plugin,
        editor.view,
        new KeyboardEvent('keydown', { key: 'Tab' }),
      )
    expect(tab()).toBe(false)
    type(editor, 'body')
    expect(tab()).toBe(false)
    setAutocorrectPref('tabIndents', false)
    editor.commands.setTextSelection(1)
    expect(tab()).toBe(false)
    expect(firstBlock(editor).attrs.indentFirstLine).toBeNull()
  })
})

describe('autocorrect: built-in heading styles', () => {
  async function headingEditor() {
    const editor = await createEditor()
    const parsed = await parseDocx(await buildBlankDocx())
    editor.storage.listNumbering.styles = parsed.styles
    return editor
  }
  it('is opt-in: a short line with a blank above, Enter twice, becomes Heading 1', async () => {
    const editor = await headingEditor()
    type(editor, 'Summary')
    enterAndSplit(editor)
    enterAndSplit(editor)
    expect(firstBlock(editor).type.name).toBe('docParagraph')
    setAutocorrectPref('headingStyles', true)
    editor.commands.setContent({ type: 'doc', content: [{ type: 'docParagraph' }] })
    editor.commands.focus('end')
    type(editor, 'Summary')
    enterAndSplit(editor)
    enterAndSplit(editor)
    expect(firstBlock(editor).type.name).toBe('docHeading')
    expect(firstBlock(editor).attrs.level).toBe(1)
    expect(editor.state.doc.childCount).toBe(2)
    backspace(editor)
    expect(firstBlock(editor).type.name).toBe('docParagraph')
  })
  it('a leading tab is a level down; a sentence or a line under body text stays a paragraph', async () => {
    setAutocorrectPref('headingStyles', true)
    setAutocorrectPref('tabIndents', false)
    const editor = await headingEditor()
    type(editor, '\tDetails')
    enterAndSplit(editor)
    enterAndSplit(editor)
    expect(firstBlock(editor).type.name).toBe('docHeading')
    expect(firstBlock(editor).attrs.level).toBe(2)
    expect(firstBlock(editor).textContent).toBe('Details')
    type(editor, 'It ends with a period.')
    enterAndSplit(editor)
    enterAndSplit(editor)
    type(editor, 'A period and a space. ')
    enterAndSplit(editor)
    enterAndSplit(editor)
    type(editor, 'Body text')
    enterAndSplit(editor)
    type(editor, 'Not a heading')
    enterAndSplit(editor)
    enterAndSplit(editor)
    const kinds: string[] = []
    editor.state.doc.forEach((node) => kinds.push(node.type.name))
    expect(kinds.filter((k) => k === 'docHeading')).toHaveLength(1)
  })
})

describe('autocorrect: a list item starts like the one before', () => {
  it('takes the bold of the term up to its delimiter', async () => {
    const editor = await createEditor()
    const bold = [{ type: 'bold' }]
    editor.commands.setContent({
      type: 'doc',
      content: [
        {
          type: 'docListItem',
          attrs: { kind: 'bullet', numId: '1', ilvl: 0 },
          content: [
            { type: 'text', text: 'Term:', marks: bold },
            { type: 'text', text: ' meaning' },
          ],
        },
        { type: 'docListItem', attrs: { kind: 'bullet', numId: '1', ilvl: 0 } },
      ],
    })
    editor.commands.focus('end')
    type(editor, 'Next: more')
    const runs: string[] = []
    editor.state.doc.child(1).forEach((n) => {
      runs.push(`${n.text}${n.marks.some((m) => m.type.name === 'bold') ? '*' : ''}`)
    })
    expect(runs).toEqual(['Next:*', ' more'])
  })
  it('does nothing after a plain item or with the switch off', async () => {
    setAutocorrectPref('listStart', false)
    const editor = await createEditor()
    editor.commands.setContent({
      type: 'doc',
      content: [
        {
          type: 'docListItem',
          attrs: { kind: 'bullet', numId: '1', ilvl: 0 },
          content: [
            { type: 'text', text: 'Term:', marks: [{ type: 'bold' }] },
            { type: 'text', text: ' meaning' },
          ],
        },
        { type: 'docListItem', attrs: { kind: 'bullet', numId: '1', ilvl: 0 } },
      ],
    })
    editor.commands.focus('end')
    type(editor, 'Next')
    expect(editor.state.doc.child(1).firstChild!.marks).toHaveLength(0)
  })
})

describe('autocorrect: formatted replacements', () => {
  it('an entry kept as formatted text goes in with its formatting', async () => {
    setAutocorrectList(
      'replace',
      upsertEntry(DEFAULT_REPLACE_ENTRIES, 'sig', 'Jo Doe', '<p><strong>Jo</strong> Doe</p>'),
    )
    const editor = await createEditor()
    type(editor, 'by sig.')
    expect(text(editor)).toBe('by Jo Doe.')
    const runs: string[] = []
    firstBlock(editor).forEach((n) => {
      runs.push(`${n.text}${n.marks.some((m) => m.type.name === 'bold') ? '*' : ''}`)
    })
    expect(runs).toEqual(['by ', 'Jo*', ' Doe.'])
    backspace(editor)
    expect(text(editor)).toBe('by sig.')
  })
})

describe('autocorrect: AutoComplete tip', () => {
  it('matches four typed characters that start a longer name, at a word boundary', () => {
    const names = ['Yours truly,', 'November']
    expect(autoCompleteMatch('Dear all, your', names)).toEqual({ length: 4, name: 'Yours truly,' })
    expect(autoCompleteMatch('yours tr', names)).toEqual({ length: 8, name: 'Yours truly,' })
    expect(autoCompleteMatch('you', names)).toBeNull()
    expect(autoCompleteMatch('xyours', names)).toBeNull()
    expect(autoCompleteMatch('November', names)).toBeNull()
  })
  it('Enter puts the entry in for what was typed; Escape or the switch dismisses the tip', async () => {
    const editor = await createEditor()
    editor.storage.autocorrect.hooks!.insertAutoText = (entry) => {
      editor.view.pasteHTML(entry.html, new Event('paste') as ClipboardEvent)
    }
    editor.storage.autocorrect.hooks!.autoText = () => [
      { name: 'Yours truly,', text: 'Yours truly, Jo', html: '<p>Yours truly, <em>Jo</em></p>' },
    ]
    type(editor, 'So your')
    expect(autoCompleteKey.getState(editor.state)).toMatchObject({ text: 'Yours truly, Jo' })
    press(editor, 'Escape')
    expect(autoCompleteKey.getState(editor.state)).toBeNull()
    type(editor, 's')
    expect(enter(editor)).toBe(true)
    expect(text(editor)).toBe('So Yours truly, Jo')
    expect(editor.state.doc.childCount).toBe(1)
    setAutocorrectPref('autoComplete', false)
    type(editor, ' your')
    expect(autoCompleteKey.getState(editor.state)).toBeNull()
  })
  it('offers a month name', async () => {
    const editor = await createEditor()
    type(editor, 'in Nove')
    expect(autoCompleteKey.getState(editor.state)).toMatchObject({ text: 'November' })
    enter(editor)
    expect(text(editor)).toBe('in November')
  })
})

describe('autocorrect: the smart button keeps what was corrected', () => {
  const fixes = (editor: Editor) =>
    fixesKey.getState(editor.state)!.map((f) => [f.original, f.corrected, f.rule])
  it('remembers each correction as whole words, through later typing', async () => {
    setAutocorrectList('replace', upsertEntry(DEFAULT_REPLACE_ENTRIES, 'teh', 'the'))
    const editor = await createEditor()
    type(editor, 'THe teh (c) ok')
    expect(fixes(editor)).toEqual([
      ['THe', 'The', 'twoInitialCaps'],
      ['teh', 'the', 'replaceText'],
      ['(c)', '\u00a9', 'replaceText'],
    ])
    const marked = fixesKey.getState(editor.state)!
    expect(marked.map((f) => editor.state.doc.textBetween(f.from, f.to))).toEqual([
      'The',
      'the',
      '\u00a9',
    ])
  })
  it('forgets a correction that is typed into', async () => {
    const editor = await createEditor()
    type(editor, 'THe ')
    editor.commands.setTextSelection(3)
    type(editor, 'x')
    expect(fixes(editor)).toEqual([])
  })
  it('Change Back puts the typed text in again and drops the mark', async () => {
    const editor = await createEditor()
    type(editor, 'THe end')
    const [fix] = fixesKey.getState(editor.state)!
    editor.view.dispatch(changeBackFix(editor.state, fix))
    expect(text(editor)).toBe('THe end')
    expect(fixes(editor)).toEqual([])
  })
  it('Stop Automatically Correcting removes the entry, adds the exception, or switches the rule off', async () => {
    setAutocorrectList('replace', upsertEntry(DEFAULT_REPLACE_ENTRIES, 'teh', 'the'))
    const editor = await createEditor()
    type(editor, 'THe teh "x ')
    const [caps, entry, quote] = fixesKey.getState(editor.state)!
    stopCorrecting(caps)
    stopCorrecting(entry)
    stopCorrecting(quote)
    expect(autocorrectLists().initialCaps).toContain('THe')
    expect(autocorrectLists().replace.some(([from]) => from === 'teh')).toBe(false)
    expect(autocorrectPrefs().smartQuotes).toBe(false)
    type(editor, 'THe teh "y ')
    expect(text(editor)).toBe('The the \u201cx THe teh "y ')
  })
  it('two corrections of the same word are told apart', async () => {
    setAutocorrectList('replace', upsertEntry(DEFAULT_REPLACE_ENTRIES, 'teh', 'the'))
    const editor = await createEditor()
    type(editor, 'teh cat, teh dog ')
    const [first, second] = fixesKey.getState(editor.state)!
    expect(first.id).not.toBe(second.id)
    editor.view.dispatch(changeBackFix(editor.state, second))
    expect(text(editor)).toBe('the cat, teh dog ')
    expect(fixesKey.getState(editor.state)!.map((f) => f.id)).toEqual([first.id])
  })
  it('stopping a math name keeps its capitalized twin', async () => {
    setAutocorrectPref('mathOutside', true)
    const editor = await createEditor()
    type(editor, '\\delta ')
    stopCorrecting(fixesKey.getState(editor.state)![0])
    const names = autocorrectLists().math.map(([from]) => from)
    expect(names).not.toContain('\\delta')
    expect(names).toContain('\\Delta')
  })
})
