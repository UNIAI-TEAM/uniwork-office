import { basename, dirname } from 'node:path'
import { DEFAULT_COMPARE_AUTHOR } from '@genoffice/docx-engine'
import { flagBool, flagString } from '../args'
import {
  PREVIEW_CHARS,
  applyDocOps,
  type DocOpsOutcome,
  blockRangeHtml,
  closeDocument,
  compareDocxFiles,
  describeDocument,
  headerFooterState,
  listComments,
  listFields,
  listNotes,
  listProperties,
  listTableStyles,
  listRevisions,
  countRevisionsElsewhere,
  listStyles,
  openDocument,
  saveDocument,
} from '../formats/docx'
import { previewChars } from '../preview'
import { hiddenPassages, withholdInDocx } from '@genoffice/file-parse/hidden-in-package'
import { keepingHidden, warnHidden, type Refused } from '../hidden'
import { checkDocument, DOCS_CHECKS } from '../formats/docx-check'
import { listSections } from '../formats/docx-sections'
import { readInput, resolveInput, resolveOutput, writeOutput } from '../fs'
import { readOpsInput } from '../ops-input'
import type { CommandContext, CommandDef } from '../registry'
import { checkResult, WITHHELD } from '../check'
import { CliError, EXIT, type CommandResult } from '../result'
import { batchCounts, batchMode, batchResult, failedBatch } from '../batch'
import { opSuggestion } from '../op-errors'

export const execute: CommandDef['run'] = async (args, ctx) => {
  const [verb, file, second] = args.positionals
  switch (verb) {
    case 'read':
      return read(file, args, ctx)
    case 'apply':
      return apply(file, args, ctx)
    case 'check':
      return check(file, ctx)
    case 'compare':
      return compare(file, second, args, ctx)
    default:
      throw new CliError(
        EXIT.usage,
        'expected "docs read <file>", "docs apply <file>", "docs check <file>" or "docs compare <original> <revised>"',
        undefined,
        {
          reason: verb === undefined ? 'missing_argument' : 'invalid_argument',
          suggestion: 'run `genoffice help docs`',
        },
      )
  }
}

type Args = Parameters<CommandDef['run']>[0]

function parseRange(spec: string | undefined, count: number): [number, number] | undefined {
  if (spec === undefined) return undefined
  const m = /^(\d+)(?:-(\d+))?$/.exec(spec)
  if (!m) {
    throw new CliError(EXIT.usage, '--range must look like 3 or 3-10 (block indexes)', undefined, {
      reason: 'invalid_argument',
    })
  }
  const start = Number(m[1])
  const end = m[2] === undefined ? start : Number(m[2])
  if (start > end || end >= count) {
    throw new CliError(
      EXIT.usage,
      `--range out of bounds (0-${count - 1})`,
      { valid_range: [0, count - 1] },
      { reason: 'out_of_range', suggestion: `use block indexes between 0 and ${count - 1}` },
    )
  }
  return [start, end]
}

async function read(
  file: string | undefined,
  args: Args,
  ctx: CommandContext,
): Promise<CommandResult> {
  const path = resolveInput(file, ctx)
  const source = readInput(path)
  const readable = await withholdInDocx(source)
  if (readable !== source) warnHidden(ctx)
  const doc = await openDocument(readable)
  try {
    const count = doc.editor.state.doc.childCount
    const range = parseRange(flagString(args, 'range'), count)
    const blocks = describeDocument(doc, range, previewChars(args, PREVIEW_CHARS))
    const detail: Record<string, unknown> = {
      blocks: count,
      range: range ? `${range[0]}-${range[1]}` : `0-${count - 1}`,
      items: blocks,
      units: 'block indexes are 0-based positions in the body; ops target them',
    }
    if (blocks.some((b) => b.table)) detail.tableStyles = listTableStyles(doc)
    if (flagBool(args, 'html')) {
      const [s, e] = range ?? [0, count - 1]
      detail.html = blockRangeHtml(doc, s, e)
    }
    if (flagBool(args, 'comments')) detail.comments = listComments(doc)
    if (flagBool(args, 'revisions')) {
      detail.revisions = listRevisions(doc)
      const elsewhere = await countRevisionsElsewhere(doc)
      if (elsewhere)
        detail.revisionsElsewhere = {
          count: elsewhere,
          note: 'tracked changes in headers, footers, footnotes or endnotes (not listed); accept_changes / reject_changes with all: true or author / type / before include them',
        }
    }
    if (flagBool(args, 'styles')) detail.styles = listStyles(doc)
    if (flagBool(args, 'header-footer')) detail.headerFooter = headerFooterState(doc)
    if (flagBool(args, 'sections')) detail.sections = listSections(doc)
    if (flagBool(args, 'fields')) detail.fields = listFields(doc)
    if (flagBool(args, 'notes')) detail.notes = listNotes(doc)
    if (flagBool(args, 'properties')) detail.properties = listProperties(doc)
    return { summary: `${basename(path)}: ${count} blocks`, detail }
  } finally {
    closeDocument(doc)
  }
}

async function check(file: string | undefined, ctx: CommandContext): Promise<CommandResult> {
  const path = resolveInput(file, ctx)
  const source = readInput(path)
  const shown = await withholdInDocx(source, WITHHELD)
  if (shown !== source) warnHidden(ctx)
  const doc = await openDocument(source)
  try {
    const readable = shown === source ? doc : await openDocument(shown)
    try {
      return checkResult(path, checkDocument(doc, readable), DOCS_CHECKS)
    } finally {
      if (readable !== doc) closeDocument(readable)
    }
  } finally {
    closeDocument(doc)
  }
}

function trackFlag(args: Args): string | undefined {
  if (!flagBool(args, 'track')) return undefined
  return flagString(args, 'author')?.trim() || 'AI Assistant'
}

async function apply(
  file: string | undefined,
  args: Args,
  ctx: CommandContext,
): Promise<CommandResult> {
  const path = resolveInput(file, ctx)
  const { text, source } = readOpsInput(args, ctx)
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (err) {
    throw new CliError(
      EXIT.usage,
      `${source}: not valid JSON (${(err as Error).message})`,
      undefined,
      { reason: 'invalid_json' },
    )
  }
  const ops = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { ops?: unknown }).ops)
      ? (parsed as { ops: unknown[] }).ops
      : null
  if (!ops?.length)
    throw new CliError(EXIT.usage, `${source}: expected a non-empty array of ops`, undefined, {
      reason: 'invalid_argument',
    })
  const dryRun = flagBool(args, 'dry-run')
  const mode = batchMode(args)
  const trackAuthor = trackFlag(args)
  const input = readInput(path)
  const hidden = await hiddenPassages('docx', input)
  const attempt = async (refused: Refused, count: number) => {
    const doc = await openDocument(input)
    try {
      const outcome: DocOpsOutcome = await applyDocOps(
        doc,
        (ops as Record<string, unknown>[]).slice(0, count),
        {
          ctx,
          mode,
          refused,
          baseDir: source === 'stdin' ? undefined : dirname(source),
          ...(trackAuthor ? { trackAuthor } : {}),
        },
      )
      const write = outcome.results.length > 0 && (!dryRun || hidden.length > 0)
      return {
        ...outcome,
        blocks: doc.editor.state.doc.childCount,
        ...(write ? { bytes: await saveDocument(doc) } : {}),
      }
    } catch (err) {
      throw err instanceof CliError ? failedBatch(err, ops.length) : err
    } finally {
      closeDocument(doc)
    }
  }
  const { results, failures, blocks, bytes } = await keepingHidden(
    hidden,
    'docx',
    ops.length,
    attempt,
  )
  const counts = batchCounts(ops.length, results.length, failures.length)
  if (!results.length) {
    const first = failures[0]!
    throw new CliError(
      EXIT.usage,
      `no ops were applied: op ${first.index} (${first.op}) rejected: ${first.error}`,
      { failures, batch: counts },
      { reason: first.reason, suggestion: opSuggestion(first, 'docs') },
    )
  }
  if (dryRun) {
    return batchResult(
      {
        summary: `dry run: ${results.length} of ${ops.length} ops validated, nothing written`,
        detail: {
          plan: results.map((r) => `${r.index}: ${r.op}: ${r.output.split('\n')[0]}`),
        },
      },
      counts,
      failures,
    )
  }
  const output = resolveOutput(flagString(args, 'out'), ctx, {
    fallback: path,
    force: flagBool(args, 'force'),
    // in-place edits overwrite by design; --out onto another existing file needs --force
    fresh: flagString(args, 'out') !== undefined,
  })
  writeOutput(output, bytes!)
  return batchResult(
    {
      summary: `applied ${results.length} of ${ops.length} ops to ${basename(output)}`,
      outputPath: output,
      detail: { results, blocks },
    },
    counts,
    failures,
  )
}

const COMPARE_GRANULARITIES = ['word', 'char'] as const
const COMPARE_IGNORES = ['formatting', 'case', 'whitespace'] as const
/** an ISO 8601 timestamp, the shape Word writes in w:date */
const ISO_DATE =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/

function parseGranularity(spec: string | undefined): (typeof COMPARE_GRANULARITIES)[number] {
  if (spec === undefined) return 'word'
  const value = spec.trim().toLowerCase()
  if (!COMPARE_GRANULARITIES.includes(value as (typeof COMPARE_GRANULARITIES)[number])) {
    throw new CliError(
      EXIT.usage,
      `--granularity must be one of ${COMPARE_GRANULARITIES.join(', ')}`,
      { valid: [...COMPARE_GRANULARITIES] },
      { reason: 'invalid_argument', suggestion: 'use --granularity word' },
    )
  }
  return value as (typeof COMPARE_GRANULARITIES)[number]
}

function parseIgnore(spec: string | undefined): (typeof COMPARE_IGNORES)[number][] {
  if (spec === undefined) return []
  const out: (typeof COMPARE_IGNORES)[number][] = []
  for (const part of spec.split(',')) {
    const value = part.trim().toLowerCase()
    if (!value) continue
    if (!COMPARE_IGNORES.includes(value as (typeof COMPARE_IGNORES)[number])) {
      throw new CliError(
        EXIT.usage,
        `--ignore takes a comma-separated list of ${COMPARE_IGNORES.join(', ')}`,
        { valid: [...COMPARE_IGNORES] },
        { reason: 'invalid_argument', suggestion: 'use --ignore case,whitespace' },
      )
    }
    out.push(value as (typeof COMPARE_IGNORES)[number])
  }
  return out
}

function parseDate(spec: string | undefined): string {
  if (spec === undefined) return new Date().toISOString()
  const value = spec.trim()
  if (!ISO_DATE.test(value) || Number.isNaN(Date.parse(value))) {
    throw new CliError(
      EXIT.usage,
      '--date must be an ISO timestamp, e.g. 2026-10-16T00:00:00Z',
      undefined,
      { reason: 'invalid_argument', suggestion: 'use --date 2026-10-16T00:00:00Z' },
    )
  }
  return value
}

/**
 * The redline of two documents: the revised one with the differences marked as
 * tracked insertions and deletions, the way Word's Review > Compare writes it.
 */
async function compare(
  originalFile: string | undefined,
  revisedFile: string | undefined,
  args: Args,
  ctx: CommandContext,
): Promise<CommandResult> {
  const originalPath = resolveInput(originalFile, ctx)
  const revisedPath = resolveInput(revisedFile, ctx)
  const granularity = parseGranularity(flagString(args, 'granularity'))
  const ignore = parseIgnore(flagString(args, 'ignore'))
  const date = parseDate(flagString(args, 'date'))
  const author = flagString(args, 'author')?.trim() || DEFAULT_COMPARE_AUTHOR
  const output = resolveOutput(flagString(args, 'out'), ctx, {
    force: flagBool(args, 'force'),
    fresh: true,
  })
  const { bytes, summary } = await compareDocxFiles(
    readInput(originalPath),
    readInput(revisedPath),
    { author, date, granularity, ignore },
  )
  writeOutput(output, bytes)
  return {
    summary:
      `${basename(originalPath)} vs ${basename(revisedPath)}: ` +
      `${summary.insertedParagraphs} inserted, ${summary.deletedParagraphs} deleted, ` +
      `${summary.changedParagraphs} changed paragraph(s) in ${basename(output)}`,
    outputPath: output,
    detail: {
      original: originalPath,
      revised: revisedPath,
      output,
      insertions: summary.insertions,
      deletions: summary.deletions,
      inserted_paragraphs: summary.insertedParagraphs,
      deleted_paragraphs: summary.deletedParagraphs,
      changed_paragraphs: summary.changedParagraphs,
      unchanged_paragraphs: summary.unchangedParagraphs,
      author,
      date,
      granularity,
      ignored: ignore,
    },
  }
}

export { docsCommand } from './document-commands'
