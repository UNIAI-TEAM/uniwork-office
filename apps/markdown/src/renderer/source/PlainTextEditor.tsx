import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { Annotation, Compartment, EditorState, Prec } from '@codemirror/state'
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
  drawSelection,
  dropCursor,
  rectangularSelection,
  crosshairCursor,
  highlightSpecialChars,
  highlightActiveLineGutter,
} from '@codemirror/view'
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  redo,
  redoDepth,
  undo,
  undoDepth,
} from '@codemirror/commands'
import {
  HighlightStyle,
  bracketMatching,
  indentOnInput,
  syntaxHighlighting,
} from '@codemirror/language'
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import { json } from '@codemirror/lang-json'
import { tags } from '@lezer/highlight'
import type { FindTarget } from '@genoffice/ui'
import type { TextMode } from '../../shared/text-mode'
import { buildFindTarget, findHighlight } from './plain-find'
import { markdownShortcutCommand } from '../shortcuts'

/** Marks the load dispatch so replacing the buffer is not read back as a user edit */
const Loaded = Annotation.define<boolean>()

export interface PlainTextEditorHandle {
  /** replace the buffer without marking the document dirty (the initial file load) */
  setDoc(text: string): void
  focus(): void
  undo(): boolean
  redo(): boolean
  canUndo(): boolean
  canRedo(): boolean
  findTarget(): FindTarget | null
}

interface Props {
  initialText: string
  mode: Extract<TextMode, 'plain' | 'json'>
  onChange: (text: string) => void
  className?: string
  spellcheck: boolean
  /** view-only: the text can be read, selected and searched but no input, paste or undo changes it */
  readOnly?: boolean
}

function readOnlyExtensions(readOnly: boolean) {
  return readOnly ? [EditorState.readOnly.of(true), EditorView.editable.of(false)] : []
}

/** Colors come from the app's own tokens so the source view follows the light/dark theme */
const highlight = HighlightStyle.define([
  { tag: tags.propertyName, color: 'var(--accent)' },
  { tag: tags.string, color: 'var(--success)' },
  { tag: tags.number, color: 'var(--danger)' },
  { tag: tags.bool, color: 'var(--danger)' },
  { tag: tags.null, color: 'var(--text-muted)' },
  { tag: tags.bracket, color: 'var(--text-muted)' },
  { tag: tags.punctuation, color: 'var(--text-muted)' },
  { tag: tags.invalid, color: 'var(--danger)' },
])

const theme = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'var(--surface)', color: 'var(--text)' },
  '.cm-scroller': {
    fontFamily: "'SF Mono', Menlo, Consolas, 'Noto Sans Mono', 'Liberation Mono', monospace",
    fontSize: '13px',
    lineHeight: '1.6',
  },
  '.cm-content': { caretColor: 'var(--text)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--text)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground':
    { backgroundColor: 'var(--accent-soft)' },
  '.cm-activeLine': { backgroundColor: 'var(--hover)' },
  '.cm-gutters': {
    backgroundColor: 'var(--surface)',
    color: 'var(--text-muted)',
    borderRight: '1px solid var(--border)',
  },
  '.cm-activeLineGutter': { backgroundColor: 'var(--hover)' },
})

/**
 * Undo and redo from the markdown shortcut table: Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z (the Cmd forms on
 * macOS). CodeMirror's stock history keymap binds Ctrl-Shift-z on Linux only and leaves Cmd+Y
 * unbound, so the source view lacked the Ctrl+Shift+Z redo the editor has. The shared matcher
 * skips IME composition and compares the letter case-insensitively.
 */
const historyKeys = Prec.highest(
  EditorView.domEventHandlers({
    keydown(event, view) {
      if (view.composing) return false
      const command = markdownShortcutCommand(event)
      if (command !== 'undo' && command !== 'redo') return false
      event.preventDefault()
      if (command === 'undo') undo(view)
      else redo(view)
      return true
    },
  }),
)

const historyCompartment = new Compartment()

function extensionsFor(mode: Props['mode']) {
  return [
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightSpecialChars(),
    historyCompartment.of(history()),
    historyKeys,
    drawSelection(),
    dropCursor(),
    indentOnInput(),
    syntaxHighlighting(highlight),
    bracketMatching(),
    closeBrackets(),
    rectangularSelection(),
    crosshairCursor(),
    highlightActiveLine(),
    keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
    // JSON gets its own grammar; plain text gets none, so there is nothing to
    // mistake ordinary prose for code
    ...(mode === 'json' ? [json()] : []),
    findHighlight,
    theme,
    EditorView.lineWrapping,
  ]
}

export const PlainTextEditor = forwardRef<PlainTextEditorHandle, Props>(function PlainTextEditor(
  { initialText, mode, onChange, className, spellcheck, readOnly = false },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const spellRef = useRef<Compartment | null>(null)
  const readOnlyRef = useRef<Compartment | null>(null)
  const readOnlyNow = useRef(readOnly)
  readOnlyNow.current = readOnly
  const findTargetRef = useRef<FindTarget | null>(null)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const listeners = new Set<() => void>()
    // spellcheck is a live preference, so it lives in a compartment rather
    // than in the extension set that identifies this editor
    const spellCompartment = new Compartment()
    const readOnlyCompartment = new Compartment()
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: initialText,
        extensions: [
          ...extensionsFor(mode),
          spellCompartment.of(EditorView.contentAttributes.of({ spellcheck: String(spellcheck) })),
          readOnlyCompartment.of(readOnlyExtensions(readOnlyNow.current)),
          EditorView.updateListener.of((update) => {
            if (!update.docChanged) return
            // Find follows every document change, including a clean disk reload.
            if (update.transactions.some((tr) => tr.docChanged && !tr.annotation(Loaded))) {
              onChangeRef.current(view.state.doc.toString())
            }
            for (const listener of listeners) listener()
          }),
        ],
      }),
    })
    viewRef.current = view
    spellRef.current = spellCompartment
    readOnlyRef.current = readOnlyCompartment
    findTargetRef.current = buildFindTarget(view, (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    })
    return () => {
      view.destroy()
      viewRef.current = null
      spellRef.current = null
      readOnlyRef.current = null
      findTargetRef.current = null
    }
    // the buffer is seeded once; later external replacements go through setDoc
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode])

  useEffect(() => {
    const view = viewRef.current
    const compartment = spellRef.current
    if (!view || !compartment) return
    view.dispatch({
      effects: compartment.reconfigure(
        EditorView.contentAttributes.of({ spellcheck: String(spellcheck) }),
      ),
    })
  }, [spellcheck])

  useEffect(() => {
    const view = viewRef.current
    const compartment = readOnlyRef.current
    if (!view || !compartment) return
    view.dispatch({ effects: compartment.reconfigure(readOnlyExtensions(readOnly)) })
  }, [readOnly])

  useImperativeHandle(ref, () => ({
    setDoc(text) {
      const view = viewRef.current
      if (!view || view.state.doc.toString() === text) return
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: text },
        annotations: Loaded.of(true),
        // The older undo steps go: mapped through a full replacement, undoing one would
        // insert its old text beside the new.
        effects: historyCompartment.reconfigure([]),
      })
      view.dispatch({ effects: historyCompartment.reconfigure(history()) })
    },
    focus: () => viewRef.current?.focus(),
    undo: () => (viewRef.current ? undo(viewRef.current) : false),
    redo: () => (viewRef.current ? redo(viewRef.current) : false),
    canUndo: () => (viewRef.current ? undoDepth(viewRef.current.state) > 0 : false),
    canRedo: () => (viewRef.current ? redoDepth(viewRef.current.state) > 0 : false),
    findTarget: () => findTargetRef.current,
  }))

  return <div ref={hostRef} className={className} />
})
