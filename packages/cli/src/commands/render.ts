import { DEFAULT_GRID_COLS, DEFAULT_PAD_PX, DEFAULT_TILE_PX } from '../document-options'
import { readFileSync, writeFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { PNG } from 'pngjs'
import { flagBool, flagString } from '../args'
import { readInput, resolveInput } from '../fs'
import { contactSheet, cropPng } from '../formats/png'
import { describeDeck, openDeck, type ElementSummary } from '../formats/pptx'
import {
  outputDirectory,
  parseScale,
  RENDERABLE,
  renderToPngs,
  type RenderedFile,
} from '../formats/render'
import type { CommandDef } from '../registry'
import { CliError, EXIT, type CommandResult } from '../result'
import { didYouMean } from '../suggest'

export const execute: CommandDef['run'] = async (args, ctx) => {
  const path = resolveInput(args.positionals[0], ctx)
  const outDir = outputDirectory(flagString(args, 'out'), ctx)
  let only = pageIndex(flagString(args, 'page'))
  const elIds = flagString(args, 'el')
    ?.split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  let targets: { id: string; slide: number; el: ElementSummary }[] = []
  let deckSize: { cx: number; cy: number } | undefined
  if (elIds?.length) {
    if (extname(path).toLowerCase() !== '.pptx') {
      throw new CliError(EXIT.usage, '--el works on .pptx files only', undefined, {
        reason: 'unsupported',
      })
    }
    const deck = describeDeck(await openDeck(readInput(path)))
    deckSize = deck.size
    targets = elIds.map((id) => locate(deck.pages, id, only))
    const slides = new Set(targets.map((t) => t.slide))
    if (slides.size > 1) {
      throw new CliError(EXIT.usage, '--el ids must be on the same slide', undefined, {
        reason: 'invalid_argument',
        suggestion: `they are on pages ${[...slides].map((s) => s + 1).join(', ')}; run once per page`,
      })
    }
    only = [...slides][0]
  }
  const pad = targets.length ? whole(flagString(args, 'pad'), DEFAULT_PAD_PX, 'pad', 0) : 0
  const grid = flagBool(args, 'grid') && {
    cols: positive(flagString(args, 'cols'), DEFAULT_GRID_COLS, 'cols'),
    tile: positive(flagString(args, 'tile'), DEFAULT_TILE_PX, 'tile'),
  }
  const files = await renderToPngs(path, ctx, {
    outDir,
    scale: parseScale(flagString(args, 'scale')),
    only,
    range: { flag: 'page', oneBased: true },
    log: ctx.log,
  })
  const stem = basename(path, extname(path))
  const crops: (RenderedFile & { el: string })[] = []
  if (targets.length) {
    const page = files[0]!
    const png = PNG.sync.read(readFileSync(page.path))
    const pxPerEmu = page.width / deckSize!.cx
    for (const t of targets) {
      const { png: cropped, rect } = cropPng(
        png,
        {
          x: t.el.box.x * pxPerEmu,
          y: t.el.box.y * pxPerEmu,
          w: t.el.box.cx * pxPerEmu,
          h: t.el.box.cy * pxPerEmu,
        },
        pad,
      )
      const out = join(outDir, `${stem}-${String(page.page + 1).padStart(2, '0')}-${t.id}.png`)
      writeFileSync(out, cropped)
      crops.push({ page: page.page, path: out, width: rect.w, height: rect.h, el: t.id })
    }
  }
  const detail: Record<string, unknown> = {
    files: [...files, ...crops].map((f) => ({ ...f, page: f.page + 1 })),
    formats: RENDERABLE,
    via: path.toLowerCase().endsWith('.pdf') ? 'pdfium' : 'genoffice --headless-export + pdfium',
  }
  if (grid) {
    const sheet = contactSheet(
      files.map((f) => ({ page: f.page + 1, png: readFileSync(f.path) })),
      grid.cols,
      grid.tile,
    )
    const out = join(outDir, `${stem}-grid.png`)
    writeFileSync(out, sheet.png)
    detail.grid = {
      path: out,
      width: sheet.width,
      height: sheet.height,
      cols: sheet.cols,
      rows: sheet.rows,
      tiles: sheet.tiles,
    }
  }
  const extras = [
    crops.length ? `${crops.length} crop(s)` : '',
    grid ? 'a contact sheet' : '',
  ].filter(Boolean)
  const result: CommandResult = {
    summary: `rendered ${files.length} page(s) of ${basename(path)} to ${outDir}${extras.length ? ` plus ${extras.join(' and ')}` : ''}`,
    outputPath: outDir,
    detail,
  }
  return result
}

function pageIndex(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined
  const n = Number(raw)
  if (!Number.isInteger(n) || n < 1) {
    throw new CliError(EXIT.usage, '--page must be 1 or more', undefined, {
      reason: 'invalid_argument',
    })
  }
  return n - 1
}

function positive(raw: string | undefined, fallback: number, flag: string): number {
  return whole(raw, fallback, flag, 1)
}

function whole(raw: string | undefined, fallback: number, flag: string, min: number): number {
  if (raw === undefined) return fallback
  const n = Number(raw)
  if (!Number.isInteger(n) || n < min) {
    throw new CliError(
      EXIT.usage,
      `--${flag} must be a whole number of ${min} or more`,
      undefined,
      {
        reason: 'invalid_argument',
      },
    )
  }
  return n
}

/** Element ids are unique within a slide, not across the deck: `page` says which slide is meant. */
function locate(
  pages: { index: number; elements: ElementSummary[] }[],
  id: string,
  page: number | undefined,
): { id: string; slide: number; el: ElementSummary } {
  // Only top-level boxes are in slide coordinates; a group child's box is in its group's space.
  const hits: { slide: number; el: ElementSummary }[] = []
  const groups: { slide: number; group: string }[] = []
  const ids: string[] = []
  const walk = (slide: number, parent: string, els: ElementSummary[]) => {
    for (const el of els) {
      if (el.id === id) groups.push({ slide, group: parent })
      if (el.children) walk(slide, el.id ?? parent, el.children)
    }
  }
  for (const p of pages) {
    for (const el of p.elements) {
      if (el.id === id) hits.push({ slide: p.index, el })
      if (el.id && (page === undefined || p.index === page)) ids.push(el.id)
      if (el.children) walk(p.index, el.id ?? '?', el.children)
    }
  }
  const scoped = <T extends { slide: number }>(list: T[]) =>
    page === undefined ? list : list.filter((h) => h.slide === page)
  const pagesOf = (list: { slide: number }[]) => [...new Set(list.map((h) => h.slide + 1))]
  const onPage = scoped(hits)
  const inGroup = scoped(groups)
  const spread = pagesOf([...onPage, ...inGroup])
  if (spread.length > 1) {
    throw new CliError(EXIT.usage, `${id} is on pages ${spread.join(', ')}`, undefined, {
      reason: 'invalid_argument',
      suggestion: 'element ids repeat from slide to slide; name the page with --page n',
    })
  }
  if (onPage.length) return { id, ...onPage[0]! }
  if (inGroup.length) {
    throw new CliError(EXIT.usage, `${id} is a child of group ${inGroup[0]!.group}`, undefined, {
      reason: 'invalid_argument',
      suggestion: `crop the group: --el ${inGroup[0]!.group}`,
    })
  }
  const elsewhere = pagesOf([...hits, ...groups])
  if (elsewhere.length) {
    throw new CliError(EXIT.usage, `--page ${page! + 1} does not hold ${id}`, undefined, {
      reason: 'invalid_argument',
      suggestion:
        elsewhere.length === 1
          ? `${id} is on page ${elsewhere[0]}; drop --page or match it`
          : `${id} is on pages ${elsewhere.join(', ')}; name one of them with --page`,
    })
  }
  const unique = [...new Set(ids)]
  const guess = didYouMean(id, unique)
  throw new CliError(
    EXIT.usage,
    page === undefined ? `no element ${id} in the deck` : `no element ${id} on page ${page + 1}`,
    { available: unique.slice(0, 50) },
    {
      reason: 'target_not_found',
      suggestion: guess
        ? `did you mean ${guess}?`
        : 'run `genoffice slides read <file>` for the ids',
    },
  )
}

export { renderCommand } from './document-commands'
