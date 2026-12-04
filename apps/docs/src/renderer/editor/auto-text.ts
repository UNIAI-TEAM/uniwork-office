import type { Editor } from '@tiptap/core'
import { pastePayload } from './paste-actions'
import { notifyAutocorrectChanged } from '../autocorrect-pref'
import { docxAutoTextEntries, docxAutoTextBody, parseDocx } from '@genoffice/docx-engine'
import { Slice } from '@tiptap/pm/model'
import { closeHistory } from '@tiptap/pm/history'
import {
  nextNoteId,
  customLevelFromNumberingLevel,
  type Block,
  type NoteInfo,
  type ParaFormat,
  type Run,
} from '@genoffice/docx-engine'
import { renumber } from '../ai/note-ops'
import { withAutoTextPaste } from './autotext-paste'
import { currentDocGeneration } from '../file-actions'
import { blocksToPmDoc, pmDocOptions } from './convert'
import { createCustomListDef, type NumberingContext } from '../numbering-actions'
import type { PendingNumbering } from '../doc-state'

const KEY = 'aidocs.autoText'

/** a piece of the document kept under a name, to insert again: formatting and all */
export interface AutoTextEntry {
  name: string
  /** the saved selection as the clipboard would carry it, so it goes back in as a paste does */
  html: string
  text: string
  /** Building block stored in the open document, kept distinct from local entries. */
  from?: 'document'
}

const isEntry = (value: unknown): value is AutoTextEntry =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as AutoTextEntry).name === 'string' &&
  typeof (value as AutoTextEntry).html === 'string' &&
  typeof (value as AutoTextEntry).text === 'string'

/** the saved entries, by name */
export function autoTextEntries(): AutoTextEntry[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(parsed)
      ? parsed.filter(isEntry).map(({ name, html, text }) => ({ name, html, text }))
      : []
  } catch {
    return []
  }
}

function store(entries: AutoTextEntry[]): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(entries))
    notifyAutocorrectChanged()
    return true
  } catch {
    return false
  }
}

/** the start of the selection: what a new entry is called unless renamed ('' with no selection) */
export function selectionSnippet(editor: Editor): string {
  const { from, to } = editor.state.selection
  return editor.state.doc.textBetween(from, to, ' ').trim().slice(0, 32)
}

/** the selection as text and clipboard HTML, when it stays inside one paragraph */
export function selectionClip(editor: Editor): { text: string; html: string } | null {
  const { selection, doc } = editor.state
  if (selection.empty || !selection.$from.sameParent(selection.$to)) return null
  if (!selection.$from.parent.isTextblock) return null
  return {
    text: doc.textBetween(selection.from, selection.to, ' '),
    html: editor.view.serializeForClipboard(selection.content()).dom.innerHTML,
  }
}

/** Keep the selection under `name`, replacing an entry of that name. False when nothing is selected. */
export function saveAutoText(editor: Editor, name: string): boolean {
  const { selection, doc } = editor.state
  const title = name.trim()
  if (selection.empty || !title) return false
  const entry: AutoTextEntry = {
    name: title,
    html: editor.view.serializeForClipboard(selection.content()).dom.innerHTML,
    text: doc.textBetween(selection.from, selection.to, '\n\n'),
  }
  const others = autoTextEntries().filter((e) => e.name !== title)
  return store([...others, entry].sort((a, b) => a.name.localeCompare(b.name)))
}

export function deleteAutoText(name: string): void {
  store(autoTextEntries().filter((e) => e.name !== name))
}

/** Put an entry in at the selection, the way pasting it would */
export function insertAutoText(editor: Editor, entry: AutoTextEntry): Promise<boolean> {
  return pastePayload(editor, { html: entry.html, text: entry.text, image: null })
}

/** Discover the document's own building blocks without changing its package. */
export async function documentAutoText(bytes: Uint8Array): Promise<AutoTextEntry[]> {
  try {
    return (await docxAutoTextEntries(bytes)).map((entry) => ({
      ...entry,
      html: '',
      from: 'document',
    }))
  } catch {
    return []
  }
}

/** A different document may use the same style name with different formatting. */
function portableFormatting(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(portableFormatting)
  if (!value || typeof value !== 'object') return value
  const item = value as Record<string, unknown>
  const out = Object.fromEntries(
    Object.entries(item)
      .filter(([key]) => key !== 'effective')
      .map(([key, val]) => [key, portableFormatting(val)]),
  )
  const effective = item.effective
  if (!effective || typeof effective !== 'object') return out
  if (typeof item.text === 'string') {
    const eff = effective as NonNullable<Run['effective']>
    Object.assign(out, {
      bold: eff.bold,
      italic: eff.italic,
      underline: eff.underline,
      strike: eff.strike,
      sizeHalfPoints: eff.sizeHalfPoints,
      color: eff.color,
      caps: eff.caps,
      font: eff.fonts.eastAsia ?? eff.fonts.ascii,
      fontAscii: eff.fonts.ascii,
      fontCs: eff.fonts.cs,
      eastAsiaFont: eff.fonts.eastAsia,
      charSpacingTwips: eff.charSpacingTwips,
      kernHalfPoints: eff.kernHalfPoints,
      vertAlign: eff.vertAlign,
      shading: eff.shading,
      styleId: undefined,
      rawRPr: undefined,
      themeRFonts: undefined,
      themeColor: undefined,
    })
  } else {
    const eff = effective as NonNullable<ParaFormat['effective']>
    Object.assign(out, {
      align: eff.align,
      bidi: eff.bidi,
      indentLeft: eff.indent.left,
      indentRight: eff.indent.right,
      indentFirstLine: eff.indent.firstLine,
      spaceBefore: eff.spacing.before,
      spaceAfter: eff.spacing.after,
      spaceBeforeAuto: eff.spacing.beforeAuto,
      spaceAfterAuto: eff.spacing.afterAuto,
      lineSpacing: eff.spacing.line?.raw,
      lineRule: eff.spacing.line?.rule,
      keepNext: eff.keepNext,
      keepLines: eff.keepLines,
      widowControl: eff.widowControl,
      contextualSpacing: eff.contextualSpacing,
      pageBreakBefore: eff.pageBreakBefore,
      tabStops: eff.tabStops,
      shadingFill: eff.shading,
    })
  }
  return out
}

/** Insert a glossary entry using the existing clipboard and permission pipeline. */
export interface AutoTextNotes {
  list(kind: 'footnote' | 'endnote'): NoteInfo[]
  add(kind: 'footnote' | 'endnote', notes: NoteInfo[]): void
}

export async function insertDocumentAutoText(
  editor: Editor,
  bytes: Uint8Array,
  name: string,
  notes?: AutoTextNotes,
  numbering?: NumberingContext,
): Promise<boolean> {
  if (editor.isDestroyed || !editor.isEditable) return false
  const generation = currentDocGeneration()
  const doc = editor.state.doc
  const selection = editor.state.selection
  try {
    const body = await docxAutoTextBody(bytes, name)
    if (!body) return false
    const parsed = await parseDocx(body.bytes)
    if (
      editor.isDestroyed ||
      !editor.isEditable ||
      currentDocGeneration() !== generation ||
      editor.state.doc !== doc ||
      !editor.state.selection.eq(selection)
    )
      return false
    const blocks = (portableFormatting(parsed.blocks) as Block[]).map((block) => ({
      ...block,
      styleId: undefined,
    }))
    const content = blocksToPmDoc(blocks, undefined, pmDocOptions(parsed))
    // Allocate into a private copy. A refused paste must not leave pending list definitions.
    let pendingNumbering = numbering?.pendingNumbering
    const numIdFloorRef = { current: numbering?.numIdFloorRef.current ?? 2 }
    const stagedNumbering = numbering && {
      ...numbering,
      editor: null,
      linkStyle: undefined,
      numIdFloorRef,
      setPendingNumbering: (update: (pending: PendingNumbering) => PendingNumbering) => {
        pendingNumbering = update(pendingNumbering!)
      },
    }
    const listIds = new Map<string, string>()
    let missingNumbering = false
    const remapLists = (node: typeof content): void => {
      // Formatting is materialized above; donor styles must not resolve against the destination.
      if (node.attrs?.styleId) node.attrs.styleId = null
      if (node.type === 'docListItem' && node.attrs?.numId) {
        const sourceId = String(node.attrs.numId)
        const definition = parsed.numbering.get(sourceId)
        let id = listIds.get(sourceId)
        if (!id && definition && stagedNumbering) {
          const levels = Array.from(
            { length: Math.max(...Object.keys(definition.levels).map(Number)) + 1 },
            (_, level) => {
              const source = definition.levels[level] ?? definition.levels[0]
              if (!source || source.picBulletId !== undefined || source.picBulletSrc) return null
              const copy = customLevelFromNumberingLevel(source)
              copy.start = definition.startOverrides[level] ?? copy.start
              delete copy.pStyle
              return copy
            },
          )
          if (levels.length && levels.every((level) => level !== null)) {
            id = createCustomListDef(stagedNumbering, levels) ?? undefined
            if (id) listIds.set(sourceId, id)
          }
        }
        if (id) node.attrs.numId = id
        else missingNumbering = true
      }
      node.content?.forEach(remapLists)
    }
    remapLists(content)
    const copied = { footnote: [] as NoteInfo[], endnote: [] as NoteInfo[] }
    const ids = { footnote: new Map<string, string>(), endnote: new Map<string, string>() }
    const references = new Map<string, Record<string, unknown>>()
    let missingNote = false
    const remapNotes = (node: typeof content): void => {
      if (node.type === 'docNoteRef') {
        const kind = node.attrs?.kind === 'endnote' ? 'endnote' : 'footnote'
        const oldId = String(node.attrs?.id)
        const source = (kind === 'endnote' ? parsed.endnotes : parsed.footnotes).find(
          (note) => note.id === oldId,
        )
        if (!notes || !source) {
          missingNote = true
          return
        }
        let id = ids[kind].get(oldId)
        if (!id) {
          id = nextNoteId([...notes.list(kind), ...copied[kind]])
          ids[kind].set(oldId, id)
          copied[kind].push({
            id,
            text: source.text,
            richParas: source.richParas,
            noRefMark: source.noRefMark,
            created: true,
          })
        }
        node.attrs = { ...node.attrs, id }
        references.set(`${kind}:${id}`, node.attrs)
      }
      node.content?.forEach(remapNotes)
    }
    remapNotes(content)
    // A clipboard cannot transfer these package-bound objects faithfully yet.
    // Refuse the whole insertion instead of dropping part of the building block.
    const unsupported = (node: typeof content): boolean =>
      (node.type === 'docProtected' && node.attrs?.blockType !== 'image') ||
      (node.content?.some(unsupported) ?? false)
    if (missingNumbering || missingNote || unsupported(content)) return false
    const fragment = editor.schema.nodeFromJSON(content)
    const open =
      body.inline && fragment.childCount === 1 && fragment.firstChild!.type.name === 'docParagraph'
        ? 1
        : 0
    const html = editor.view.serializeForClipboard(new Slice(fragment.content, open, open)).dom
      .innerHTML
    const blocked = editor.storage.permRegions?.blocked ?? 0
    editor.view.dispatch(closeHistory(editor.state.tr))
    const pasted = await withAutoTextPaste(
      references,
      () =>
        pastePayload(
          editor,
          { html, text: fragment.textContent, image: null },
          'source',
          generation,
        ),
      new Set(listIds.values()),
    )
    if (
      !pasted ||
      editor.state.doc === doc ||
      (editor.storage.permRegions?.blocked ?? 0) !== blocked
    )
      return false
    // Commit notes only after the ordinary paste passed the permission guard.
    if (numbering && pendingNumbering && listIds.size) {
      const added = pendingNumbering.newDefs.slice(numbering.pendingNumbering.newDefs.length)
      numbering.setPendingNumbering((current) => ({
        ...current,
        newDefs: [...current.newDefs, ...added],
      }))
      numbering.numIdFloorRef.current = Math.max(
        numbering.numIdFloorRef.current,
        numIdFloorRef.current,
      )
      const definitions = new Map(editor.storage.listNumbering.defs)
      for (const [sourceId, numId] of listIds) {
        definitions.set(numId, {
          ...parsed.numbering.get(sourceId)!,
          numId,
          abstractNumId: `pending-${numId}`,
        })
      }
      editor.storage.listNumbering.defs = definitions
    }
    for (const kind of ['footnote', 'endnote'] as const)
      if (copied[kind].length) notes?.add(kind, copied[kind])
    if (copied.footnote.length || copied.endnote.length) {
      const tr = editor.state.tr
      renumber(tr, 'footnote')
      renumber(tr, 'endnote')
      if (tr.docChanged) editor.view.dispatch(tr)
    }
    return true
  } catch {
    return false
  }
}
