import { BATCH_OPTIONS } from '../batch'
import { READ_UNITS } from '../length-units'
import {
  CREATE_TYPES,
  DEFAULT_GRID_COLS,
  DEFAULT_PAD_PX,
  DEFAULT_TILE_PX,
  PDF_DEFAULT_PAGES,
  PDF_PAGE_PREVIEW_CHARS,
  NOTE_PREVIEW_CHARS,
  READ_WHERE,
  describeRoutes,
} from '../document-options'
import type { CommandDef } from '../registry'

// Parsing flags and displaying help must not initialize the document engines.

export const infoCommand: CommandDef = {
  name: 'info',
  summary: 'Print metadata and a structure summary of a document.',
  usage: 'info <file> [--password <pw>]',
  options: [{ name: 'password', value: 'pw', description: 'password for an encrypted PDF' }],
  run: async (args, ctx) => (await import('./info')).execute(args, ctx),
}

export const convertCommand: CommandDef = {
  name: 'convert',
  summary: 'Convert a document to another format using the UniWork Office engines.',
  usage: 'convert <file> --to <format> [--out <path>] [--force] [--password <pw>] [--sheet <name>]',
  options: [
    {
      name: 'to',
      value: 'format',
      description:
        'target format: ' +
        describeRoutes() +
        '. What a file hides from the AI is written as {{label}} in csv, and in md and html made from docx; every other target (pdf, docx, xlsx, pptx, html made from md) and the slide and page pictures keep the whole words',
    },
    { name: 'out', value: 'path', description: 'output file (default: same name, new extension)' },
    { name: 'force', description: 'overwrite an existing output file' },
    {
      name: 'password',
      value: 'pw',
      description: 'password for an encrypted PDF, or .xls to .xlsx',
    },
    {
      name: 'neutralize-formulas',
      description: 'xlsx to CSV: export formula-like text with a leading apostrophe',
    },
    {
      name: 'sheet',
      value: 'name',
      description: 'xlsx→csv: worksheet to export (default: the active one)',
    },
  ],
  run: async (args, ctx) => (await import('./convert')).execute(args, ctx),
}

export const createCommand: CommandDef = {
  name: 'create',
  summary: 'Create a new document from structured content.',
  usage:
    'create --type <pptx|xlsx|docx|pdf> (--ops <file|-> | --spec <file|dir|-> [--outline <file>] | --from <file>) --out <path> [--force]',
  options: [
    { name: 'type', value: 'type', description: `document type: ${CREATE_TYPES.join(', ')}` },
    {
      name: 'ops',
      value: 'file',
      description:
        'pptx: JSON array of ops (or {"ops":[...]}) applied one by one to a blank one-slide deck (later ops can target slides added earlier); "-" reads stdin. See `genoffice guide slides`.',
    },
    {
      name: 'spec',
      value: 'file',
      description:
        'pptx: a deck spec (pages of px-positioned text, shapes and images on a 1280x720 canvas) built into one slide per page, or a directory of one-page spec files taken in name order; "-" reads stdin. See `genoffice guide slides spec` and `genoffice guide slides design`.',
    },
    {
      name: 'outline',
      value: 'file',
      description:
        'pptx --spec <dir>: the deck outline the pages were written from (default: outline.json in or beside the directory); every page file is checked against its entry and the build refuses to run until every outline page has its file',
    },
    {
      name: 'from',
      value: 'file',
      description:
        'xlsx: a .csv, or a .json holding a 2-D array of cell values or { "sheets": [{ "name", "rows" }] }; strings starting with "=" are formulas. docx: a .md file, or a .html file holding a restricted-HTML fragment (see `genoffice guide docs`). pdf: any .md/.html/.docx/.xlsx/.pptx file, printed by the UniWork Office renderer',
    },
    {
      name: 'header',
      description:
        'xlsx: treat row 1 of every sheet as a header — freeze it and put an AutoFilter on the used range',
    },
    {
      name: 'decimal',
      value: ', or .',
      description:
        'xlsx --from .csv: the decimal separator the file uses (default "."); with "," a "." is read as a thousands separator',
    },
    {
      name: 'no-generator-fields',
      description:
        'docx: drop the Application / AppVersion generator fields from docProps/app.xml (the Word-default Template stays)',
    },
    { name: 'out', value: 'path', description: 'output file (required)' },
    { name: 'force', description: 'overwrite an existing output file' },
    {
      name: 'render',
      value: 'dir',
      description:
        'pptx: after writing, render one PNG per slide into <dir> (default: <output name>-previews beside the file) and list them in detail.previews; starts a hidden UniWork Office process for a few seconds',
    },
    {
      name: 'audit',
      description:
        'pptx: run the geometry audit on the written deck and report it under detail.audit (advisory findings, with setTransform suggestions)',
    },
  ],
  run: async (args, ctx) => (await import('./create')).execute(args, ctx),
}

export const slidesCommand: CommandDef = {
  name: 'slides',
  summary:
    'Read, edit, audit or render a .pptx with the ops and layout audit the in-app AI uses; check an outline or page spec; rebuild one slide from its spec.',
  usage:
    'slides <read|apply|audit|render|replace> <file.pptx> [options] | slides check <outline.json|page.json>',
  options: [
    {
      name: 'slide',
      value: 'n',
      description: 'read/audit/render: only this 0-based slide; replace: the slide to rebuild',
    },
    {
      name: 'full',
      description: 'read: whole text and every table row instead of previews, plus speaker notes',
    },
    {
      name: 'layouts',
      description:
        'read: also list the deck layouts (name, index, placeholders) for addSlideWithLayout',
    },
    {
      name: 'pictures',
      value: 'dir',
      description:
        'read: also save the source file of every picture, image fill and image background into this directory; each one then carries its `path`',
    },
    {
      name: 'comments',
      description:
        'read: list review comments (slide, slideId, authorId, idx, author, date, text); authorId and idx are what deleteComment takes; at most 1000 for the whole deck (commentsNote says so), all of one page with --slide',
    },
    {
      name: 'max-chars',
      value: 'n',
      description:
        'read: preview length per text element (default 300); clipped text ends in …(+n chars)',
    },
    {
      name: 'units',
      value: 'unit',
      description: `read: report box and slide size lengths in ${READ_UNITS.join(', ')} (default emu; px at 96 dpi)`,
    },
    { name: 'ops', value: 'file', description: 'apply: JSON ops file, or "-" for stdin' },
    { name: 'spec', value: 'file', description: 'replace: the one-page spec file to build' },
    {
      name: 'outline',
      value: 'file',
      description:
        'check <page.json> / replace: the outline the page is checked against (default: outline.json beside the page file or one folder up)',
    },
    { name: 'dry-run', description: 'apply: validate and print the plan without writing' },
    ...BATCH_OPTIONS,
    {
      name: 'isolation',
      value: 'mode',
      description: 'apply: atomic (default) or per_op (same as --best-effort)',
    },
    { name: 'out', value: 'path', description: 'apply: write here instead of in place' },
    {
      name: 'force',
      description:
        'apply: overwrite an existing --out file, or write while UniWork Office has the file open',
    },
    {
      name: 'page',
      value: 'n',
      description:
        "check <page.json>: the 0-based outline entry the page is checked against (default: the file's position among its folder's page files)",
    },
    {
      name: 'scale',
      value: 'n',
      description: 'render: pixels per point (default 1 = 960x540 for a 16:9 deck; 2 doubles it)',
    },
  ],
  run: async (args, ctx) => (await import('./slides')).execute(args, ctx),
}

export const sheetCommand: CommandDef = {
  name: 'sheet',
  summary: 'Read or edit an .xlsx with the same write path the app uses.',
  usage:
    'sheet <read|apply|links|check|recalc> <file.xlsx> (--cells <file|-> | --ops <file|->) [options]',
  options: [
    { name: 'sheet', value: 'name', description: 'worksheet (default: the active one)' },
    { name: 'range', value: 'A1:D20', description: 'read: cell range (default: up to 500×100)' },
    { name: 'cols', value: 'A,C,E:G', description: 'read: only these columns of the range' },
    {
      name: 'max-rows',
      value: 'n',
      description: 'read: stop after n rows; the result says how many rows the range has',
    },
    {
      name: 'where',
      value: 'kind',
      description: `read: only cells of one kind (${READ_WHERE.join(' | ')}) as { ref, value, formula }, no row grid`,
    },
    {
      name: 'stats',
      description:
        'read: counts (non-empty, formulas, errors, numbers, text), used range and sheet list instead of the cells',
    },
    {
      name: 'formats',
      description:
        'read: also return cell formats (bold, fill, number format, alignment) by address, column widths and row heights',
    },
    {
      name: 'notes',
      description:
        'read: list the notes and threaded comments on the cells read (sheet, A1 address, author, text; threads and replies add id, parentId, date, done); at most 1000, except that a one-cell --range lists its whole thread',
    },
    {
      name: 'full',
      description: 'read: whole note texts instead of 300-character previews (with --notes)',
    },
    {
      name: 'max-chars',
      value: 'n',
      description: `read: preview length per note (default ${NOTE_PREVIEW_CHARS}); clipped text ends in …(+n chars)`,
    },
    {
      name: 'cells',
      value: 'file',
      description:
        'apply: JSON array of { "cell": "B2", "sheet"?, "value"? | "formula"?, "style"? }; "-" reads stdin',
    },
    {
      name: 'ops',
      value: 'file',
      description:
        'apply: JSON array of workbook DSL ops (the in-app propose_operations vocabulary; `genoffice guide sheets`); "-" reads stdin',
    },
    { name: 'dry-run', description: 'apply: validate and print the plan without writing' },
    ...BATCH_OPTIONS,
    {
      name: 'out',
      value: 'path',
      description: 'apply/links/recalc: write here instead of in place',
    },
    {
      name: 'force',
      description:
        'apply/links/recalc: overwrite an existing --out file; link maintenance and recalc require a closed output',
    },
    {
      name: 'update',
      description:
        "links: re-read reachable sources and write the computed values as the formulas' cached values (formulas untouched)",
    },
    {
      name: 'break',
      value: 'indices',
      description:
        "links: break these 1-based link indices (comma-separated) — formulas become their cached values, the links' parts are removed and surviving links renumber",
    },
  ],
  run: async (args, ctx) => (await import('./sheet')).execute(args, ctx),
}

export const docsCommand: CommandDef = {
  name: 'docs',
  summary: 'Read or edit a .docx with the same ops the in-app AI uses.',
  usage:
    'docs <read|apply|check> <file.docx> [options] | docs compare <original.docx> <revised.docx> --out <path>',
  options: [
    { name: 'range', value: 'a-b', description: 'read: block index range (default: all)' },
    { name: 'html', description: 'read: also return the range as restricted HTML' },
    { name: 'full', description: 'read: whole block text instead of a 200-character preview' },
    {
      name: 'max-chars',
      value: 'n',
      description: 'read: preview length per block (default 200); clipped text ends in …(+n chars)',
    },
    {
      name: 'comments',
      description:
        'read: list every comment (id, author, date, parent id, anchored block and text, resolved state) for reply_comment / resolve_comment / delete_comment',
    },
    {
      name: 'revisions',
      description:
        'read: list pending tracked changes (ids for accept_changes / reject_changes, type, author, block index, text)',
    },
    {
      name: 'styles',
      description:
        'read: list the styles defined in the document (ids for applyStyle / define_style, type, parent, usage count)',
    },
    {
      name: 'header-footer',
      description: 'read: the header and footer text per variant ({PAGE} / {NUMPAGES} tokens)',
    },
    {
      name: 'sections',
      description:
        'read: page setup per section (paper, orientation, margins, columns, block range) for set_page_setup',
    },
    {
      name: 'fields',
      description:
        'read: list every field (SEQ, REF, DATE, PAGE, TOC …) with its block index, instruction, cached result and whether Word recomputes it on open',
    },
    {
      name: 'notes',
      description: 'read: list footnotes and endnotes (ids for delete_note, anchored block index)',
    },
    {
      name: 'properties',
      description:
        'read: the document properties of the file (core, app, custom and customTypes — the vt type each custom value is stored as)',
    },
    {
      name: 'ops',
      value: 'file',
      description:
        'apply: JSON array of ops (apply_ops entries, plus insert_content / replace_blocks with an html field, insert_image / insert_picture / insert_text_box, insert_chart / edit_chart, set_header_footer, set_page_setup / insert_section_break, set_watermark, define_style, add_comment / reply_comment / resolve_comment / delete_comment, accept_changes / reject_changes, insert_footnote / insert_endnote / delete_note, wrap_content_control / unwrap_content_control, remove_parts (strip customXml / web-extension package parts for metadata scrubs)); "-" reads stdin. See `genoffice guide docs`.',
    },
    {
      name: 'track',
      description:
        'apply: record content edits as tracked changes (author: --author, default "AI Assistant")',
    },
    {
      name: 'author',
      value: 'name',
      description:
        'apply --track / compare: author of the tracked changes (compare default: UniWork Office)',
    },
    {
      name: 'date',
      value: 'iso',
      description: 'compare: timestamp recorded on every revision (default: now)',
    },
    {
      name: 'granularity',
      value: 'word|char',
      description: 'compare: at what granularity a changed paragraph is diffed (default: word)',
    },
    {
      name: 'ignore',
      value: 'list',
      description: 'compare: comma-separated list of what to ignore (formatting, case, whitespace)',
    },
    {
      name: 'dry-run',
      description: 'apply: run the batch in memory and report each step without writing',
    },
    ...BATCH_OPTIONS,
    {
      name: 'out',
      value: 'path',
      description:
        'apply: write here instead of in place; compare: the redline to write (required)',
    },
    {
      name: 'force',
      description:
        'apply / compare: overwrite an existing --out file, or write while UniWork Office has the file open',
    },
  ],
  run: async (args, ctx) => (await import('./docs')).execute(args, ctx),
}

export const mergeCommand: CommandDef = {
  name: 'merge',
  summary:
    'Fill {{key}} placeholders in a .docx, .pptx or .xlsx template with values from a JSON object.',
  usage:
    'merge <template.docx|pptx|xlsx> --data <json-file|inline-json|-> --out <path> [--force] [--strict]',
  options: [
    {
      name: 'data',
      value: 'json',
      description:
        'a JSON object of values: a file path, inline JSON, or "-" for stdin; nested objects flatten to dotted keys (a.b), arrays are not expanded',
    },
    { name: 'out', value: 'path', description: 'output file (required)' },
    {
      name: 'force',
      description:
        'overwrite an existing output file, or write while UniWork Office has the file open',
    },
    {
      name: 'strict',
      description:
        'fail (exit 1, error unresolved_placeholder) instead of writing when a placeholder has no value',
    },
  ],
  run: async (args, ctx) => (await import('./merge')).execute(args, ctx),
}

export const pdfCommand: CommandDef = {
  name: 'pdf',
  summary: 'Read the text layer of a PDF page by page, without any app process.',
  usage: 'pdf read <file.pdf> [--page n | --range a-b] [--password <pw>] [--full | --max-chars n]',
  options: [
    { name: 'page', value: 'n', description: 'read: only this 1-based page' },
    {
      name: 'range',
      value: 'a-b',
      description: `read: 1-based page range (default: the first ${PDF_DEFAULT_PAGES} pages)`,
    },
    { name: 'password', value: 'pw', description: 'password for an encrypted PDF' },
    {
      name: 'full',
      description: 'read: every page with its whole text instead of a clipped preview',
    },
    {
      name: 'max-chars',
      value: 'n',
      description: `read: preview length per page (default ${PDF_PAGE_PREVIEW_CHARS}); clipped text ends in …(+n chars)`,
    },
  ],
  run: async (args, ctx) => (await import('./pdf')).execute(args, ctx),
}

export const renderCommand: CommandDef = {
  name: 'render',
  summary:
    'One PNG per page of a document, as the UniWork Office renderer lays it out: the picture an agent looks at to check a Word document, a workbook or a page it just made.',
  usage:
    'render <file> --out <dir> [--page n] [--scale n] [--el e_12[,e_13] [--pad px]] [--grid [--cols n] [--tile px]]',
  options: [
    { name: 'out', value: 'dir', description: 'directory for the PNGs (<stem>-NN.png; required)' },
    { name: 'page', value: 'n', description: 'only this 1-based page (default: every page)' },
    {
      name: 'scale',
      value: 'n',
      description: 'pixels per PDF point, 0 < n <= 4 (default 1 = 72 dpi; 2 = 144 dpi)',
    },
    {
      name: 'el',
      value: 'ids',
      description:
        'pptx: also crop the page to these element ids (comma-separated, from `slides read`) as <stem>-NN-<id>.png; ids start over on every slide, so name the page with --page',
    },
    {
      name: 'pad',
      value: 'px',
      description: `--el: margin around the element (default ${DEFAULT_PAD_PX})`,
    },
    {
      name: 'grid',
      description:
        'also write <stem>-grid.png: every rendered page downscaled onto one contact sheet',
    },
    {
      name: 'cols',
      value: 'n',
      description: `--grid: tiles per row (default ${DEFAULT_GRID_COLS})`,
    },
    { name: 'tile', value: 'px', description: `--grid: tile width (default ${DEFAULT_TILE_PX})` },
  ],
  run: async (args, ctx) => (await import('./render')).execute(args, ctx),
}

export const guideCommand: CommandDef = {
  name: 'guide',
  summary: 'Print the op reference and design guides an agent needs before writing ops or specs.',
  usage: 'guide <slides|docs|sheets> [group|op|design|spec] [--index] [--fingerprint]',
  options: [
    { name: 'index', description: 'one-line signature of every op instead of a group guide' },
    {
      name: 'fingerprint',
      description:
        'only the catalog fingerprint (changes with any op or field); no domain = all three',
    },
  ],
  run: async (args, ctx) => (await import('./guide')).execute(args, ctx),
}
