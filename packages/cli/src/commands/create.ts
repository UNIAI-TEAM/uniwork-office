import { existsSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { flagBool, flagString } from '../args'
import { CREATE_TYPES } from '../document-options'
import { assertAllowed, resolveInput, resolveOutput, writeOutput } from '../fs'
import type { CsvTableOptions, TableInput } from '../formats/xlsx'
import { exportViaApp } from '../formats/app-export'
import { markdownToDocx } from '../formats/markdown'
import { columnLabel } from '@genoffice/xlsx-gateway/domain/cell-address'
import { readOpsInput } from '../ops-input'
import type { CommandContext, CommandDef } from '../registry'
import type { TxnResult } from '@genoffice/pptx-ops'
import { CliError, EXIT, type CommandResult } from '../result'
import { txnFailure, txnDetail } from './txn'

export const execute: CommandDef['run'] = async (args, ctx) => {
  const type = flagString(args, 'type')?.toLowerCase()
  if (!type)
    throw new CliError(EXIT.usage, 'missing --type <type>', undefined, {
      reason: 'missing_argument',
    })
  if (!(CREATE_TYPES as readonly string[]).includes(type)) {
    throw new CliError(
      EXIT.usage,
      `cannot create .${type} yet`,
      { supported: [...CREATE_TYPES] },
      { reason: 'unsupported', suggestion: 'pick a type from detail.supported' },
    )
  }
  if (type !== 'pptx' && (flagBool(args, 'audit') || args.flags['render'] !== undefined)) {
    throw new CliError(
      EXIT.usage,
      '--render and --audit preview a built deck; they go with --type pptx',
      undefined,
      { reason: 'invalid_argument' },
    )
  }
  const output = resolveOutput(flagString(args, 'out'), ctx, {
    force: flagBool(args, 'force'),
    fresh: true,
  })
  if (type === 'pdf') {
    const from = flagString(args, 'from')
    if (!from)
      throw new CliError(EXIT.usage, 'pdf needs --from <document>', undefined, {
        reason: 'missing_argument',
      })
    const source = resolveInput(from, ctx)
    const r = await exportViaApp(source, 'pdf', output, { env: ctx.env, log: ctx.log })
    return {
      summary: `created ${basename(output)}`,
      outputPath: output,
      detail: { via: 'genoffice --headless-export', summary: r.summary },
    }
  }
  if (type === 'docx') {
    const r = await createDocx(args, ctx)
    writeOutput(output, r.bytes)
    return { summary: `created ${basename(output)}`, outputPath: output, detail: r.detail }
  }
  if (type === 'xlsx') {
    const r = await createXlsx(args, ctx, output)
    return {
      summary: `created ${basename(output)} (${r.sheets} sheets)`,
      outputPath: output,
      detail: r,
    }
  }
  const result =
    flagString(args, 'spec') !== undefined
      ? await createPptxFromSpec(args, ctx)
      : await createPptx(args, ctx)
  writeOutput(output, result.bytes)
  const detail: Record<string, unknown> = { ...result.detail }
  // The deck is already on disk: a preview or audit failure must not turn the
  // command into an error that hides outputPath.
  if (flagBool(args, 'audit')) {
    try {
      const { auditDeckBytes, deckAuditDetail } = await import('../formats/slide-spec')
      detail.audit = deckAuditDetail(await auditDeckBytes(result.bytes))
    } catch (err) {
      ctx.warn({
        code: 'audit_failed',
        message: `deck written; audit failed: ${errorMessage(err)}`,
      })
    }
  }
  const renderFlag = args.flags['render']
  if (renderFlag !== undefined) {
    try {
      const { outputDirectory, renderToPngs } = await import('../formats/render')
      const dir =
        typeof renderFlag === 'string'
          ? outputDirectory(renderFlag, ctx)
          : assertAllowed(
              join(dirname(output), `${basename(output, extname(output))}-previews`),
              ctx.env,
              'write',
            )
      const files = await renderToPngs(output, ctx, { outDir: dir, scale: 1, log: ctx.log })
      detail.previews = files.map(({ page, ...f }) => ({ slide: page, ...f }))
    } catch (err) {
      ctx.warn({
        code: 'render_failed',
        message: `deck written; preview render failed: ${errorMessage(err)}`,
      })
    }
  }
  return {
    summary: `created ${basename(output)} (${result.slides} slides)`,
    outputPath: output,
    detail,
  }
}

async function createPptx(
  args: Parameters<CommandDef['run']>[0],
  ctx: CommandContext,
): Promise<{ bytes: Uint8Array; slides: number; detail: CommandResult['detail'] }> {
  const { applyOps, blankDeck, inlineLocalFiles, parseOps, saveDeck } =
    await import('../formats/pptx')
  const { text, source } = readOpsInput(args, ctx)
  const ops = inlineLocalFiles(parseOps(text, source), ctx)
  const opened = await blankDeck()
  // One transaction per op: the executor validates a batch against the
  // pre-transaction deck, so slides added earlier in the list would not yet
  // exist for later ops. Nothing is written unless every op applies.
  const records: NonNullable<TxnResult['records']> = []
  for (const [index, op] of ops.entries()) {
    const r = applyOps(opened, [op], { isolation: 'atomic' })
    if (!r.applied) throw txnFailure(r, index)
    records.push(...(r.records ?? []))
  }
  return {
    bytes: await saveDeck(opened),
    slides: opened.deck.slides.length,
    detail: txnDetail({ applied: true, records }),
  }
}

async function createPptxFromSpec(
  args: Parameters<CommandDef['run']>[0],
  ctx: CommandContext,
): Promise<{ bytes: Uint8Array; slides: number; detail: CommandResult['detail'] }> {
  const { buildDeckFromDir, buildDeckFromSpec, stageContext } =
    await import('../formats/slide-spec')
  const spec = flagString(args, 'spec')!
  const next =
    'genoffice slides audit <file> for the geometry audit; genoffice slides render <file> --out <dir> for PNGs; genoffice slides replace <file> --slide n --spec <page.json> to rebuild one page'
  const outlinePath = flagString(args, 'outline')
  const dir = spec === '-' ? null : specDirectory(spec, ctx)
  if (dir) {
    const stage = stageContext(dir, ctx, outlinePath ? resolveInput(outlinePath, ctx) : undefined)
    const built = await buildDeckFromDir(dir, ctx, stage)
    return {
      bytes: built.bytes,
      slides: built.pages,
      detail: {
        via: 'deck spec directory',
        files: built.files.map((f) => basename(f)),
        issues: built.issues,
        imageFailures: built.imageFailures,
        outline: stage.outline
          ? { file: stage.outline.file, findings: built.outlineFindings }
          : null,
        style: stage.style ? { file: stage.style.file, offPalette: built.offPalette } : null,
        notes: stage.notes,
        next,
      },
    }
  }
  if (outlinePath)
    throw new CliError(EXIT.usage, '--outline goes with --spec <directory>', undefined, {
      reason: 'invalid_argument',
    })
  const source = spec === '-' ? 'stdin' : resolveInput(spec, ctx)
  const text =
    spec === '-' ? (ctx.stdin ?? readFileSync(0, 'utf-8')) : readFileSync(source, 'utf-8')
  const built = await buildDeckFromSpec(
    text,
    source,
    ctx,
    spec === '-' ? undefined : dirname(source),
  )
  return {
    bytes: built.bytes,
    slides: built.pages,
    detail: { via: 'deck spec', issues: built.issues, imageFailures: built.imageFailures, next },
  }
}

function specDirectory(spec: string, ctx: CommandContext): string | null {
  const abs = isAbsolute(spec) ? spec : resolve(ctx.cwd, spec)
  if (!existsSync(abs) || !statSync(abs).isDirectory()) return null
  return assertAllowed(abs, ctx.env, 'read')
}

async function createXlsx(
  args: Parameters<CommandDef['run']>[0],
  ctx: CommandContext,
  output: string,
): Promise<Record<string, unknown>> {
  const from = flagString(args, 'from')
  if (!from)
    throw new CliError(EXIT.usage, 'xlsx needs --from <data.csv|table.json>', undefined, {
      reason: 'missing_argument',
    })
  const source = resolveInput(from, ctx)
  const decimal = flagString(args, 'decimal')
  if (decimal !== undefined && decimal !== ',' && decimal !== '.') {
    throw new CliError(EXIT.usage, `--decimal must be "," or ".", got "${decimal}"`, undefined, {
      reason: 'invalid_argument',
    })
  }
  const { additionPlan, blankWorkbook, cellEditsFromTable, writeWorkbook } =
    await import('../formats/xlsx')
  const tables = await readTables(source, { decimal })
  const [first, ...rest] = tables
  if (!first)
    throw new CliError(EXIT.usage, `${from}: no sheets`, undefined, { reason: 'invalid_argument' })
  const edits = tables.flatMap((t) => cellEditsFromTable(t.name, t.rows, t.formats))
  let r = await writeWorkbook(await blankWorkbook(first.name), edits, output, {
    plan: additionPlan(
      first.name,
      rest.map((t) => t.name),
    ),
  })
  if (flagBool(args, 'header')) {
    const { runWorkbookDsl } = await import('../formats/xlsx-dsl')
    const ops = tables.flatMap((t) => headerOps(t))
    const dsl = await runWorkbookDsl(readFileSync(output), ops, first.name, ctx, {
      sourcePath: output,
    })
    const w = await writeWorkbook(readFileSync(output), dsl.edits, output, {
      plan: dsl.sheetPlan,
      structuralOps: dsl.structuralOps,
      renames: dsl.renames,
      gateway: dsl.gateway,
    })
    r = {
      ...r,
      warning: r.warning ?? w.warning,
      formulaError: r.formulaError ?? w.formulaError,
      dependentsWarning: r.dependentsWarning ?? w.dependentsWarning,
    }
    for (const note of w.notes ?? []) ctx.warn(note)
  }

  if (r.warning) ctx.warn({ code: 'formulas_not_cached', message: r.warning })
  if (r.formulaError) ctx.warn({ code: 'formula_errors', message: r.formulaError })
  if (r.dependentsWarning)
    ctx.warn({ code: 'dependents_not_recalculated', message: r.dependentsWarning })
  return {
    sheets: tables.length,
    cells: r.cells,
    formulas: r.formulas,
    cached_values: r.cachedValues,
  }
}

/** Freeze row 1 and filter the used range: what Excel's own import wizard does for a header row. */
function headerOps(table: TableInput): Record<string, unknown>[] {
  const width = table.rows.reduce((max, row) => Math.max(max, row.length), 0)
  if (table.rows.length < 1 || width < 1) return []
  const range = `A1:${columnLabel(width - 1)}${Math.max(table.rows.length, 2)}`
  return [
    { op: 'set_freeze', sheet: table.name, rows: 1, columns: 0 },
    { op: 'set_filter', sheet: table.name, range },
  ]
}

async function readTables(source: string, opts: CsvTableOptions = {}): Promise<TableInput[]> {
  const { sheetNameFromStem } = await import('../formats/csv')
  const sheetName = sheetNameFromStem(basename(source, extname(source)))
  if (extname(source).toLowerCase() === '.csv') {
    const { csvTable } = await import('../formats/xlsx')
    return [csvTable(readFileSync(source), sheetName, opts)]
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(source, 'utf-8'))
  } catch (err) {
    throw new CliError(
      EXIT.usage,
      `${source}: not valid JSON (${(err as Error).message})`,
      undefined,
      { reason: 'invalid_json' },
    )
  }
  if (Array.isArray(parsed)) return [{ name: sheetName, rows: parsed as TableInput['rows'] }]
  const sheets = (parsed as { sheets?: unknown })?.sheets
  if (!Array.isArray(sheets) || sheets.length === 0) {
    throw new CliError(
      EXIT.usage,
      `${source}: expected a 2-D array or { "sheets": [{ "name", "rows" }] }`,
      undefined,
      { reason: 'invalid_argument' },
    )
  }
  return sheets.map((s, i) => {
    const t = s as Partial<TableInput>
    if (typeof t.name !== 'string' || !Array.isArray(t.rows)) {
      throw new CliError(EXIT.usage, `${source}: sheets[${i}] needs "name" and "rows"`)
    }
    return { name: t.name, rows: t.rows }
  })
}

async function createDocx(
  args: Parameters<CommandDef['run']>[0],
  ctx: CommandContext,
): Promise<{ bytes: Uint8Array; detail: Record<string, unknown> }> {
  const from = flagString(args, 'from')
  if (!from)
    throw new CliError(EXIT.usage, 'docx needs --from <content.md|fragment.html>', undefined, {
      reason: 'missing_argument',
    })
  const blankOptions = flagBool(args, 'no-generator-fields')
    ? { omitGeneratorFields: true }
    : undefined
  const source = resolveInput(from, ctx)
  const text = readFileSync(source, 'utf-8')
  const ext = extname(source).toLowerCase()
  if (ext === '.md' || ext === '.markdown') {
    return {
      bytes: await markdownToDocx(text, { file: source, ctx }, blankOptions),
      detail: { source: 'markdown' },
    }
  }
  if (ext === '.html' || ext === '.htm') {
    const { blankDocument, closeDocument, fillFromHtml, saveDocument } =
      await import('../formats/docx')
    const doc = await blankDocument(blankOptions)
    try {
      const blocks = fillFromHtml(doc, text)
      return { bytes: await saveDocument(doc), detail: { source: 'html', blocks } }
    } finally {
      closeDocument(doc)
    }
  }
  throw new CliError(
    EXIT.usage,
    `docx --from needs a .md or .html file, got ${ext || 'no extension'}`,
    undefined,
    { reason: 'unsupported' },
  )
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export { createCommand } from './document-commands'
