import type { PdfTarget } from '../formats/pdf'
import { mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join } from 'node:path'
import { flagBool, flagString, type ParsedArgs } from '../args'
import { convertHwp } from '../formats/hwp'
import { openSync, closeSync, fstatSync, readSync } from 'node:fs'
import { exportViaApp } from '../formats/app-export'
import { htmlToMarkdown, markdownToDocx, markdownToHtml } from '../formats/markdown'
import { ROUTES, appTarget, describeRoutes } from '../document-options'
import { extension, readInput, resolveInput, resolveOutput, writeOutput } from '../fs'
import type { CommandContext, CommandDef } from '../registry'
import { CliError, EXIT } from '../result'

function isLegacyOfficeRoute(from: string, to: string): boolean {
  return (
    ((from === 'doc' || from === 'dot') && to === 'docx') ||
    (from === 'ppt' && to === 'pptx') ||
    (from === 'xls' && to === 'xlsx')
  )
}

export const execute: CommandDef['run'] = async (args, ctx) => {
  const input = resolveInput(args.positionals[0], ctx)
  const from = extension(input)
  const to = flagString(args, 'to')?.toLowerCase()
  if (!to)
    throw new CliError(EXIT.usage, 'missing --to <format>', undefined, {
      reason: 'missing_argument',
    })
  const targets = ROUTES[from]
  if (!targets?.includes(to)) {
    throw new CliError(
      EXIT.usage,
      `cannot convert .${from} to .${to}`,
      { supported: describeRoutes() },
      { reason: 'unsupported', suggestion: 'pick a route from detail.supported' },
    )
  }
  const outFlag = flagString(args, 'out')
  if (
    ((from === 'pdf' && (to === 'md' || to === 'html')) ||
      isLegacyOfficeRoute(from, to) ||
      from === 'ods' ||
      from === 'ots' ||
      from === 'odt' ||
      from === 'ott' ||
      from === 'odp' ||
      from === 'otp' ||
      from === 'hwp' ||
      from === 'hwpx') &&
    outFlag &&
    extension(outFlag) !== to
  ) {
    throw new CliError(
      EXIT.usage,
      `output file for .${from} conversion must end with .${to}: ${outFlag}`,
      { expected_extension: `.${to}` },
      {
        reason: 'invalid_argument',
        suggestion: `pass an --out path ending in .${to}`,
      },
    )
  }
  // before run(): the sidecar and app routes write the output themselves
  const output = resolveOutput(outFlag, ctx, {
    fallback: join(dirname(input), `${basename(input, extname(input))}.${to}`),
    force: flagBool(args, 'force'),
    fresh: true,
  })
  if (samePath(input, output))
    throw new CliError(EXIT.usage, `output path must differ from the input: ${output}`, undefined, {
      reason: 'invalid_argument',
      suggestion: 'pass a different --out',
    })
  const result = await run(input, from, to, output, args, ctx)
  if (result.bytes) writeOutput(output, result.bytes)
  return {
    summary: `converted ${basename(input)} → ${basename(output)}`,
    outputPath: output,
    detail: result.detail,
  }
}

function samePath(a: string, b: string): boolean {
  const real = (p: string) => {
    try {
      return realpathSync.native(p)
    } catch {
      return join(realpathSync.native(dirname(p)), basename(p))
    }
  }
  const [x, y] = [real(a), real(b)]
  if (process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y) return true
  // Different names can still refer to the same file through a hard link.
  const target = statSync(b, { bigint: true, throwIfNoEntry: false })
  if (!target?.ino) return false
  const source = statSync(a, { bigint: true })
  return source.dev === target.dev && source.ino === target.ino
}

interface Produced {
  bytes?: Uint8Array
  detail: Record<string, unknown>
}

async function run(
  input: string,
  from: string,
  to: string,
  output: string,
  args: ParsedArgs,
  ctx: CommandContext,
): Promise<Produced> {
  const password = flagString(args, 'password')
  if (from === 'pdf' && (to === 'md' || to === 'html')) {
    return convertPdfViaDocx(input, to, password, ctx)
  }
  if (from === 'hwp' || from === 'hwpx') {
    const fd = openSync(input, 'r')
    try {
      const info = fstatSync(fd)
      if (!info.isFile() || info.size > 200 * 1024 * 1024)
        throw new CliError(
          EXIT.conversion,
          'Hancom input must be a regular file of at most 200 MiB.',
          { reason: 'input-too-large' },
        )
      const bytes = Buffer.allocUnsafe(info.size)
      for (let offset = 0; offset < bytes.length;) {
        const n = readSync(fd, bytes, offset, bytes.length - offset, offset)
        if (!n) throw new CliError(EXIT.file, 'Hancom file changed while reading.')
        offset += n
      }
      return convertHwp(bytes)
    } finally {
      closeSync(fd)
    }
  }
  const viaApp = appTarget(from, to)
  if (viaApp === 'html' && from === 'docx') {
    const { withholdInDocx } = await import('@genoffice/file-parse/hidden-in-package')
    const docx = readInput(input)
    const readable = await withholdInDocx(docx)
    if (readable !== docx) {
      warnHidden(ctx)
      return exportDocxHtml(readable, input, ctx)
    }
  }
  if (viaApp) {
    const r = await exportViaApp(input, viaApp, output, { env: ctx.env, log: ctx.log })
    return { detail: { via: 'genoffice --headless-export', summary: r.summary } }
  }
  if (from === 'pdf') {
    const r = await convertPdfOrThrow(input, to as PdfTarget, password, ctx)
    return { bytes: r.bytes, detail: { pages: r.pages, warnings: r.warnings } }
  }
  if (from === 'md' || from === 'markdown') {
    const text = Buffer.from(readInput(input)).toString('utf-8')
    const title = basename(input, extname(input))
    if (to === 'html') {
      return { bytes: Buffer.from(await markdownToHtml(text, title), 'utf-8'), detail: { title } }
    }
    return { bytes: await markdownToDocx(text, { file: input, ctx }), detail: { title } }
  }
  if (from === 'csv') {
    const { csvToXlsx, sheetNameFromStem } = await import('../formats/csv')
    const sheet = sheetNameFromStem(basename(input, extname(input)))
    return { bytes: await csvToXlsx(readInput(input), sheet), detail: { sheet } }
  }
  if (to === 'csv') {
    const { sheetToCsv } = await import('../formats/xlsx')
    const { csv, ...detail } = await sheetToCsv(input, {
      sheet: flagString(args, 'sheet'),
      neutralizeFormulas: flagBool(args, 'neutralize-formulas'),
    })
    if (detail.hidden > 0) warnHidden(ctx)
    // UTF-8 BOM, as the app writes it, so Excel opens the file without a wizard
    return { bytes: Buffer.from('\ufeff' + csv, 'utf-8'), detail }
  }
  if (to === 'md') return docxToMarkdown(readInput(input), ctx)
  if (from === 'odt' || from === 'ott') {
    const { convertOdt } = await import('../formats/odf')
    const r = await convertOdt(readInput(input))
    return { bytes: r.bytes, detail: r.detail }
  }
  if (from === 'odp' || from === 'otp') {
    const { convertOdp } = await import('../formats/odf')
    const r = await convertOdp(readInput(input))
    return { bytes: r.bytes, detail: r.detail }
  }
  if (isLegacyOfficeRoute(from, to)) {
    const { convertLegacyOffice, isProtectedXls } = await import('../formats/legacy-office')
    if (from !== 'xls' || !(await isProtectedXls(input))) return convertLegacyOffice(input, ctx.env)
  }
  const { convertLegacyWorkbook } = await import('../formats/xlsx')
  const r = await convertLegacyWorkbook(input, output, password)
  if (from === 'xls') {
    // a protected .xls: the only .xls that reaches the built-in reader
    ctx.warn({
      code: 'values_only',
      message:
        'the protected .xls was converted with values and basic formatting only; the output is not password-protected',
    })
  }
  return { detail: { sheets: r.sheets, cells: r.cells } }
}

function warnHidden(ctx: CommandContext): void {
  ctx.warn({
    code: 'hidden_withheld',
    message: 'what the file hides from the AI was written as {{label}}',
  })
}

async function docxToMarkdown(docx: Uint8Array, ctx: CommandContext): Promise<Produced> {
  const { closeDocument, documentHtml, openDocument } = await import('../formats/docx')
  const { withholdInDocx } = await import('@genoffice/file-parse/hidden-in-package')
  const readable = await withholdInDocx(docx)
  if (readable !== docx) warnHidden(ctx)
  const doc = await openDocument(readable)
  try {
    const exported = documentHtml(doc)
    const markdown = await htmlToMarkdown(exported.html)
    if (exported.skipped.images > 0) {
      ctx.warn({
        code: 'images_dropped',
        message: `${exported.skipped.images} image(s) have no Markdown form and were dropped`,
        suggestion: 'use `genoffice docs read --html` when the images matter',
      })
    }
    return {
      bytes: Buffer.from(markdown.replace(/\n{3,}/g, '\n\n').trimEnd() + '\n', 'utf-8'),
      detail: {
        blocks: doc.editor.state.doc.childCount,
        skipped: exported.skipped,
        formulas_as_text: exported.formulasAsText,
      },
    }
  } finally {
    closeDocument(doc)
  }
}

/** Reconstruct once with pdf2docx, then use the existing document exporters. */
async function convertPdfViaDocx(
  input: string,
  to: 'md' | 'html',
  password: string | undefined,
  ctx: CommandContext,
): Promise<Produced> {
  const pdf = await convertPdfOrThrow(input, 'docx', password, ctx)
  const via = { pages: pdf.pages, warnings: pdf.warnings, intermediate: 'docx' }
  if (to === 'md') {
    const md = await docxToMarkdown(pdf.bytes, ctx)
    return { bytes: md.bytes, detail: { ...via, ...md.detail } }
  }
  const html = await exportDocxHtml(pdf.bytes, input, ctx)
  return { bytes: html.bytes, detail: { ...via, ...html.detail } }
}

async function exportDocxHtml(
  docx: Uint8Array,
  input: string,
  ctx: CommandContext,
): Promise<Produced> {
  const dir = mkdtempSync(join(tmpdir(), 'uniwork-docx-html-'))
  try {
    const stem = basename(input, extname(input))
    const docxPath = join(dir, `${stem}.docx`)
    const htmlPath = join(dir, `${stem}.html`)
    writeFileSync(docxPath, docx)
    const result = await exportViaApp(docxPath, 'html', htmlPath, { env: ctx.env, log: ctx.log })
    // The app writes only our staging file. The normal CLI output gate and
    // writer own the selected destination, so a failed export leaves it intact.
    return {
      bytes: readFileSync(htmlPath),
      detail: { via: 'genoffice --headless-export', summary: result.summary },
    }
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch (err) {
      ctx.log(`could not remove temp dir ${dir}: ${String(err)}`)
    }
  }
}

async function convertPdfOrThrow(
  input: string,
  target: PdfTarget,
  password: string | undefined,
  ctx: CommandContext,
) {
  const [{ PdfLoadError }, { convertPdf }] = await Promise.all([
    import('@genoffice/pdf2docx'),
    import('../formats/pdf'),
  ])
  try {
    return await convertPdf(readInput(input), target, {
      password,
      onProgress: (page, total) => ctx.log(`page ${page}/${total}`),
    })
  } catch (err) {
    if (err instanceof PdfLoadError) {
      const code = err.code === 'password-required' ? EXIT.file : EXIT.conversion
      throw new CliError(code, err.message, { reason: err.code })
    }
    throw err
  }
}

export { convertCommand } from './document-commands'
