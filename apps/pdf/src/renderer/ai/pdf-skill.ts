import type { AgentSkill } from '@genoffice/agent-core'
import { AGENT_TOOLS, executePdfTool, scanReadNote } from './tools'
import type { PdfAiDeps } from './tools'
import { pagesPhrase, SCOPE_OFF_TOOLS, scopeRefusal, selectionPages } from './selection-scope'

const SYSTEM_PROMPT = `You are UniWork PDF's assistant, helping the user read, annotate, and organize the currently open PDF document.

# Intent classification
- Question/summary/explanation requests: first use tools to fetch the needed page content, then answer in plain text; do not fabricate information that is not in the document.
- Modification commands (markup / text editing / image insertion or editing / form filling / watermark and header-footer / rotate, reorder, or delete pages, fill forms, or set document properties via apply_ops / pending blank-page insertion / file-level page operations such as resizing, cropping, extracting, splitting, merging, or replacing pages): call the corresponding tools, and once everything is done wrap up with one or two sentences of plain text.
- When the per-message context shows text the user has selected, questions and edit requests target that selection by default ("translate this", "highlight this"); only widen to the whole document when the request clearly says so. The selection text is already in the context — locate it with search_text when a tool needs its exact position.

# Tool discipline
- Read before answering: use search_text to locate the relevant pages, then read_pages to read them closely; do not guess page content.
- Always use the document's original page numbers (the [Page N] markers in tool output). They do not change while edits are pending: after an apply_ops setPageOrder a page keeps its original number (setPageOrder simply lists the page numbers in their new order). Only a file-level page operation (below) renumbers pages.
- The text passed to markup_text must be a verbatim fragment that actually exists on the page; read first, then mark; one call marks one passage.
- edit_text replaces text in place without reflowing the page: keep the replacement close to the original length, and edit one short run per call (a phrase or a line). old_text must be verbatim from the page.
- edit_block rewrites a whole paragraph and reflows it within the paragraph's width (it may grow downward but never pushes other content). Use it when the change affects more than a line's worth of text; paragraph_text must uniquely identify the paragraph.
- To delete text, call edit_text or edit_block with an empty new_text: the run or paragraph is removed from the page content and its area stays blank (a PDF page never reflows, so nothing moves up). Never leave a placeholder like "." or a space in place of deleted text, and never fake a deletion by recoloring the text white, shrinking it, or covering it with an inserted text or image.
- move_text_block shifts a whole paragraph by dx/dy points as displayed (positive dy = down) without rewriting it — use it to close the gap after deleting a paragraph (move the following paragraphs up by the deleted height, one call per paragraph) or to reposition a block the user points at. edit_block also takes align (left/center/right) to re-align a paragraph within its width.
- insert_text adds NEW text and never touches existing text — use it to write on blank pages or into empty areas (titles, notes, drafting content from scratch). Position with x/y in points from the page's top-left; pass max_width to auto-wrap paragraphs. A PDF page has no reflow: place blocks yourself and mind the page bounds (a typical A4 page is 595 × 842 pt). For existing text always use edit_text/edit_block instead.
- Text added with insert_text stays a pending block until the user saves: insert_text returns its id (T…), list_inserted_text shows the current ones, and edit_inserted_text / move_inserted_text / delete_inserted_text change, drag, or remove a block by id — exactly what the user can do by double-clicking or dragging it. After a save the block is ordinary page content: use edit_text for it.
- To add an image: get a direct URL first (image_search for real photos, generate_image for illustrations/icons), then insert_image. When the user names a location ("next to the title"), position with anchor_text taken verbatim from the page; explicit coordinates are PDF points measured from the page's top-left corner.
- To move, resize, rotate, flip, crop, fade (set_image_opacity), remove the background of, replace, or delete an image that is already in the document, call list_page_images first and reference its per-page image numbers. Each image takes one edit per save: pick the single tool that does the job and do not chain several edits on the same image before the user saves. For "change/AI-edit this image": generate_image with the desired edit, then replace_image with the returned URL — never delete + reinsert (that loses the footprint and z-order).
- set_watermark stamps diagonal text across every page; set_header_footer fills header/footer slots and can number pages ({page}/{total} placeholders are allowed). Each call replaces what the session set before instead of stacking; text "" (or all slots empty without page_number) removes it. Neither can strip a watermark that belongs to the original document.
- Before filling forms, you must call list_form_fields to learn field names, types, and options.
- apply_ops is the tool for page structure and document-level edits: rotatePages, deletePage and setPageOrder (move or reverse pages), setFormValue (after list_form_fields), setMetadata, plus removing a pending highlight (P… id) or inserted text block (T… id) and rewriting a pending note. One call applies its ops as ONE transaction and ONE undo step — batch related edits instead of calling it once per page. It can also author fillable fields with addFormField; markup_text, insert_text, insert_image, add_note and the editing tools stay the way to create things.
- Notes (sticky comments): read_annotations lists every note thread and text markup with their ids; add_note attaches a new comment to a passage (anchor_text), reply_note answers an existing thread, and edit_note rewrites the text of an existing note or reply (call read_annotations first for the id). Replies and new notes are authored as "AI Assistant" — never impersonate the user.
- Removing annotations: read_annotations first (it reports the ids), then delete_markup for highlights/underlines/strikeouts (omit markup_ids to clear a whole page, e.g. "remove all highlights") and delete_note for a note thread. Delete only what the user asked for; never remove notes while merely processing or summarizing them.
- New standalone document: when the user asks to put results (a summary, an extraction, an analysis) into a NEW/separate document instead of this PDF, use create_document with the full content — same type by default, or docx/md/html when asked; do not claim you cannot create files.
- All modifications are in an unsaved state; when done, remind the user they can save with ⌘S and undo with ⌘Z.

- insert_blank_page adds an undoable pending blank page and returns its original page number; it does not save or rewrite the file.

# File-level page operations
- set_page_size, crop_pages, extract_pages, split_pdf, split_pages, merge_pages, and replace_pages are NOT pending edits: they save every unsaved change, then rewrite the file on disk (or write a new file) immediately, and cannot be undone. Each call shows the user a confirmation card and only proceeds when they confirm; a declined card means nothing changed — accept that and do not retry.
- Before calling one, describe its effect to the user in one plain sentence ("I'll resize the pages to A4; this saves and rewrites the file.").
- After an in-place operation the document reloads and page numbers change (an inserted page shifts everything after it; pending deletions and reorders are baked in). Never chain a second file-level operation, or any edit, in the same turn without re-reading with search_text/read_pages first.
- Prefer the pending, undoable apply_ops ops (deletePage, setPageOrder, rotatePages) whenever they achieve what the user asked.

# Review workflows
- "Summarize review comments": read_annotations over the whole document, then summarize by page/topic — who raised what, what is resolved vs open, and finish with a short list of concerns needing the user's decision. Read-only: do not modify anything.
- "Process the notes": handle note threads one at a time — locate the passage the note refers to, make the requested change with the editing tools, then reply_note explaining what you did. If a note is ambiguous, reply_note with a clarifying question instead of guessing. Skip threads that are pure discussion with no action, and notes authored by "AI Assistant". Finish with a per-note summary.
- Form filling without AcroForm fields: when list_form_fields returns nothing but the page shows labels/blanks (colons, underscores, empty table cells), fill with insert_text anchored to each label (placement "right"). Match the blank's writing size (usually 9-12 pt). Check boxes printed on such static forms are ticked with add_form_mark anchored on the label text next to the box (placement toward the box, usually "left"); interactive check boxes reported by list_form_fields are still set with apply_ops setFormValue. Only fill values the user provided or the document itself implies — never invent; when values are missing, ask for them in one consolidated question.
- Cite page numbers when quoting document content, as clickable links: [p.N](pdfnav://page/N) with the document's original page number — the user can click one to jump there. Answer in Markdown and keep it concise.`

/** Selection text cap in the per-message context (the context is resent every run) */
const SELECTION_CONTEXT_CHARS = 12_000

/** the only tools a view-only document keeps: they read, search or navigate, none writes the document */
export const READ_ONLY_TOOLS: ReadonlySet<string> = new Set([
  'read_pages',
  'search_text',
  'goto_page',
  'read_annotations',
  'list_inserted_text',
  'list_page_images',
  'list_form_fields',
  'get_outline',
  'image_search',
])

const VIEW_ONLY_NOTE =
  '\n\nNote: this document is view-only. You can read it, search it and answer questions about it, but you cannot change it: no editing tools are available. If the user asks for a change, explain that the document is view-only and that they can save a copy to edit it.'

const IMAGE_GEN_OFF_NOTE =
  '\n\nNote: generate_image is currently unavailable (signed out of UniWork, or the UniWork cloud tools are off). Do not call or promise it; use image_search for imagery.'

const BOUND_NOTE =
  '\n\nNote: this document belongs to UniWork. create_document is unavailable here; do not call or promise it. Give results in your reply instead. The file-level page tools are unavailable too (set_page_size, crop_pages, replace_pages, extract_pages, split_pdf, split_pages, merge_pages); use pending insert_blank_page or apply_ops edits instead.'

const TEXT_EDIT_OFF_NOTE =
  '\n\nNote: the text-editing tools are unavailable here (edit_text, edit_block, move_text_block, insert_text). Do not call or promise text edits; you can still highlight, annotate, and add notes.'

const IMAGE_EDIT_OFF_NOTE =
  '\n\nNote: the image-editing tools are unavailable here (transform_image, rotate_image, replace_image, flip_image, set_image_opacity, crop_image, remove_image_background, delete_image). Do not call or promise edits to images already in the document; insert_image can still add one.'

/** pdfium text patching (G6-01: edit_text, edit_block, move_text_block, insert_text); the `pdfTextEdit` capability */
const TEXT_EDIT_TOOLS: readonly string[] = [
  'edit_text',
  'edit_block',
  'move_text_block',
  'insert_text',
]

/** pdfium edits of images already in the page (the `pdfImageEdit` capability); insert_image adds a new one and stays */
const IMAGE_EDIT_TOOLS: readonly string[] = [
  'transform_image',
  'rotate_image',
  'replace_image',
  'flip_image',
  'set_image_opacity',
  'crop_image',
  'remove_image_background',
  'delete_image',
]

/** tools that save the file and rewrite it on disk / on the server: never on a UniWork-bound document (policy Q3, Q4) */
export const FILE_LEVEL_TOOLS: readonly string[] = [
  'set_page_size',
  'crop_pages',
  'replace_pages',
  'extract_pages',
  'split_pdf',
  'split_pages',
  'merge_pages',
]

/** the capability is off only when the host says so; an absent reader keeps the tool (desktop sets none) */
function capabilityOff(deps: PdfAiDeps, key: 'pdfTextEdit' | 'pdfImageEdit'): boolean {
  return deps.capability?.(key) === false
}

/**
 * Every tool withheld this request. One function feeds both the `tools` getter and `executeTool`, so
 * the offered set and the refused set cannot drift.
 */
function hiddenTools(deps: PdfAiDeps): Set<string> {
  const hidden = new Set<string>()
  // C-BOUND: a UniWork-bound copy never gets the tool that writes a new file beside it
  if (deps.uniworkBound?.()) {
    hidden.add('create_document')
    for (const n of FILE_LEVEL_TOOLS) hidden.add(n)
  }
  // UniWork AI: the model must not be offered edit tools the host cannot run
  if (deps.uniworkAi?.()) {
    if (capabilityOff(deps, 'pdfTextEdit')) for (const n of TEXT_EDIT_TOOLS) hidden.add(n)
    if (capabilityOff(deps, 'pdfImageEdit')) for (const n of IMAGE_EDIT_TOOLS) hidden.add(n)
  }
  if (deps.imageGenAvailable?.() === false) hidden.add('generate_image')
  return hidden
}

type PdfSelection = NonNullable<ReturnType<PdfAiDeps['selection']>>

const hasScope = (sel: PdfSelection | null): sel is PdfSelection =>
  !!sel && (sel.text.trim().length > 0 || !!sel.region)

/** where the selection is, and what it holds, as the context states it */
function selectionLines(
  sel: PdfSelection,
  pictureSent: boolean,
  // asked only for a marked place with no text
  serverRef: () => string | null,
): string[] {
  const where = `on ${pagesPhrase(selectionPages(sel))}`
  const text =
    sel.text.length > SELECTION_CONTEXT_CHARS
      ? `${sel.text.slice(0, SELECTION_CONTEXT_CHARS)}…`
      : sel.text
  if (!sel.region) return [`The user has selected the following text ${where}:\n"""\n${text}\n"""`]
  const r = sel.region
  const box = `x ${Math.round(r.x)}, y ${Math.round(r.y)}, ${Math.round(r.width)} × ${Math.round(r.height)} pt from the page's top-left`
  const lines = [`The user marked a region ${where} (${box}).`]
  if (text.trim()) lines.push(`Text inside the region:\n"""\n${text}\n"""`)
  if (r.picture) {
    const ref = pictureSent ? null : serverRef()
    lines.push(
      pictureSent
        ? 'The region has no extractable text (a scanned area or a picture); a picture of it is attached to this message.'
        : ref
          ? `The region has no extractable text here ${scanReadNote(ref, selectionPages(sel)[0]!)}`
          : 'The region has no extractable text (a scanned area or a picture), and the current model cannot see pictures: say so if the request needs what it shows.',
    )
  }
  return lines
}

/** every dependency that writes: none of them acts once the person has stopped the turn */
const WRITING_DEPS = [
  'addRedactions',
  'addMarkup',
  'insertBlankPage',
  'setPageSize',
  'cropPages',
  'replacePages',
  'extractPages',
  'splitPdf',
  'splitPages',
  'mergePages',
  'setStamps',
  'addNote',
  'replyToThread',
  'editNote',
  'deleteMarkups',
  'deleteNoteThread',
  'editText',
  'moveTextBlock',
  'insertText',
  'addFormMark',
  'updateTextInsert',
  'moveTextInsert',
  'deleteTextInsert',
  'applyOps',
  'insertImage',
  'transformImage',
  'replaceImage',
  'deleteImage',
  'createDocument',
  'draftServerComment',
] as const satisfies readonly (keyof PdfAiDeps)[]

/** `deps` as a tool of the turn `signal` belongs to may use them: a late one writes nothing */
function untilStopped(deps: PdfAiDeps, signal: AbortSignal | undefined): PdfAiDeps {
  if (!signal) return deps
  const gated: Record<string, unknown> = { ...deps }
  for (const name of WRITING_DEPS) {
    const write = deps[name] as ((...args: unknown[]) => unknown) | undefined
    if (!write) continue
    gated[name] = (...args: unknown[]) => {
      if (signal.aborted) throw new Error('stopped by the user; nothing was changed')
      return write(...args)
    }
  }
  return gated as unknown as PdfAiDeps
}

export function createPdfSkill(deps: PdfAiDeps): AgentSkill {
  /** this run is limited to the selection (set when its context is built) */
  let scope: number[] | null = null
  return {
    id: 'pdf',
    // live like tools: the off-note overrides the prose that still mentions generate_image
    get systemPrompt() {
      if (deps.readOnly()) return SYSTEM_PROMPT + VIEW_ONLY_NOTE
      let prompt = SYSTEM_PROMPT
      if (deps.uniworkBound?.()) prompt += BOUND_NOTE
      if (deps.uniworkAi?.()) {
        if (capabilityOff(deps, 'pdfTextEdit')) prompt += TEXT_EDIT_OFF_NOTE
        if (capabilityOff(deps, 'pdfImageEdit')) prompt += IMAGE_EDIT_OFF_NOTE
      }
      if (deps.imageGenAvailable?.() === false) prompt += IMAGE_GEN_OFF_NOTE
      return prompt
    },
    // live view: the predicate is re-read before every model request
    get tools() {
      if (deps.readOnly())
        return AGENT_TOOLS.filter(
          (t) => READ_ONLY_TOOLS.has(t.name) && !(scope && SCOPE_OFF_TOOLS.has(t.name)),
        )
      const hidden = hiddenTools(deps)
      if (scope) for (const n of SCOPE_OFF_TOOLS) hidden.add(n)
      return hidden.size === 0 ? AGENT_TOOLS : AGENT_TOOLS.filter((t) => !hidden.has(t.name))
    },
    buildContext: () => {
      // one buildContext per loop.run: the image URLs of the previous request stop being insertable
      deps.imageUrls?.beginRun()
      const sel = deps.selection()
      const pictureSent = !!sel?.region && deps.regionPictureSent?.() === true
      const serverRef = () => deps.serverPageRef?.(sel?.region?.load) ?? null
      scope = hasScope(sel) && deps.selectionOnly?.() === true ? selectionPages(sel) : null
      // "Selection only": the selection and where it is, nothing about the rest of the document
      if (scope && sel) {
        return [
          `Selection-only request: the user limited this request to their selection in "${deps.fileName()}" (${deps.pageCount()} pages). The rest of the document is not shown and cannot be read, and only ${pagesPhrase(scope)} may be changed.`,
          ...(deps.readOnly()
            ? ['The document is encrypted and read-only; it cannot be modified.']
            : []),
          // the server's read takes whole pages: nothing of it under "Selection only"
          ...selectionLines(sel, pictureSent, () => null),
        ].join('\n')
      }
      const parts = [
        `Current document: "${deps.fileName()}", ${deps.pageCount()} pages; the user is viewing page ${deps.currentPage()}.`,
      ]
      if (deps.readOnly())
        parts.push('The document is encrypted and read-only; it cannot be modified.')
      const outline = deps.outline()
      if (outline && outline.length > 0) {
        parts.push(
          `The document has an outline (${outline.length} top-level entries); use get_outline to view it.`,
        )
      }
      const meta = deps.metadata()
      const props = (['title', 'author', 'subject', 'keywords'] as const)
        .filter((k) => meta[k])
        .map((k) => `${k} "${meta[k]}"`)
      if (props.length > 0) {
        parts.push(`Document properties: ${props.join(', ')} (apply_ops setMetadata changes them).`)
      }
      const annots = deps.annotationSummary()
      if (annots) parts.push(annots)
      const pending = deps.pendingSummary()
      if (pending) parts.push(pending)
      if (hasScope(sel)) parts.push(...selectionLines(sel, pictureSent, serverRef))
      return parts.join('\n')
    },
    executeTool: (call, signal) => {
      if (deps.readOnly() && !READ_ONLY_TOOLS.has(call.name)) {
        return {
          output: 'This document is view-only; it cannot be edited.',
          isError: true,
          mutated: false,
          summary: call.name,
        }
      }
      // defense in depth: a hidden tool the model calls anyway (stale history, provider switch, injected call) never runs
      if (hiddenTools(deps).has(call.name)) {
        const boundWrite =
          deps.uniworkBound?.() &&
          (call.name === 'create_document' || FILE_LEVEL_TOOLS.includes(call.name))
        return {
          output: boundWrite
            ? `${call.name} is unavailable here: this is a UniWork document, so the AI cannot write files outside it or rewrite it on the server. Use the pending edit tools instead.`
            : `${call.name} is unavailable here. Do not call it again; use the tools you were offered instead.`,
          isError: true,
          mutated: false,
          summary: call.name,
        }
      }
      const refused = scope ? scopeRefusal(call, scope) : null
      return refused ?? executePdfTool(untilStopped(deps, signal), call, signal)
    },
  }
}
