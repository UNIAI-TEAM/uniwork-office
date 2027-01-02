import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { flagBool, flagString } from '../args'
import {
  applyOps,
  describeDeck,
  listDeckComments,
  PREVIEW_CHARS,
  inlineLocalFiles,
  openDeck,
  parseOps,
  saveDeck,
  type DeckSummary,
  type ElementSummary,
  type PictureSource,
} from '../formats/pptx'
import { previewChars } from '../preview'
import {
  hiddenPassages,
  lostPassage,
  withholdInPptx,
} from '@genoffice/file-parse/hidden-in-package'
import { assertKept, keepingHidden, warnHidden, type Refused } from '../hidden'
import { readInput, resolveInput, resolveOutput, writeOutput } from '../fs'
import { outputDirectory, parseScale, renderToPngs } from '../formats/render'
import {
  auditDeckBytes,
  checkPageSpec,
  deckAuditDetail,
  findStageFiles,
  pageIndexOf,
  replaceSlideFromSpec,
  stageContext,
} from '../formats/slide-spec'
import { parseOutline } from '@genoffice/pipelines/slides'
import { readOpsInput } from '../ops-input'
import type { TxnResult } from '@genoffice/pptx-ops'
import type { CommandContext, CommandDef } from '../registry'
import { CliError, EXIT, type CommandResult } from '../result'
import { txnDetail, txnFailure } from './txn'
import { batchCounts, batchMode, batchResult, failedBatch } from '../batch'
import type { OpFailure } from '../op-errors'
import { emuPer, isReadUnit, READ_UNITS, type ReadUnit } from '../length-units'

export const execute: CommandDef['run'] = async (args, ctx) => {
  const [verb, file] = args.positionals
  switch (verb) {
    case 'read':
      return read(file, args, ctx)
    case 'apply':
      return apply(file, args, ctx)
    case 'audit':
      return audit(file, args, ctx)
    case 'render':
      return render(file, args, ctx)
    case 'check':
      return check(file, args, ctx)
    case 'replace':
      return replace(file, args, ctx)
    default:
      throw new CliError(
        EXIT.usage,
        'expected "slides read|apply|audit|render|replace <file.pptx>" or "slides check <outline.json|page.json>"',
        undefined,
        {
          reason: verb === undefined ? 'missing_argument' : 'invalid_argument',
          suggestion: 'run `genoffice help slides`',
        },
      )
  }
}

function slideFlag(args: Parameters<CommandDef['run']>[0], count: number): number | undefined {
  const index = slideFlagValue(args)
  if (index === undefined) return undefined
  if (index >= count) {
    throw new CliError(
      EXIT.usage,
      `--slide out of range (0-${count - 1})`,
      { valid_range: [0, count - 1] },
      { reason: 'out_of_range', suggestion: `use a 0-based index between 0 and ${count - 1}` },
    )
  }
  return index
}

/**
 * `--slide` as a 0-based index, before any file is opened: a malformed value
 * (a shell loop that pasted "2 03") is reported as such, not as a missing file
 * or an out-of-range slide.
 */
function slideFlagValue(args: Parameters<CommandDef['run']>[0]): number | undefined {
  const only = flagString(args, 'slide')
  if (only === undefined) return undefined
  const index = Number(only)
  if (!/^\d+$/.test(only.trim()) || !Number.isInteger(index) || index < 0) {
    throw new CliError(
      EXIT.usage,
      `--slide must be one 0-based slide index (e.g. --slide 2), got "${only}"`,
      undefined,
      { reason: 'invalid_argument' },
    )
  }
  return index
}

async function read(
  file: string | undefined,
  args: Parameters<CommandDef['run']>[0],
  ctx: CommandContext,
): Promise<CommandResult> {
  const unit = unitsFlag(args)
  const path = resolveInput(file, ctx)
  const source = readInput(path)
  const readable = await withholdInPptx(source)
  if (readable !== source) warnHidden(ctx)
  const opened = await openDeck(readable)
  const index = slideFlag(args, opened.deck.slides.length)
  const deck = describeDeck(
    opened,
    index,
    flagBool(args, 'full'),
    previewChars(args, PREVIEW_CHARS),
    flagBool(args, 'layouts'),
    unit,
  )
  const listed = flagBool(args, 'comments')
    ? listDeckComments(opened, index, previewChars(args, PREVIEW_CHARS))
    : undefined
  const saved = flagBool(args, 'pictures')
    ? savePictures(opened, deck, outputDirectory(flagString(args, 'pictures'), ctx, 'pictures'))
    : undefined
  return {
    summary: `${basename(path)}: ${deck.slides} slides${deck.layouts ? `, ${deck.layouts.length} layouts` : ''}${saved ? `, ${saved.files} picture file(s) saved to ${saved.dir}` : ''}`,
    ...(saved ? { outputPath: saved.dir } : {}),
    detail: {
      ...deck,
      units: `${unitsNote(unit)}; slide ids s_<n> and element ids e_* are durable op targets; layouts[].name/index feed addSlideWithLayout`,
      ...(listed ? { comments: listed.comments } : {}),
      ...(listed && listed.comments.length < listed.total
        ? {
            commentsNote: `${listed.comments.length} of ${listed.total} comments listed; read one slide with --slide for all of its own`,
          }
        : {}),
    },
  }
}

/** Writes each picture's source file once and names the saved copy on every summary that uses it. */
function savePictures(
  opened: Awaited<ReturnType<typeof openDeck>>,
  deck: DeckSummary,
  dir: string,
): { dir: string; files: number } {
  mkdirSync(dir, { recursive: true })
  const saved = new Map<string, string>()
  const names = new Set<string>()
  const save = (source: PictureSource | undefined) => {
    if (!source) return
    let out = saved.get(source.file)
    if (!out) {
      const bytes = opened.archive.readBytes(source.file)
      if (!bytes) return
      let name = basename(source.file)
      // another file of that name in the folder is the user's and is never replaced
      const holdsOther = () => {
        const there = join(dir, name)
        return existsSync(there) && !readFileSync(there).equals(bytes)
      }
      for (let n = 2; names.has(name.toLowerCase()) || holdsOther(); n++)
        name = `${n}-${basename(source.file)}`
      names.add(name.toLowerCase())
      out = join(dir, name)
      writeOutput(out, bytes)
      saved.set(source.file, out)
    }
    source.path = out
  }
  const walk = (el: ElementSummary) => {
    save(el.picture)
    if (el.fill?.type === 'image') save(el.fill)
    for (const child of el.children ?? []) walk(child)
  }
  for (const page of deck.pages) {
    if (page.background?.type === 'image') save(page.background)
    for (const el of page.elements) walk(el)
  }
  return { dir, files: saved.size }
}

function unitsFlag(args: Parameters<CommandDef['run']>[0]): ReadUnit {
  const value = flagString(args, 'units')
  if (value === undefined) return 'emu'
  if (!isReadUnit(value)) {
    throw new CliError(
      EXIT.usage,
      `--units must be one of ${READ_UNITS.join(', ')}, got "${value}"`,
      { valid_values: READ_UNITS },
      { reason: 'invalid_argument' },
    )
  }
  return value
}

function unitsNote(unit: ReadUnit): string {
  if (unit === 'emu') return 'EMU (914400 per inch)'
  const dpi = unit === 'px' ? ' at 96 dpi' : ''
  return `${unit}${dpi} (${emuPer(unit)} EMU each; box and size carry unit: "${unit}"); ops take the same lengths as strings such as "1.5${unit}"`
}

async function apply(
  file: string | undefined,
  args: Parameters<CommandDef['run']>[0],
  ctx: CommandContext,
): Promise<CommandResult> {
  const path = resolveInput(file, ctx)
  const mode = batchMode(args)
  const { text, source } = readOpsInput(args, ctx)
  const ops = inlineLocalFiles(parseOps(text, source), ctx)
  const input = readInput(path)
  const hidden = await hiddenPassages('pptx', input)
  const dryRun = flagBool(args, 'dry-run')
  // One transaction per op, as `create` does: the executor validates a batch
  // against the pre-transaction deck, so a slide added by op 0 would not exist
  // for op 1 in a single transaction. Atomic still means nothing is written
  // unless every op applied; the other modes keep what applied and report the rest.
  const attempt = async (refused: Refused, count: number) => {
    const opened = await openDeck(input)
    const records: NonNullable<TxnResult['records']> = []
    const failures: NonNullable<TxnResult['failures']> = []
    // dry-run plan lines keep the caller's op index, so they line up with failures
    const plan: string[] = []
    let applied = 0
    for (const [index, op] of ops.slice(0, count).entries()) {
      const refusal = refused.get(index)
      const r: TxnResult =
        refusal === undefined
          ? // the op's own isolation mode, so a per_op failure is not worded as an atomic rollback
            applyOps(opened, [op], {
              isolation: mode === 'atomic' ? 'atomic' : 'per_op',
              keepWithheld: true,
            })
          : { applied: false, failures: [{ index: 0, op, error: refusal }] }
      if (r.applied) {
        applied++
        records.push(...(r.records ?? []))
        const slide = r.records?.[0]?.slideId
        plan.push(`${index}: ${op.op}${slide ? ` on ${slide}` : ''}`)
        continue
      }
      if (mode === 'atomic') throw failedBatch(txnFailure(r, index), ops.length)
      failures.push(...(r.failures ?? []).map((f) => ({ ...f, index })))
      if (mode === 'stop_on_error') break
    }
    const write = applied > 0 && (!dryRun || hidden.length > 0)
    return {
      records,
      failures,
      plan,
      applied,
      ...(write ? { bytes: await saveDeck(opened) } : {}),
    }
  }
  const { records, failures, plan, applied, bytes } = await keepingHidden(
    hidden,
    'pptx',
    ops.length,
    attempt,
  )
  const r: TxnResult = { applied: records.length > 0, records, failures }
  const counts = batchCounts(ops.length, applied, failures.length)
  const finish = (base: CommandResult): CommandResult => {
    const { failures: classified, ...detail } = txnDetail(r)
    return batchResult({ ...base, detail }, counts, (classified as OpFailure[] | undefined) ?? [])
  }
  if (!applied) throw failedBatch(txnFailure(r), ops.length)
  if (dryRun) {
    // the batch ran on the in-memory deck only: nothing is applied to the file
    r.applied = false
    r.dryRun = true
    r.plan = plan
    return finish({ summary: `dry run: ${applied} of ${ops.length} ops validated` })
  }
  const output = resolveOutput(flagString(args, 'out'), ctx, {
    fallback: path,
    force: flagBool(args, 'force'),
    // in-place edits overwrite by design; --out onto another existing file needs --force
    fresh: flagString(args, 'out') !== undefined,
  })
  writeOutput(output, bytes!)
  return finish({
    summary: `applied ${applied} of ${ops.length} ops to ${basename(output)}`,
    outputPath: output,
  })
}

/** Geometry audit per slide: out of bounds, text overflow, overlapping content, with durable ids. */
async function audit(
  file: string | undefined,
  args: Parameters<CommandDef['run']>[0],
  ctx: CommandContext,
): Promise<CommandResult> {
  const path = resolveInput(file, ctx)
  const bytes = readInput(path)
  const opened = await openDeck(bytes)
  const index = slideFlag(args, opened.deck.slides.length)
  const pages = await auditDeckBytes(bytes, index)
  const { counts, issues, slides } = deckAuditDetail(pages)
  const failing = pages.filter((p) => p.issues.length > 0)
  return {
    summary: failing.length
      ? `${basename(path)}: ${counts.error + counts.warning} issue(s) on ${failing.length} of ${pages.length} slide(s)`
      : `${basename(path)}: ${pages.length} slide(s), no layout issues`,
    detail: {
      issues,
      counts,
      slides,
      metrics: METRICS_NOTE,
      ids: 'element ids match `slides read` / `slides apply` targets; `suggest` is a setTransform op (EMU) for `slides apply`',
    },
  }
}

/**
 * Findings for one deck-flow artifact: an outline (core hook + page plan) or a
 * single page spec, told apart by their shape. Errors exit 1 so a script can
 * gate on them; warnings are advice.
 */
const METRICS_NOTE =
  'text is measured in its font when this machine has the family, by heuristic glyph widths otherwise'

async function check(
  file: string | undefined,
  args: Parameters<CommandDef['run']>[0],
  ctx: CommandContext,
): Promise<CommandResult> {
  const path = resolveInput(file, ctx)
  const text = readFileSync(path, 'utf-8')
  const dir = dirname(path)
  if (looksLikeOutline(text)) {
    const r = parseOutline(text)
    if (!r.ok) {
      throw new CliError(EXIT.usage, `${basename(path)}: ${r.error}`, undefined, {
        reason: 'invalid_argument',
      })
    }
    const errors = r.issues.filter((i) => i.level === 'error')
    const style = findStageFiles(dir, ctx).style
    const detail = {
      kind: 'outline',
      pages: r.outline.pages.length,
      issues: r.issues,
      notes: style
        ? []
        : ['no style.md beside the outline: write the style sheet before the pages'],
      next: 'write pages/01.json … one file per outline page, running `genoffice slides check <page.json>` on each',
    }
    if (errors.length) {
      throw new CliError(
        EXIT.usage,
        `${basename(path)}: ${errors.length} error(s) in the outline`,
        detail,
      )
    }
    return {
      summary: `${basename(path)}: ${r.outline.pages.length} pages, ${r.issues.length ? `${r.issues.length} warning(s)` : 'no findings'}`,
      detail,
    }
  }
  const explicit = flagString(args, 'outline')
  const stage = stageContext(dir, ctx, explicit ? resolveInput(explicit, ctx) : undefined)
  const page = pageFlagValue(args) ?? pageIndexOf(path)
  const r = await checkPageSpec(text, path, ctx, { context: stage, page })
  const outline = r.stage?.outline ?? []
  const offPalette = r.stage?.offPalette ?? []
  const count =
    r.warnings.length + r.imageFailures.length + r.audit.length + outline.length + offPalette.length
  const detail = {
    kind: 'page',
    page,
    warnings: r.warnings,
    imageFailures: r.imageFailures,
    audit: r.audit,
    outline: stage.outline ? { file: stage.outline.file, findings: outline } : null,
    style: stage.style
      ? {
          file: stage.style.file,
          offPalette,
          ...(offPalette.length
            ? {
                note: 'colors the style sheet does not name; add them to style.md or use the palette',
              }
            : {}),
        }
      : null,
    notes: stage.notes,
    metrics: METRICS_NOTE,
  }
  const errors = outline.filter((o) => o.level === 'error')
  if (errors.length) {
    throw new CliError(
      EXIT.usage,
      `${basename(path)}: ${errors.length} error(s) against ${basename(stage.outline!.file)} pages[${page}]`,
      detail,
    )
  }
  return {
    summary: count
      ? `${basename(path)}: ${count} finding(s)`
      : `${basename(path)}: page builds clean`,
    detail,
  }
}

function pageFlagValue(args: Parameters<CommandDef['run']>[0]): number | undefined {
  const raw = flagString(args, 'page')
  if (raw === undefined) return undefined
  if (!/^\d+$/.test(raw.trim())) {
    throw new CliError(
      EXIT.usage,
      `--page must be one 0-based outline index (e.g. --page 2), got "${raw}"`,
      undefined,
      { reason: 'invalid_argument' },
    )
  }
  return Number(raw)
}

function looksLikeOutline(text: string): boolean {
  try {
    const v = JSON.parse(text) as Record<string, unknown> | null
    if (!v || typeof v !== 'object' || Array.isArray(v) || !Array.isArray(v.pages)) return false
    // a multi-page deck spec also has "pages", but its entries carry elements, not briefs
    return !v.pages.some((p) => p && typeof p === 'object' && 'elements' in (p as object))
  } catch {
    return false
  }
}

/** One page rebuilt from its spec in place of slide --slide; the other slides keep their ids and content. */
async function replace(
  file: string | undefined,
  args: Parameters<CommandDef['run']>[0],
  ctx: CommandContext,
): Promise<CommandResult> {
  if (slideFlagValue(args) === undefined)
    throw new CliError(EXIT.usage, 'missing --slide <n>', undefined, { reason: 'missing_argument' })
  const path = resolveInput(file, ctx)
  const specFile = flagString(args, 'spec')
  if (!specFile)
    throw new CliError(EXIT.usage, 'missing --spec <page.json>', undefined, {
      reason: 'missing_argument',
    })
  const specPath = resolveInput(specFile, ctx)
  const input = readInput(path)
  const hidden = await hiddenPassages('pptx', input)
  const opened = await openDeck(input)
  const index = slideFlag(args, opened.deck.slides.length)!
  const explicit = flagString(args, 'outline')
  const stage = stageContext(
    dirname(specPath),
    ctx,
    explicit ? resolveInput(explicit, ctx) : undefined,
  )
  const r = await replaceSlideFromSpec(
    opened,
    index,
    readFileSync(specPath, 'utf-8'),
    specPath,
    ctx,
    stage,
  )
  const output = resolveOutput(flagString(args, 'out'), ctx, {
    fallback: path,
    force: flagBool(args, 'force'),
    fresh: flagString(args, 'out') !== undefined,
  })
  const bytes = await saveDeck(opened)
  if (hidden.length > 0) assertKept(lostPassage(hidden, await hiddenPassages('pptx', bytes)))
  writeOutput(output, bytes)
  return {
    summary: `replaced slide ${index} of ${basename(output)} from ${basename(specPath)}`,
    outputPath: output,
    detail: {
      slide: index,
      issues: r.warnings,
      imageFailures: r.imageFailures,
      outline: stage.outline
        ? { file: stage.outline.file, findings: r.stage?.outline ?? [] }
        : null,
      offPalette: r.stage?.offPalette ?? [],
      notes: stage.notes,
      next: 'element ids on the rebuilt slide are new: run `genoffice slides read` before targeting them',
    },
  }
}

/** One PNG per slide, through the app's PDF export (hidden GenOffice process) and pdfium. */
async function render(
  file: string | undefined,
  args: Parameters<CommandDef['run']>[0],
  ctx: CommandContext,
): Promise<CommandResult> {
  const path = resolveInput(file, ctx)
  const outDir = outputDirectory(flagString(args, 'out'), ctx)
  const scale = parseScale(flagString(args, 'scale'))
  const opened = await openDeck(readInput(path))
  const only = slideFlag(args, opened.deck.slides.length)
  const files = await renderToPngs(path, ctx, { outDir, scale, only, log: ctx.log })
  return {
    summary: `rendered ${files.length} slide(s) to ${outDir}`,
    outputPath: outDir,
    detail: { files: files.map(({ page, ...f }) => ({ slide: page, ...f })) },
  }
}

export { slidesCommand } from './document-commands'
