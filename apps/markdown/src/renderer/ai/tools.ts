import { modelTextOf, redactJson, redactDocRange } from '../editor/redact'
import { redactGuardForChange } from '../editor/redact-guard'
import type { Editor, JSONContent } from '@tiptap/core'
import type { Node as PmNode } from '@tiptap/pm/model'
import {
  clarificationOptions,
  type AgentToolCall,
  type AgentToolDef,
  type ImageUrlRegistry,
  type ToolExecution,
} from '@genoffice/agent-core'
import {
  OP_SPECS,
  blockIndexRange,
  buildOpsGuide,
  isBlankDoc,
  parseMarkdownToNodes,
  runOps,
  usesBlockIndexes,
  validateOps,
  type FrontmatterAccess,
  type MdOp,
  type OpsContext,
} from '../editor/ops'
import { t } from '../i18n/locale'
import { MIND_MAP_LIMITS, MIND_MAP_TOOL, parseMindMapTree } from '@genoffice/agent-core/mind-map'
import {
  DraftLanding,
  type AiDocWriter,
  type DocWriteResult,
  type WritePosition,
} from './doc-writer'
import { keepsPictureOf, withoutOutsidePictures } from './writer-pictures'
import {
  FENCE_REFUSAL,
  fenceViolation,
  fencedBlocks,
  hasEditFence,
  insertInsideFence,
} from './edit-fence'

export type { FrontmatterAccess } from '../editor/ops'
export { blockIndexRange } from '../editor/ops'

const CONTEXT_MAX_CHARS = 8000
const PREVIEW_CHARS = 60
const READ_PAGE_CHARS = 24000
const SELECTION_MAX_CHARS = 4000

const INDEX_CHANGE_NOTICE =
  'Block indexes may have changed; call get_document_context before further index-based edits.'
const STALE_DOC_ERROR =
  'The document changed since you last saw it (the user edited it). Call get_document_context to refresh before editing.'

// ── staleness guard: index-addressed writes are refused after user edits ──

const docBaseline = new WeakMap<Editor, PmNode>()

export function markDocSeen(editor: Editor): void {
  docBaseline.set(editor, editor.state.doc)
}

function editedExternally(editor: Editor): boolean {
  const seen = docBaseline.get(editor)
  return seen !== undefined && seen !== editor.state.doc
}

// ── document skeleton / serialization helpers ──

function blockPreview(node: PmNode): string {
  // modelTextOf, not textContent: a withheld span must not reach the preview
  const text = modelTextOf(node.toJSON() as never)
    .replace(/\s+/g, ' ')
    .trim()
  return text.length > PREVIEW_CHARS ? `${text.slice(0, PREVIEW_CHARS)}…` : text
}

function blockLabel(node: PmNode): string {
  if (node.type.name === 'heading') return `h${node.attrs.level}`
  // a paragraph holding only a picture reads better as the picture
  if (node.isTextblock && !node.textContent && node.childCount === 1 && node.firstChild?.isAtom) {
    return node.firstChild.type.name
  }
  return node.type.name
}

/**
 * Serialize a range of top-level blocks back to markdown, as the model sees it.
 *
 * Withheld spans are replaced by their markers here, on the way out, so the
 * text under them is never serialized at all — the only place documents are
 * turned into something that leaves the machine. Saving does not come through
 * here; it renders the real text.
 */
function serializeBlocks(editor: Editor, from: number, to: number): string {
  const content: JSONContent[] = []
  for (let i = from; i <= to; i++) content.push(editor.state.doc.child(i).toJSON() as JSONContent)
  return editor.markdown?.serialize(redactJson({ type: 'doc', content })) ?? ''
}

function selectionMarkdown(editor: Editor): string {
  const { from, to } = editor.state.selection
  if (from === to) return ''
  // same reason as blockPreview — the selection is document text going out —
  // and the offsets are ProseMirror's: a flat string sliced with them
  // misquotes every selection after the first block
  const text = redactDocRange(editor.state.doc, from, to)
  return text.length > SELECTION_MAX_CHARS ? `${text.slice(0, SELECTION_MAX_CHARS)}…` : text
}

/** Per-turn context: numbered block skeleton + selection, same shape as the docs agent */
export function buildDocContext(editor: Editor): string {
  const doc = editor.state.doc
  const blockCount = doc.childCount
  if (isBlankDoc(doc)) {
    return ['## Document state', 'The document is currently blank.'].join('\n')
  }
  const lines: string[] = ['## Document state', `${blockCount} top-level blocks:`, '']
  let used = 0
  for (let i = 0; i < blockCount; i++) {
    const node = doc.child(i)
    const line = `${i} | ${blockLabel(node)} | ${blockPreview(node)}`
    used += line.length + 1
    if (used > CONTEXT_MAX_CHARS) {
      lines.push(`… (${blockCount - i} more blocks; use read_blocks to view them)`)
      break
    }
    lines.push(line)
  }
  // report by range, not by text: a selected image/table has no text but the
  // model still needs to know which block the request targets
  const { from: selFrom, to: selTo } = editor.state.selection
  if (selFrom < selTo) {
    const { startIndex, endIndex } = blockIndexRange(doc, selFrom, selTo)
    const where =
      startIndex === endIndex ? `block ${startIndex}` : `blocks ${startIndex}-${endIndex}`
    const selection =
      selectionMarkdown(editor) ||
      `(a non-text block is selected: ${blockLabel(doc.child(startIndex))})`
    lines.push('', `## User selection (${where})`, selection)
  }
  return lines.join('\n')
}

// ── tool definitions ──

/** one question on the ask_clarification card (same shape as html's) */
export interface ClarifyQuestion {
  id: string
  label: string
  description?: string
  /** ≤5 options; the card appends "decide for me" and a free-text "other" itself */
  options: string[]
  multi?: boolean
}

/** the panel's questionnaire card; resolves with the answers, or cancelled when skipped / stopped */
export type AskClarification = (
  questions: ClarifyQuestion[],
) => Promise<{ answers: string; cancelled?: boolean }>

export const AGENT_TOOLS: AgentToolDef[] = [
  {
    name: 'get_document_context',
    description:
      'Refresh the document overview: a numbered list of top-level blocks (index | type | preview) plus the current selection. Call this before index-based edits when in doubt.',
    inputSchema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'ask_clarification',
    description:
      'Ask the user before an edit or an answer when the request is ambiguous about meaning, scope or target (which section or blocks, what a term, heading or table column in the document means, how far a rewrite should go). Shows a questionnaire card: 1–4 questions, ≤5 options each; the card adds "decide for me" and a free-text option itself. Use it only when a guess would likely change the wrong thing; skip it when the request or the document already answers it. Wait for the answers, then continue. Do not repeat the questions in your reply.',
    inputSchema: {
      type: 'object',
      required: ['questions'],
      properties: {
        questions: {
          type: 'array',
          minItems: 1,
          maxItems: 4,
          items: {
            type: 'object',
            required: ['id', 'label', 'options'],
            properties: {
              id: { type: 'string' },
              label: { type: 'string' },
              description: { type: 'string' },
              options: { type: 'array', items: { type: 'string' }, maxItems: 5 },
              multi: { type: 'boolean' },
            },
          },
        },
      },
    },
  },
  {
    name: 'read_blocks',
    description:
      'Read a range of top-level blocks as markdown. Long output is paged; a notice tells you the offset to continue from.',
    inputSchema: {
      type: 'object',
      properties: {
        startIndex: { type: 'integer', description: '0-based index of the first block' },
        endIndex: { type: 'integer', description: '0-based index of the last block (inclusive)' },
        offset: {
          type: 'integer',
          description: 'Character offset to continue a previously truncated read',
        },
      },
      required: ['startIndex', 'endIndex'],
    },
  },
  {
    name: 'apply_ops',
    description: `Edit the document with a batch of ops — the same operations the editor's own toolbar performs. Ops run in order as one atomic batch: if any op fails, nothing is applied (the ops before it are undone) and the result names the failing op; otherwise the result lists what each op did.\n\n${buildOpsGuide()}`,
    inputSchema: {
      type: 'object',
      properties: {
        ops: {
          type: 'array',
          description: 'Ordered list of op objects (see the op catalogue)',
          items: { type: 'object' },
        },
      },
      required: ['ops'],
    },
  },
  {
    name: 'write_document',
    description:
      '[For long new content: a whole document, a chapter, a full report, article or translation] Hands the writing to the system writer, which streams markdown straight into the document while the user watches; you never write the text yourself. Give a concrete plan (title, section outline with the key points of each, tone, target length) and put every fact, figure, name and quote the text must use into context — the writer sees only the plan and context, not the conversation. Omit afterIndex on a blank document; on a document with content, pass afterIndex to insert after that block, or replaceDocument=true when the user asked to rewrite everything. Short additions (a paragraph or two) use apply_ops insertContent instead.',
    inputSchema: {
      type: 'object',
      properties: {
        plan: {
          type: 'string',
          description: 'title, section outline with key points per section, tone, target length',
        },
        title: { type: 'string', description: 'document/chapter title, when there is one' },
        context: {
          type: 'string',
          description:
            'reference material: facts, figures, quotes, sources gathered from the conversation and web_search',
        },
        afterIndex: {
          type: 'integer',
          description:
            'insert after this block index (-1 = document start); omitted = whole document',
        },
        replaceDocument: {
          type: 'boolean',
          description:
            'true replaces all existing content (only when the user asked for a rewrite)',
        },
      },
      required: ['plan'],
    },
  },
  {
    name: 'image_search',
    description:
      'Search for images. Returns a list of imageUrl entries; after picking one, insert it into the document with insert_image.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search keywords' },
        maxResults: { type: 'integer', description: 'Maximum number of results, default 8' },
      },
      required: ['query'],
    },
  },
  {
    name: 'insert_image',
    description:
      'Download a direct image link (an imageUrl from image_search) and insert it into the document after a top-level block. The image file is saved next to the document, so the document must have been saved to disk at least once.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Direct image URL (http/https)' },
        afterIndex: {
          type: 'integer',
          description:
            '0-based block index to insert after; -1 = document start. Defaults to the end of the document.',
        },
        alt: { type: 'string', description: 'Alt text describing the image' },
      },
      required: ['url'],
    },
  },
  {
    name: 'generate_image',
    description:
      'Generate an illustration with AI from a text prompt and insert it into the document after a top-level block. For illustration/diagram-style art that image_search cannot find, or when the user asks to generate/draw a picture. The document must have been saved to disk at least once.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description: 'Image description in English, concrete and visual',
        },
        aspectRatio: {
          type: 'string',
          description: 'Optional aspect ratio like "16:9", "1:1", "4:3"',
        },
        afterIndex: {
          type: 'integer',
          description:
            '0-based block index to insert after; -1 = document start. Defaults to the end of the document.',
        },
        alt: { type: 'string', description: 'Alt text describing the image' },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'read_frontmatter',
    description:
      'Read the document properties: the raw YAML frontmatter block at the top of the file (title, tags, date, …), without the --- fences. Write it back with the setFrontmatter op.',
    inputSchema: { type: 'object', properties: {}, required: [] },
  },
  MIND_MAP_TOOL,
]

// ── executor ──

/** write_document's refusal when the panel hands the skill no writer */
const WRITER_UNAVAILABLE = 'document writing is not available here'

function fail(output: string, summary: string): ToolExecution {
  return { output, isError: true, summary }
}

function clampIndex(value: unknown, max: number): number | null {
  const n = Number(value)
  if (!Number.isInteger(n) || n < 0 || n > max) return null
  return n
}

/** Activity-chip label: the op's own label when exactly one op ran, else the count */
function opsSummary(ops: MdOp[], applied: number): string {
  if (ops.length === 1 && applied === 1) return t(OP_SPECS[ops[0]!.op].labelKey)
  return t('aiToolApplyOpsDone', { n: applied })
}

/** a selection-scoped turn's check for runOps: blocks outside the fence must not change */
function fenceVerify(editor: Editor): OpsContext['verify'] {
  if (!hasEditFence(editor)) return undefined
  const spans = fencedBlocks(editor)
  return (before, after) => fenceViolation(before, after, spans)
}

// ── image URL rule for text that lands as markdown (UniWork AI turns) ──

/** a remote or inline image source; local md-asset / relative paths are not subject to the rule */
const REMOTE_IMAGE_SRC = /^(?:https?:|data:|\/\/)/i

function imageSrcsOf(nodes: Iterable<PmNode>): string[] {
  const srcs: string[] = []
  const visit = (node: PmNode) => {
    if (node.type.name === 'image' && typeof node.attrs.src === 'string') srcs.push(node.attrs.src)
  }
  for (const node of nodes) {
    visit(node)
    node.descendants((child) => {
      visit(child)
    })
  }
  return srcs
}

/**
 * Refusal for markdown the model wants to land when it adds an image reference (`![a](u)`,
 * `![a][id]` + `[id]: u`, raw `<img src>`, an insertImage op) to a remote or data URL this run's
 * image_search / generate_image never returned. Images the document already holds are kept.
 * The text is parsed exactly as it will land, so every spelling is judged by its resulting image.
 */
function textImageRefusal(
  editor: Editor,
  markdowns: readonly string[],
  extraSrcs: readonly string[],
  imageUrls: ImageUrlRegistry | undefined,
): string | null {
  if (!imageUrls) return null
  const srcs = [...extraSrcs]
  for (const markdown of markdowns) {
    try {
      srcs.push(...imageSrcsOf(parseMarkdownToNodes(editor, markdown)))
    } catch {
      // callers pass the text that lands; text that does not parse never lands and the write reports it
    }
  }
  const remote = srcs.filter((src) => REMOTE_IMAGE_SRC.test(src.trim()))
  if (remote.length === 0) return null
  const existing = new Set(imageSrcsOf([editor.state.doc]).map((src) => src.trim()))
  for (const src of remote) {
    if (existing.has(src.trim())) continue
    const refusal = imageUrls.check(src)
    if (refusal) {
      const shown = src.length > 200 ? `${src.slice(0, 200)}…` : src
      return `${refusal} The document was not changed. Not accepted: ${shown}`
    }
  }
  return null
}

/** the markdown text and image sources an ops batch would land */
function opsLandingImages(ops: readonly MdOp[]): { markdowns: string[]; srcs: string[] } {
  const markdowns: string[] = []
  const srcs: string[] = []
  for (const op of ops) {
    if (op.op === 'insertContent' || op.op === 'replaceBlocks') markdowns.push(op.markdown)
    else if (op.op === 'insertImage') srcs.push(op.src)
  }
  return { markdowns, srcs }
}

function applyOps(
  editor: Editor,
  input: unknown,
  fm?: FrontmatterAccess,
  imageUrls?: ImageUrlRegistry,
): ToolExecution {
  const label = t('aiToolApplyOps')
  const parsed = validateOps(input)
  if ('error' in parsed) return fail(parsed.error, label)
  if (usesBlockIndexes(parsed.ops) && editedExternally(editor)) return fail(STALE_DOC_ERROR, label)
  const landing = opsLandingImages(parsed.ops)
  const imageRefusal = textImageRefusal(editor, landing.markdowns, landing.srcs, imageUrls)
  if (imageRefusal) return fail(imageRefusal, label)
  // the properties block sits outside every selection
  if (hasEditFence(editor) && parsed.ops.some((op) => op.op === 'setFrontmatter'))
    return fail(FENCE_REFUSAL, label)
  const r = runOps(editor, parsed.ops, {
    source: 'ai',
    frontmatter: fm,
    verify: fenceVerify(editor),
  })
  const lines = r.results.map((res, i) =>
    res.ok
      ? `ops[${i}] ${parsed.ops[i]!.op}: ${res.message}`
      : `ops[${i}] ${parsed.ops[i]!.op} FAILED: ${res.error}`,
  )
  const skipped = parsed.ops.length - r.results.length
  if (skipped > 0) lines.push(`${skipped} later op(s) were not executed.`)
  if (r.refused) {
    lines.push(`REFUSED: ${r.refused}`)
  } else if (r.rolledBack) {
    lines.push(
      'Nothing was applied (atomic): the ops before the failure were undone and the document is unchanged. Fix the failing op and resend the whole batch.',
    )
  }
  if (r.blocksChanged) lines.push(INDEX_CHANGE_NOTICE)
  if (r.applied > 0) markDocSeen(editor)
  return {
    output: lines.join('\n'),
    isError: r.rolledBack || undefined,
    mutated: r.applied > 0,
    summary: opsSummary(parsed.ops, r.applied),
  }
}

// ── image insertion (insert_image / generate_image) ──

/** magic-byte sniff: the fetch handler's content-type mapping defaults unknown
 *  types to jpeg, which would save webp/svg bytes under a lying .jpg name */
function sniffImageExt(base64: string): string | null {
  let head: string
  try {
    head = atob(base64.slice(0, 16))
  } catch {
    return null
  }
  if (head.startsWith('\x89PNG')) return 'png'
  if (head.startsWith('GIF8')) return 'gif'
  if (head.charCodeAt(0) === 0xff && head.charCodeAt(1) === 0xd8) return 'jpg'
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') return 'webp'
  return null
}

/** the bytes of a picture, as Mind's arrive */
const DATA_PICTURE = /^data:image\/(?:png|jpeg|gif|webp);base64,([A-Za-z0-9+/]+={0,2})$/

/** a picture given as its own bytes (what Mind made), not as an address to download */
export const isOwnPicture = (url: unknown): boolean => DATA_PICTURE.test(String(url ?? ''))

/** download a direct image URL, persist it beside the document, insert an image block */
async function insertImageFromUrl(
  editor: Editor,
  url: string,
  input: { afterIndex?: unknown; alt?: unknown },
  signal: AbortSignal | undefined,
  labels: { fail: string; done: string },
  onAsset?: (rel: string, base64: string) => void,
): Promise<ToolExecution> {
  // a picture Mind made arrives as its own bytes: there is nothing to download
  const data = DATA_PICTURE.exec(url)
  const fetched = data ? { base64: data[1]! } : await window.markdownApi.fetchImage(url)
  // never write after the user hit stop (the download may resolve long after the abort)
  if (signal?.aborted) return fail('stopped by the user; the image was not inserted', labels.fail)
  if (!fetched) return fail('download failed (the image may not be accessible)', labels.fail)
  const ext = sniffImageExt(fetched.base64)
  if (!ext) {
    return fail(
      'unsupported image format (only png/jpg/gif/webp can be embedded) — pick a different image',
      labels.fail,
    )
  }
  const rel = await window.markdownApi.saveImage({ base64: fetched.base64, ext })
  // the file now exists (pending) whatever happens next: the run's Roll back must be able to drop it
  if (rel) onAsset?.(rel, fetched.base64)
  if (signal?.aborted) return fail('stopped by the user; the image was not inserted', labels.fail)
  if (!rel) {
    return fail(
      'the document has no saved location yet, so there is nowhere to store the image file — ask the user to save the document first, then retry',
      labels.fail,
    )
  }
  // downloads can take long: user edits made meanwhile must keep the freshness
  // baseline stale, so only our own insertion may mark the doc seen
  const userEditedDuringFetch = editedExternally(editor)
  const maxIndex = editor.state.doc.childCount - 1
  // typeof guard: Number(null) is 0, which would silently mean "after block 0"
  const afterRaw = input.afterIndex
  const after =
    typeof afterRaw === 'number' && Number.isInteger(afterRaw)
      ? Math.min(Math.max(afterRaw, -1), maxIndex)
      : maxIndex
  const r = runOps(editor, [{ op: 'insertImage', after, src: rel, alt: String(input.alt ?? '') }], {
    source: 'ai',
    verify: fenceVerify(editor),
  })
  const res = r.results[0]!
  if (!res.ok) return fail(res.error, labels.fail)
  if (r.refused) return fail(r.refused, labels.fail)
  if (!userEditedDuringFetch) markDocSeen(editor)
  return {
    output: `Inserted the image (saved as ${rel}). ${INDEX_CHANGE_NOTICE}`,
    mutated: true,
    summary: labels.done,
  }
}

async function writeDocument(
  editor: Editor,
  call: AgentToolCall,
  signal: AbortSignal | undefined,
  writer: AiDocWriter | undefined,
  imageUrls?: ImageUrlRegistry,
): Promise<ToolExecution> {
  const label = t('aiToolWriteDoc')
  const plan = String(call.input.plan ?? '').trim()
  if (!plan) return fail('plan must not be empty', label)
  if (!writer) return fail(WRITER_UNAVAILABLE, label)
  if (editedExternally(editor)) return fail(STALE_DOC_ERROR, label)
  const doc = editor.state.doc
  const afterRaw = call.input.afterIndex
  let position: WritePosition
  if (afterRaw !== undefined && afterRaw !== null) {
    if (!Number.isInteger(afterRaw) || Number(afterRaw) < -1 || Number(afterRaw) >= doc.childCount)
      return fail(`afterIndex out of range; the document has ${doc.childCount} blocks.`, label)
    position = { kind: 'after', index: Number(afterRaw) }
  } else if (isBlankDoc(doc) || call.input.replaceDocument === true) {
    position = { kind: 'whole' }
  } else {
    return fail(
      'the document is not blank: pass afterIndex to insert the new content after a block, or replaceDocument=true when the user asked to rewrite the whole document',
      label,
    )
  }
  // a selection-scoped turn writes only next to (or into) its fenced blocks, never the whole document
  if (
    hasEditFence(editor) &&
    (position.kind === 'whole' || !insertInsideFence(editor, position.index))
  )
    return fail(FENCE_REFUSAL, label)
  if (position.kind === 'whole') {
    const refusal = redactGuardForChange(call.name, doc, doc.type.create())
    if (refusal) return fail(refusal, t('aiToolWriteDocFailed'))
  }
  const str = (v: unknown) => (v === undefined || v === null ? undefined : String(v))
  // judged against the file as it is before the draft goes in. One rule for the draft and for what
  // lands: a picture the image URL rule would refuse stands as its alt text in both
  const held = new Set(imageSrcsOf([editor.state.doc]).map((src) => src.trim()))
  const brought = keepsPictureOf(editor.state.doc, writer.asked?.() ?? '', imageUrls)
  const pictures = (src: string) =>
    brought(src) &&
    (held.has(src.trim()) || !REMOTE_IMAGE_SRC.test(src.trim()) || !imageUrls?.check(src))
  const draft = new DraftLanding(editor, position, pictures)
  let result: DocWriteResult
  let rendered: string | null
  try {
    result = await writer.write(
      { plan, title: str(call.input.title), context: str(call.input.context) },
      (markdown) => draft.update(markdown),
      signal,
    )
  } finally {
    rendered = draft.finish()
  }
  if (editor.isDestroyed) return fail('the document was closed', label)
  if (result.unavailable) {
    return {
      output:
        'The long writer is not available for this request; the document is unchanged. Write the content yourself with apply_ops insertContent, in several calls if it is long.',
      mutated: false,
      summary: label,
    }
  }
  if (!result.ok || !result.markdown?.trim()) {
    return fail(
      `The writer produced nothing (${result.error ?? 'no output'}); the document is unchanged. Tell the user briefly and offer to try again.`,
      t('aiToolWriteDocFailed'),
    )
  }
  // a kept partial whose tail no longer parses lands what the user saw rendered
  let parses: boolean
  try {
    parses = parseMarkdownToNodes(editor, result.markdown).length > 0
  } catch {
    parses = false
  }
  const markdown = !parses && result.truncated && rendered ? rendered : result.markdown
  let dropped = 0
  try {
    dropped = withoutOutsidePictures(parseMarkdownToNodes(editor, markdown), pictures).dropped
  } catch {
    // text that does not parse never lands, and the write says so
  }
  // an explicit rewrite replaces everything; text the user typed into a formerly blank
  // document while the draft streamed is kept, the content goes into the draft's slot
  const op: MdOp =
    position.kind === 'whole' &&
    !isBlankDoc(editor.state.doc) &&
    call.input.replaceDocument === true
      ? {
          op: 'replaceBlocks',
          target: { start: 0, end: editor.state.doc.childCount - 1 },
          markdown,
        }
      : { op: 'insertContent', after: draft.indexBefore(), markdown }
  const r = runOps(editor, [op], { source: 'ai', verify: fenceVerify(editor), pictures })
  const res = r.results[0]!
  if (!res.ok) return fail(res.error, t('aiToolWriteDocFailed'))
  if (r.refused) return fail(r.refused, t('aiToolWriteDocFailed'))
  markDocSeen(editor)
  const leftOut =
    dropped > 0
      ? ` ${dropped} picture(s) with an address from outside were not placed; their alt text stands instead.`
      : ''
  const note = result.truncated
    ? ' The stream ended early, so the content is INCOMPLETE (the user chose to keep it): the tail is missing. Say so and offer to finish the missing sections with write_document (afterIndex at the end) or apply_ops insertContent.'
    : ''
  return {
    output: `Content written by the system (${result.markdown.length} chars). ${res.message} ${INDEX_CHANGE_NOTICE}${leftOut}${note}\nReply with one or two sentences describing what was written; do not paste the content.`,
    mutated: true,
    summary: result.truncated ? t('aiToolWriteDocPartial') : label,
  }
}

/** ask_clarification: the card blocks the run until the user answers or skips (result texts as html's) */
async function askClarification(
  call: AgentToolCall,
  ask: AskClarification | undefined,
): Promise<ToolExecution> {
  if (!ask)
    return {
      output: 'questionnaire cards are not available here; decide sensible defaults and continue',
      isError: true,
      mutated: false,
      summary: t('aiToolClarify'),
    }
  const raw: unknown[] = Array.isArray(call.input.questions) ? call.input.questions : []
  const questions: ClarifyQuestion[] = raw
    .map((item, i) => {
      const q = (item ?? {}) as Record<string, unknown>
      return {
        id: String(q.id ?? `q${i + 1}`),
        label: String(q.label ?? '').trim(),
        description: q.description ? String(q.description) : undefined,
        options: clarificationOptions(q.options),
        multi: !!q.multi,
      }
    })
    .filter((q) => q.label && q.options.length > 0)
    .slice(0, 4)
  if (questions.length === 0)
    return {
      output: 'questions must be non-empty and every question needs options',
      isError: true,
      mutated: false,
      summary: t('aiToolClarify'),
    }
  const r = await ask(questions)
  return r.cancelled
    ? {
        output:
          'The user skipped the questionnaire. Decide sensible defaults yourself and continue.',
        mutated: false,
        summary: t('aiToolClarifySkipped'),
      }
    : {
        output: `User answers:\n${r.answers}\nNow continue with the request following these answers.`,
        mutated: false,
        summary: t('aiToolClarify'),
      }
}

export function executeTool(
  editor: Editor,
  call: AgentToolCall,
  signal?: AbortSignal,
  fm?: FrontmatterAccess,
  writer?: AiDocWriter,
  /** the panel's questionnaire card; without one ask_clarification reports it is unavailable */
  ask?: AskClarification,
  /** image URLs this run may insert (image_search / generate_image results); absent = no rule */
  imageUrls?: ImageUrlRegistry,
  /** told the path of every picture file the run saves beside the document (Roll back drops them) */
  onAsset?: (rel: string, base64: string) => void,
): ToolExecution | Promise<ToolExecution> {
  if (call.name === 'ask_clarification') return askClarification(call, ask)
  const doc = editor.state.doc
  const maxIndex = doc.childCount - 1

  switch (call.name) {
    case 'write_document':
      return writeDocument(editor, call, signal, writer, imageUrls)

    case 'read_frontmatter': {
      if (!fm) return fail('frontmatter is not available', t('aiToolReadFm'))
      const inner = fm.read()
      return {
        output: inner || '(the document has no frontmatter)',
        mutated: false,
        summary: t('aiToolReadFm'),
      }
    }

    case 'get_document_context': {
      markDocSeen(editor)
      return {
        output: buildDocContext(editor),
        mutated: false,
        summary: t('aiToolReadDoc'),
      }
    }

    case 'read_blocks': {
      const start = clampIndex(call.input.startIndex, maxIndex)
      const end = clampIndex(call.input.endIndex, maxIndex)
      if (start === null || end === null || start > end) {
        return fail(
          `Invalid block range; the document has ${doc.childCount} blocks.`,
          t('aiToolReadBlocks'),
        )
      }
      const full = serializeBlocks(editor, start, end)
      const offset = Math.max(0, Number(call.input.offset) || 0)
      const page = full.slice(offset, offset + READ_PAGE_CHARS)
      const truncated = offset + READ_PAGE_CHARS < full.length
      const notice = truncated
        ? `\n\n[truncated — continue with offset=${offset + READ_PAGE_CHARS}]`
        : ''
      return {
        output: page + notice,
        mutated: false,
        summary: t('aiToolReadBlocks'),
      }
    }

    case 'apply_ops':
      return applyOps(editor, call.input.ops, fm, imageUrls)

    case 'image_search': {
      const query = String(call.input.query ?? '').trim()
      if (!query) return fail('query must not be empty', t('aiToolImageSearch'))
      return window.markdownApi
        .imageSearch(query, Number(call.input.maxResults) || 8)
        .then((r): ToolExecution => {
          // a backend failure must not read as an empty gallery — the model would fabricate image choices
          if (r.method === 'error') {
            return fail(
              `image search failed (service error, not an empty result — you may retry): ${r.error ?? 'unknown error'}`,
              t('aiToolImageSearch'),
            )
          }
          for (const im of r.images) imageUrls?.register(im.imageUrl, 'image_search')
          const lines = r.images.map(
            (im, i) =>
              `${i + 1}. ${im.title || '(untitled)'} [${im.width ?? '?'}x${im.height ?? '?'}]\n   ${im.imageUrl}`,
          )
          return {
            output: lines.join('\n') || '(no images)',
            mutated: false,
            summary: t('aiToolImageSearchDone', { query, count: r.images.length }),
          }
        })
    }

    case 'insert_image': {
      if (editedExternally(editor)) return fail(STALE_DOC_ERROR, t('aiToolInsertImage'))
      const url = String(call.input.url ?? '')
      const own = DATA_PICTURE.test(url)
      if (!own && !/^https?:\/\//.test(url)) return fail('invalid url', t('aiToolInsertImage'))
      const refusal = own ? null : imageUrls?.check(url)
      if (refusal) return fail(refusal, t('aiToolInsertImage'))
      return insertImageFromUrl(
        editor,
        url,
        call.input,
        signal,
        { fail: t('aiToolInsertImage'), done: t('aiToolInsertImageDone') },
        onAsset,
      )
    }

    case 'generate_image': {
      if (editedExternally(editor)) return fail(STALE_DOC_ERROR, t('aiToolGenImage'))
      const prompt = String(call.input.prompt ?? '').trim()
      if (!prompt) return fail('prompt must not be empty', t('aiToolGenImage'))
      const aspectRatio = String(call.input.aspectRatio ?? '').trim()
      return window.markdownApi
        .aiGenerateImage({ prompt, ...(aspectRatio ? { aspectRatio } : {}) })
        .then((generated): ToolExecution | Promise<ToolExecution> => {
          if (signal?.aborted) {
            return fail('stopped by the user; the image was not inserted', t('aiToolGenImage'))
          }
          if (!generated.url) {
            return fail(generated.error ?? 'image generation failed', t('aiToolGenImage'))
          }
          imageUrls?.register(generated.url, 'generate_image')
          return insertImageFromUrl(
            editor,
            generated.url,
            call.input,
            signal,
            { fail: t('aiToolGenImage'), done: t('aiToolGenImageDone') },
            onAsset,
          )
        })
    }

    case 'generate_mindmap': {
      const summary = t('aiToolMindMap')
      const parsed = parseMindMapTree(call.input, doc.childCount)
      if (!parsed.ok) return fail(parsed.error, summary)
      const focus = typeof call.input.focus === 'string' ? call.input.focus.trim() : ''
      const trimmedNote = parsed.trimmed
        ? ` (trimmed to the ${MIND_MAP_LIMITS.maxNodes}-node / depth-${MIND_MAP_LIMITS.maxDepth} limit)`
        : ''
      return {
        output:
          `Mind map rendered as an interactive card in the chat: ${parsed.nodeCount} nodes, depth ${parsed.depth}` +
          `${focus ? `, focused on "${focus.slice(0, MIND_MAP_LIMITS.maxFocusChars)}"` : ''}${trimmedNote}. ` +
          'The user can expand branches, click a node to ask about it, jump to the cited block, or export the map. ' +
          'Do not repeat the map content; reply with one short sentence.',
        mutated: false,
        summary,
        display: { kind: 'mindmap', tree: parsed.tree },
      }
    }

    default:
      return fail(`Unknown tool: ${call.name}`, call.name)
  }
}
