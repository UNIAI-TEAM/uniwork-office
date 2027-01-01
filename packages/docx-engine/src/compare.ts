/**
 * Compare two documents the way Word's Review > Compare does: the revised
 * document's content with the differences marked as tracked insertions and
 * deletions, so the result can be accepted or rejected like any other redline.
 *
 * The revision marks are the ones the rest of the suite already writes. A run
 * carries `ins` / `del` (see Run in types.ts) and the generator wraps
 * consecutive runs of the same revision in w:ins / w:del (see generate.ts);
 * a paragraph inserted or deleted as a whole additionally carries the record
 * on its paragraph mark (w:pPr/w:rPr) — Word's own Compare shape, which
 * accept / reject resolve to the revised / original document. A non-paragraph
 * block (a table) keeps the block-level w:ins / w:del wrapper. A redline
 * written here therefore resolves through the same accept / reject path.
 *
 * Except for direct properties on a terminal replacement, property revisions and
 * moved text are out of scope. A run whose
 * formatting changed is reported as a deletion of the old run plus an
 * insertion of the new one, which is honest but more verbose than Word.
 */
import { escapeXmlAttr } from './xml-utils'
import { sequenceMatches, sequenceMatchesWithin } from './sequence-matches'
import { splitContentControlHalves } from './content-control'
import {
  isLoneParagraph,
  markParagraphRevision,
  revisionAttributes,
  saveDocx,
  wrapRuns,
  type ParsedDocFull,
  type SaveBlock,
} from './patch'
import { applyTrackedChangesXml, countTrackedChangesXml } from './revision-xml'
import type { Block, GeneratedBlock, RevisionInfo, Run } from './types'

/** at what granularity a changed paragraph is diffed */
export type CompareGranularity = 'word' | 'char'

/** what the comparison leaves out */
export type CompareIgnore = 'formatting' | 'case' | 'whitespace'

export interface CompareOptions {
  /** author recorded on every revision; default "GenOffice" */
  author?: string
  /** ISO timestamp recorded on every revision; default: now */
  date?: string
  /** default "word" */
  granularity?: CompareGranularity
  /** default: nothing is ignored */
  ignore?: readonly CompareIgnore[]
}

export interface CompareSummary {
  /** paragraphs the revised document adds */
  insertedParagraphs: number
  /** paragraphs the revised document drops */
  deletedParagraphs: number
  /** paragraphs both have, with a different content */
  changedParagraphs: number
  /** paragraphs both have, identical */
  unchangedParagraphs: number
  /** inserted text regions (w:ins) */
  insertions: number
  /** deleted text regions (w:del) */
  deletions: number
}

export interface CompareResult {
  /** the redline document */
  bytes: Uint8Array
  summary: CompareSummary
}

interface Rules {
  ignoreCase: boolean
  ignoreWhitespace: boolean
  ignoreFormatting: boolean
}

/** one comparable unit of a document: a text paragraph, or a table / picture block */
interface Unit {
  /** index into parsed.blocks */
  index: number
  block: Block
  /** the comparable text: the paragraph text, or a table's cell texts */
  text: string
  /** a text paragraph, diffed word by word */
  textual: boolean
}

type Aligned<U = Unit> =
  { kind: 'pair'; left: U; right: U } | { kind: 'removed'; left: U } | { kind: 'added'; right: U }

/** a piece of the compared paragraph: text kept, deleted or inserted */
interface Chunk {
  carry?: boolean
  kind: 'keep' | 'del' | 'ins'
  /** char range in the original text */
  left?: [number, number]
  /** char range in the revised text */
  right?: [number, number]
}

export type TrackedState = '' | 'del' | 'ins'

/** the tracked-change state of every character of each side */
export interface TrackedFlags {
  left: readonly TrackedState[]
  right: readonly TrackedState[]
  /** the side whose changes the other takes on where both have the text; default the original */
  carryFrom?: 'left' | 'right'
}

interface Token {
  text: string
  /** char offset in the paragraph text */
  start: number
  end: number
}

/** below this share of common words two paragraphs are unrelated, not an edit */
const PAIR_THRESHOLD = 0.6
const WORD_TOKENS = /\S+|\s+/g

/** the author recorded when the caller names none */
export const DEFAULT_COMPARE_AUTHOR = 'UniWork Office'

/**
 * Build the redline: the revised document with the differences marked as
 * tracked insertions and deletions.
 */
export async function compareDocuments(
  original: ParsedDocFull,
  revised: ParsedDocFull,
  options: CompareOptions = {},
): Promise<CompareResult> {
  const plan = compareBlocks(original, revised, options)
  const bytes = await saveDocx(revised, plan.blocks, { revisionIdFloor: plan.nextRevisionId })
  return { bytes, summary: plan.summary }
}

/** the save plan of a comparison, for a caller that writes the file itself */
export function compareBlocks(
  original: ParsedDocFull,
  revised: ParsedDocFull,
  options: CompareOptions = {},
): { blocks: SaveBlock[]; summary: CompareSummary; nextRevisionId: number } {
  const rules: Rules = {
    ignoreCase: options.ignore?.includes('case') ?? false,
    ignoreWhitespace: options.ignore?.includes('whitespace') ?? false,
    ignoreFormatting: options.ignore?.includes('formatting') ?? false,
  }
  const author = options.author?.trim() || DEFAULT_COMPARE_AUTHOR
  const date = options.date || new Date().toISOString()
  const granularity = options.granularity === 'char' ? 'char' : 'word'
  const ids = new RevisionIds(revised.internal.documentXml)

  /** Drops every w:sectPr; a tracked section change nests one inside another. */
  export function withoutSectionBreaks(xml: string): string {
    const tag = /<(\/?)w:sectPr\b[^>]*?(\/?)>/g
    let out = ''
    let depth = 0
    let kept = 0
    for (let m = tag.exec(xml); m; m = tag.exec(xml)) {
      if (m[2]) {
        if (depth === 0) {
          out += xml.slice(kept, m.index)
          kept = tag.lastIndex
        }
      } else if (!m[1]) {
        if (depth === 0) out += xml.slice(kept, m.index)
        depth++
      } else if (depth > 0 && --depth === 0) {
        kept = tag.lastIndex
      }
    }
    return depth > 0 ? xml : out + xml.slice(kept)
  }

  const left = unitsOf(original)
  const right = unitsOf(revised)
  const aligned = alignUnits(left, right, rules)

  const blocks: SaveBlock[] = []
  const ofOriginal = new WeakSet<SaveBlock>()
  // a section break of the original names its headers and footers by ids of that package
  const taken = (block: SaveBlock): SaveBlock => {
    ofOriginal.add(block)
    if (block.kind === 'xml') block.xml = withoutSectionBreaks(block.xml)
    else if (block.kind === 'generated') {
      if (block.block.rawPPr) block.block.rawPPr = withoutSectionBreaks(block.block.rawPPr)
      // its comments stay in the original package
      delete block.block.commentStarts
      delete block.block.commentEnds
      block.block.runs = block.block.runs.map(({ commentIds: _ids, ...run }) => run)
    }
    return block
  }
  const summary: CompareSummary = {
    insertedParagraphs: 0,
    deletedParagraphs: 0,
    changedParagraphs: 0,
    unchangedParagraphs: 0,
    insertions: 0,
    deletions: 0,
  }

  for (const entry of aligned) {
    if (entry.kind === 'pair') {
      const leftBlock = entry.left.block
      const rightBlock = entry.right.block
      if (leftBlock.runs && rightBlock.runs) {
        const leftRuns = comparableRuns(leftBlock.runs)
        const rightRuns = comparableRuns(rightBlock.runs)
        const chunks = paragraphChunks(leftRuns, rightRuns, granularity, rules)
        if (!hasRevision(chunks)) {
          summary.unchangedParagraphs++
          blocks.push(originalPassthrough(rightBlock))
          continue
        }
        summary.changedParagraphs++
        const runs: Run[] = []
        for (const chunk of chunks) {
          if (chunk.kind === 'keep') {
            runs.push(...sliceRuns(rightRuns, chunk.right![0], chunk.right![1]).map(emittedRun))
            continue
          }
          const info: RevisionInfo = { author, date, id: ids.take() }
          if (chunk.kind === 'del') {
            summary.deletions++
            runs.push(
              ...sliceRuns(leftRuns, chunk.left![0], chunk.left![1]).map((r) => ({
                ...foreignRun(r),
                del: info,
              })),
            )
          } else {
            summary.insertions++
            runs.push(
              ...sliceRuns(rightRuns, chunk.right![0], chunk.right![1]).map((r) => ({
                ...emittedRun(r),
                ins: info,
              })),
            )
          }
        }
        blocks.push({ kind: 'generated', block: generatedFrom(rightBlock, runs) })
        continue
      }
      // a table, a picture or a field: the whole block is kept or replaced
      if (comparableText(entry.left.text, rules) === comparableText(entry.right.text, rules)) {
        summary.unchangedParagraphs++
        blocks.push(originalPassthrough(rightBlock))
        continue
      }
      summary.deletedParagraphs++
      summary.insertedParagraphs++
      blocks.push(taken(deletedBlock(leftBlock, author, date, ids)))
      blocks.push(insertedBlock(rightBlock, author, date, ids))
      continue
    }
    if (entry.kind === 'removed') {
      summary.deletedParagraphs++
      summary.deletions++
      blocks.push(taken(deletedBlock(entry.left.block, author, date, ids)))
      continue
    }
    summary.insertedParagraphs++
    summary.insertions++
    blocks.push(insertedBlock(entry.right.block, author, date, ids))
  }

  settleControls(blocks, (block) => ofOriginal.has(block))

  const end = aligned.at(-1)
  const penultimate = aligned.at(-2)
  if (
    !rules.ignoreFormatting &&
    end &&
    penultimate &&
    (aligned.length === 2 || aligned.at(-3)?.kind === 'pair') &&
    !original.extras.opaqueRegions.length &&
    !revised.extras.opaqueRegions.length
  ) {
    const old = end.kind === 'removed' ? end : penultimate.kind === 'removed' ? penultimate : null
    const next = end.kind === 'added' ? end : penultimate.kind === 'added' ? penultimate : null
    if (old && next) {
      const replacement = terminalPropertyChange(
        old.left.block,
        next.right.block,
        author,
        date,
        ids,
      )
      if (replacement) blocks.splice(-2, 2, { kind: 'xml', xml: replacement })
    }
  }
  placeTerminalBreaks(blocks, revised)
  return { blocks, summary, nextRevisionId: ids.peek() }
}

/** Drops every w:sectPr; a tracked section change nests one inside another. */
export function withoutSectionBreaks(xml: string): string {
  const tag = /<(\/?)w:sectPr\b[^>]*?(\/?)>/g
  let out = ''
  let depth = 0
  let kept = 0
  for (let m = tag.exec(xml); m; m = tag.exec(xml)) {
    if (m[2]) {
      if (depth === 0) {
        out += xml.slice(kept, m.index)
        kept = tag.lastIndex
      }
    } else if (!m[1]) {
      if (depth === 0) out += xml.slice(kept, m.index)
      depth++
    } else if (depth > 0 && --depth === 0) {
      kept = tag.lastIndex
    }
  }
  return depth > 0 ? xml : out + xml.slice(kept)
}

/** Two opposing terminal paragraphs share one final mark. For simple direct formatting
 * preserve both raw run streams and record the original paragraph properties on that
 * mark's paragraph. Package references, structural markup, and attributed paragraph
 * shells need correspondence we do not have: leave those on the existing path. */
function terminalPropertyChange(
  old: Block,
  next: Block,
  author: string,
  date: string,
  ids: RevisionIds,
): string | undefined {
  const parts = (p: Block) => {
    const xml = p.originalXml
    const pr = p.rawPPr
    if (
      !xml ||
      !pr ||
      p.sdtShell ||
      p.type !== 'paragraph' ||
      !xml.startsWith('<w:p>' + pr) ||
      !xml.endsWith('</w:p>')
    )
      return
    // Only direct scalar properties; never carry a style/numbering/relationship id
    // or a second tracked change from the other file.
    if (
      !/^<w:pPr>(?:<w:(?:jc|keepNext|keepLines|widowControl|spacing|ind)(?: w:\w+="[^"<>]*")*\s*\/>)+<\/w:pPr>$/.test(
        pr,
      )
    )
      return
    const runs = xml.slice(5 + pr.length, -6)
    if (!runs.startsWith('<w:r>') || !runs.endsWith('</w:r>')) return
    for (const [tag] of runs.matchAll(/<[^>]+>/g)) {
      if (
        !/^<(?:\/?w:(?:r|rPr|t)|w:t xml:space="preserve"|w:(?:b|i)(?: w:val="(?:0|1|true|false)")?\s*\/)>$/.test(
          tag,
        )
      )
        return
    }
    return { pr, runs }
  }
  if (old.rawPPr === next.rawPPr) return
  const a = parts(old)
  const b = parts(next)
  if (!a || !b) return
  const revision = (name: string, inner: string) =>
    '<w:' +
    name +
    ' w:id="' +
    ids.take() +
    '" w:author="' +
    escapeXmlAttr(author) +
    '" w:date="' +
    escapeXmlAttr(date) +
    '">' +
    inner +
    '</w:' +
    name +
    '>'
  const pr = b.pr.slice(0, -'</w:pPr>'.length) + revision('pPrChange', a.pr) + '</w:pPr>'
  return (
    '<w:p>' +
    pr +
    revision('del', a.runs.replace(/<(\/?)w:t(?=[\s>])/g, '<$1w:delText')) +
    revision('ins', b.runs) +
    '</w:p>'
  )
}

/** A final paragraph has no following break to delete. Put the comparison's
 * boundary revisions between paragraphs while keeping each run on its own side. */
function placeTerminalBreaks(blocks: SaveBlock[], revised: ParsedDocFull): void {
  const last = blocks.at(-1)
  if (last?.kind !== 'generated' || !last.revision || revised.extras.opaqueRegions.length) return
  const revision = last.revision
  let first = blocks.length - 1
  while (first > 0 && blocks[first - 1]!.revision?.kind === revision.kind) first--
  // A table, opaque part or section boundary cannot share a paragraph mark.
  const tail = blocks.slice(first)
  if (
    tail.some(
      (b) => b.kind !== 'generated' || b.block.sdtShell || b.block.rawPPr?.includes('w:sectPr'),
    )
  )
    return
  const before = blocks[first - 1]
  if (!before) return

  if (before.revision) {
    const head = blocks[first]!
    // This boundary exists in neither version. Put the two sides' run revisions
    // in one paragraph only when neither has paragraph-level state to lose.
    const plain = (b: SaveBlock) =>
      b.kind === 'generated' &&
      b.block.type === 'paragraph' &&
      Object.keys(b.block).every((k) => ['type', 'runs', 'format'].includes(k)) &&
      Object.keys(b.block.format ?? {}).every((k) => k === 'effective')
    if (before.kind !== 'generated' || head.kind !== 'generated' || !plain(before) || !plain(head))
      return
    head.block.runs = before.block.runs.concat(head.block.runs)
    blocks.splice(first - 1, 1)
  } else {
    if (before.kind !== 'original') return
    const source = revised.blocks.find((b) => b.docxIndex === before.docxIndex)
    if (
      !source?.runs ||
      source.sdtShell ||
      !source.originalXml ||
      !/^<w:p(?:\s[^<>]*)?\/?>/.test(source.originalXml) ||
      /<w:(?:drawing|pict|sdt|sectPr|pPrChange|rPrChange|ins|del|moveFrom|moveTo)\b/.test(
        source.originalXml,
      ) ||
      /<w:(?:pPr|rPr)\s*\/>/.test(source.originalXml)
    )
      return
    before.revision = { ...revision, paragraphMarkOnly: true }
  }
  // Middle paragraphs still own their following break, even when their text is empty.
  for (const b of tail) if (b !== last) b.revision = { ...b.revision!, paragraphMarkOnly: true }
  delete last.revision
}

/** the comparable units of a document, in body order */
function unitsOf(parsed: ParsedDocFull): Unit[] {
  const out: Unit[] = []
  parsed.blocks.forEach((block, index) => {
    if (block.hidden || block.blockRevision?.kind === 'del') return
    const textual = Array.isArray(block.runs)
    out.push({ index, block, textual, text: contentSignature(block) })
  })
  return out
}

/** the text a block is compared by: its runs, a table's cell texts, or its preview */
function contentSignature(block: Block): string {
  if (block.runs)
    return comparableRuns(block.runs)
      .map((r) => r.text)
      .join('')
  if (block.table) {
    return block.table.rows
      .map((row) => row.map((cell) => cell.paras.join('\n')).join('\t'))
      .join('\n')
  }
  // a picture is its bytes: the drawing xml names a media part by an id the
  // other package does not share, so the data url is what two pictures are
  // compared by. A block with nothing to compare by never matches another.
  if (block.imageDataUrl) return `${PICTURE_TOKEN}${block.imageDataUrl}`
  if (block.previewText) return block.previewText
  return `${PICTURE_TOKEN}opaque:${block.originalXml ?? ''}`
}

/**
 * Align the two documents: unchanged paragraphs anchor the sequence, and the
 * paragraphs between two anchors are paired by how much they have in common,
 * so an edited paragraph reads as an edit and a paragraph that really was
 * deleted stays a deletion.
 */
function alignUnits<U extends { text: string }>(left: U[], right: U[], rules: Rules): Aligned<U>[] {
  const anchors = anchorPairs(
    left.map((u) => comparableText(u.text, rules)),
    right.map((u) => comparableText(u.text, rules)),
  )
  const out: Aligned<U>[] = []
  let li = 0
  let ri = 0
  const appendGap = (l: number, r: number): void => {
    if (li === l && ri === r) return
    for (const entry of pairRegion(left.slice(li, l), right.slice(ri, r), rules)) out.push(entry)
  }
  for (const [l, r] of anchors) {
    appendGap(l, r)
    out.push({ kind: 'pair', left: left[l]!, right: right[r]! })
    li = l + 1
    ri = r + 1
  }
  appendGap(left.length, right.length)
  return out
}

/** cells of the LCS table a gap between two unique anchors may cost before only sparse alignment is attempted */
const LCS_GAP_CELLS = 4_000_000
const SPARSE_GAP_CELLS = 250_000

/**
 * The unchanged paragraphs that anchor the alignment: paragraphs whose text
 * occurs once in each document pair up first (their order is the longest
 * increasing subsequence), and the gaps between them are aligned by LCS. That
 * keeps the LCS table to the gaps instead of the whole document.
 */
function anchorPairs(left: string[], right: string[]): Array<[number, number]> {
  const count = (texts: string[]): Map<string, number> => {
    const m = new Map<string, number>()
    for (const t of texts) m.set(t, (m.get(t) ?? 0) + 1)
    return m
  }
  const leftCount = count(left)
  const rightCount = count(right)
  const rightIndex = new Map<string, number>()
  right.forEach((t, j) => {
    if (rightCount.get(t) === 1 && leftCount.get(t) === 1) rightIndex.set(t, j)
  })
  const candidates: Array<[number, number]> = []
  left.forEach((t, i) => {
    const j = rightIndex.get(t)
    if (j !== undefined) candidates.push([i, j])
  })
  const unique = longestIncreasing(candidates)

  const out: Array<[number, number]> = []
  let li = 0
  let ri = 0
  const fillGap = (lEnd: number, rEnd: number): void => {
    const n = lEnd - li
    const m = rEnd - ri
    if (!n || !m) return
    if (n * m <= LCS_GAP_CELLS) {
      for (const [l, r] of sequenceMatches(left.slice(li, lEnd), right.slice(ri, rEnd)))
        out.push([li + l, ri + r])
      return
    }

    // Only the formerly coarse path fixes equal ends: small gaps keep their existing LCS ties.
    while (li < lEnd && ri < rEnd && left[li] === right[ri]) out.push([li++, ri++])
    let lTail = lEnd
    let rTail = rEnd
    while (li < lTail && ri < rTail && left[lTail - 1] === right[rTail - 1]) {
      lTail--
      rTail--
    }
    if (li < lTail && ri < rTail) {
      const a = left.slice(li, lTail)
      const b = right.slice(ri, rTail)
      if (a.length === b.length && alignedReplacements(a, b)) {
        for (let i = 0; i < a.length; i++) if (a[i] === b[i]) out.push([li + i, ri + i])
      } else {
        const pairs = subsequencePairs(a, b) ?? sequenceMatchesWithin(a, b, SPARSE_GAP_CELLS)
        if (pairs) for (const [l, r] of pairs) out.push([li + l, ri + r])
      }
    }
    while (lTail < lEnd) out.push([lTail++, rTail++])
  }
  for (const [l, r] of unique) {
    fillGap(l, r)
    out.push([l, r])
    li = l + 1
    ri = r + 1
  }
  fillGap(left.length, right.length)
  return out
}

/** A pure insertion/deletion region can be very far from the diagonal. If the
 * shorter side is a subsequence, greedy matching attains its full length. */
function subsequencePairs(left: string[], right: string[]): Array<[number, number]> | null {
  if (left.length === right.length) return null
  const leftShorter = left.length < right.length
  const shorter = leftShorter ? left : right
  const longer = leftShorter ? right : left
  const pairs: Array<[number, number]> = []
  let i = 0
  for (let j = 0; j < longer.length && i < shorter.length; j++) {
    if (shorter[i] === longer[j]) {
      pairs.push(leftShorter ? [i, j] : [j, i])
      i++
    }
  }
  return i === shorter.length ? pairs : null
}

/** When the mismatching values on opposite sides are disjoint, the equal positions
 * already attain the multiset upper bound for LCS. Keep edits in place among repeats.
 * Stop this shortcut early for thick changes; the bounded matcher may still find a shift. */
function alignedReplacements(left: string[], right: string[]): boolean {
  const removed = new Set<string>()
  const added = new Set<string>()
  let changes = 0
  for (let i = 0; i < left.length; i++) {
    const a = left[i]!
    const b = right[i]!
    if (a === b) continue
    if (++changes > 32 || added.has(a) || removed.has(b)) return false
    removed.add(a)
    added.add(b)
  }
  return true
}

/** the longest run of candidate pairs whose right index rises with the left one (pairs come sorted by left) */
function longestIncreasing(pairs: Array<[number, number]>): Array<[number, number]> {
  const tails: number[] = []
  const tailAt: number[] = []
  const prev: number[] = new Array<number>(pairs.length).fill(-1)
  pairs.forEach(([, r], k) => {
    let lo = 0
    let hi = tails.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (tails[mid]! < r) lo = mid + 1
      else hi = mid
    }
    tails[lo] = r
    tailAt[lo] = k
    prev[k] = lo > 0 ? tailAt[lo - 1]! : -1
  })
  const out: Array<[number, number]> = []
  for (let k = tailAt[tails.length - 1] ?? -1; k !== -1; k = prev[k]!) out.push(pairs[k]!)
  return out.reverse()
}

/** the text two paragraphs are matched by, the ignored differences set aside */
function comparableText(text: string, rules: Rules): string {
  let x = text
  if (rules.ignoreWhitespace) x = x.replace(/\s+/g, ' ').trim()
  if (rules.ignoreCase) x = x.toLowerCase()
  return x
}

/** the paragraphs between two anchors: pair the ones that resemble each other */
function pairRegion<U extends { text: string }>(left: U[], right: U[], rules: Rules): Aligned<U>[] {
  if (!left.length) return right.map((u) => ({ kind: 'added' as const, right: u }))
  if (!right.length) return left.map((u) => ({ kind: 'removed' as const, left: u }))
  const n = left.length
  const m = right.length
  if (n * m > 250_000) {
    return [
      ...left.map((u) => ({ kind: 'removed' as const, left: u })),
      ...right.map((u) => ({ kind: 'added' as const, right: u })),
    ]
  }
  const id = tokenIds()
  const internWordTokens = (text: string): number[] =>
    Array.from(comparableText(text, rules).matchAll(WORD_TOKENS), ([word]) => id(word))
  const leftTokens = left.map((u) => internWordTokens(u.text))
  const rightTokens = right.map((u) => internWordTokens(u.text))

  const w = m + 1
  const dp = new Float64Array((n + 1) * w)
  const paired = new Int8Array((n + 1) * w).fill(-1)
  for (let i = 1; i <= n; i++) {
    const lt = leftTokens[i - 1]!
    const row = i * w
    const prevRow = (i - 1) * w
    for (let j = 1; j <= m; j++) {
      let best = dp[prevRow + j]!
      let from = -1
      const leftVal = dp[row + j - 1]!
      if (leftVal > best) {
        best = leftVal
        from = -2
      }
      const sim = tokenSimilarity(lt, rightTokens[j - 1]!)
      if (sim >= PAIR_THRESHOLD && dp[prevRow + j - 1]! + sim > best) {
        best = dp[prevRow + j - 1]! + sim
        from = -3
      }
      dp[row + j] = best
      paired[row + j] = from
    }
  }
  let i = n
  let j = m
  const region: Aligned<U>[] = []
  while (i > 0 || j > 0) {
    const from = i > 0 && j > 0 ? paired[i * w + j]! : -1
    if (from === -3) {
      region.push({ kind: 'pair', left: left[i - 1]!, right: right[j - 1]! })
      i--
      j--
    } else if (from === -2) {
      region.push({ kind: 'added', right: right[j - 1]! })
      j--
    } else if (i > 0) {
      region.push({ kind: 'removed', left: left[i - 1]! })
      i--
    } else {
      region.push({ kind: 'added', right: right[j - 1]! })
      j--
    }
  }
  region.reverse()
  return region
}

/** the share of words two token-id sequences have in common, 0 to 1 */
function tokenSimilarity(left: readonly number[], right: readonly number[]): number {
  const n = left.length
  const m = right.length
  if (!n && !m) return 1
  if (!n || !m) return 0
  const total = n + m
  if ((2 * Math.min(n, m)) / total < PAIR_THRESHOLD) return 0
  const common = lcsLength(left, right)
  return (2 * common) / total
}

/** LCS length via common prefix/suffix trimming and two-row O(min(n, m)) DP */
function lcsLength(a: readonly number[], b: readonly number[]): number {
  let aStart = 0
  let aEnd = a.length
  let bStart = 0
  let bEnd = b.length
  while (aStart < aEnd && bStart < bEnd && a[aStart] === b[bStart]) {
    aStart++
    bStart++
  }
  while (aStart < aEnd && bStart < bEnd && a[aEnd - 1] === b[bEnd - 1]) {
    aEnd--
    bEnd--
  }
  const trimmed = aStart + (a.length - aEnd)
  let longSeq = a
  let longStart = aStart
  let longEnd = aEnd
  let shortSeq = b
  let shortStart = bStart
  let shortEnd = bEnd
  if (longEnd - longStart < shortEnd - shortStart) {
    longSeq = b
    longStart = bStart
    longEnd = bEnd
    shortSeq = a
    shortStart = aStart
    shortEnd = aEnd
  }
  const shortLen = shortEnd - shortStart
  if (shortLen === 0) return trimmed
  let prev = new Int32Array(shortLen + 1)
  let curr = new Int32Array(shortLen + 1)
  for (let i = longStart; i < longEnd; i++) {
    const av = longSeq[i]!
    for (let j = 0; j < shortLen; j++) {
      curr[j + 1] =
        av === shortSeq[shortStart + j]! ? prev[j]! + 1 : Math.max(prev[j + 1]!, curr[j]!)
    }
    const tmp = prev
    prev = curr
    curr = tmp
  }
  return trimmed + prev[shortLen]!
}

/** the pieces of a changed paragraph: what stays, what was deleted, what was added */
function paragraphChunks(
  leftRuns: Run[],
  rightRuns: Run[],
  granularity: CompareGranularity,
  rules: Rules,
  tracked?: TrackedFlags,
): Chunk[] {
  const leftText = leftRuns.map((r) => r.text).join('')
  const rightText = rightRuns.map((r) => r.text).join('')
  const ops = tracked
    ? trackedTokenOps(leftText, rightText, granularity, tracked, rules)
    : tokenOps(tokenize(leftText, granularity), tokenize(rightText, granularity), rules)

  const styles = new Map<Run, string>()
  const leftStarts = runStarts(leftRuns)
  const rightStarts = runStarts(rightRuns)
  const chunks: Chunk[] = []
  let keepLeft: [number, number] | null = null
  let keepRight: [number, number] | null = null
  const flush = (): void => {
    if (keepLeft && keepRight) chunks.push({ kind: 'keep', left: keepLeft, right: keepRight })
    keepLeft = null
    keepRight = null
  }
  for (const op of ops) {
    if (op.kind === 'del') {
      // a whitespace run the caller asked to ignore is not a difference
      if (rules.ignoreWhitespace && !op.l.text.trim()) continue
      flush()
      chunks.push({ kind: 'del', left: [op.l.start, op.l.end] })
      continue
    }
    if (op.kind === 'ins') {
      if (rules.ignoreWhitespace && !op.r.text.trim()) continue
      flush()
      chunks.push({ kind: 'ins', right: [op.r.start, op.r.end] })
      continue
    }
    if (
      tracked &&
      op.l.end - op.l.start === op.r.end - op.r.start &&
      (tracked.carryFrom === 'right'
        ? tracked.right.slice(op.r.start, op.r.end)
        : tracked.left.slice(op.l.start, op.l.end)
      ).some((state) => state !== '')
    ) {
      flush()
      chunks.push({
        kind: 'keep',
        left: [op.l.start, op.l.end],
        right: [op.r.start, op.r.end],
        carry: true,
      })
      continue
    }
    const styled =
      !rules.ignoreFormatting &&
      styleOf(leftRuns, leftStarts, op.l, styles) !== styleOf(rightRuns, rightStarts, op.r, styles)
    if (styled) {
      flush()
      chunks.push({ kind: 'del', left: [op.l.start, op.l.end] })
      chunks.push({ kind: 'ins', right: [op.r.start, op.r.end] })
      continue
    }
    if (keepLeft && keepRight) {
      keepLeft = [keepLeft[0], op.l.end]
      keepRight = [keepRight[0], op.r.end]
    } else {
      keepLeft = [op.l.start, op.l.end]
      keepRight = [op.r.start, op.r.end]
    }
  }
  flush()
  return mergeChunks(chunks)
}

type TokenOp =
  { kind: 'eq'; l: Token; r: Token } | { kind: 'del'; l: Token } | { kind: 'ins'; r: Token }

function tokenOps(leftTokens: Token[], rightTokens: Token[], rules: Rules): TokenOp[] {
  const intern = new Map<string, number>()
  const internList = (tokens: Token[]): number[] => {
    const ids = new Array<number>(tokens.length)
    const { ignoreWhitespace, ignoreCase } = rules
    for (let i = 0; i < tokens.length; i++) {
      let x = tokens[i]!.text
      if (ignoreWhitespace) x = x.replace(/\s+/g, ' ')
      if (ignoreCase) x = x.toLowerCase()
      let id = intern.get(x)
      if (id === undefined) {
        id = intern.size
        intern.set(x, id)
      }
      ids[i] = id
    }
    return ids
  }
  const pairs = sequenceMatches(internList(leftTokens), internList(rightTokens))
  const ops: TokenOp[] = []
  let li = 0
  let ri = 0
  for (const [l, r] of pairs) {
    while (li < l) ops.push({ kind: 'del', l: leftTokens[li++]! })
    while (ri < r) ops.push({ kind: 'ins', r: rightTokens[ri++]! })
    ops.push({ kind: 'eq', l: leftTokens[l]!, r: rightTokens[r]! })
    li = l + 1
    ri = r + 1
  }
  while (li < leftTokens.length) ops.push({ kind: 'del', l: leftTokens[li++]! })
  while (ri < rightTokens.length) ops.push({ kind: 'ins', r: rightTokens[ri++]! })
  return ops
}

type SideToken = Token & { fragment: boolean }

/**
 * The tokens of a text as it was before its pending insertions, placed in
 * the text as it stands. A token ends where a pending change starts or ends,
 * so each is one stretch of the text and wholly plain or wholly deleted.
 */
function baseTokens(
  text: string,
  states: readonly TrackedState[],
  granularity: CompareGranularity,
  from = 0,
  to = text.length,
): SideToken[] {
  const at: number[] = []
  let base = ''
  for (let i = from; i < to; i++) {
    if (states[i] === 'ins') continue
    at.push(i)
    base += text[i]
  }
  const word = (i: number) => i >= 0 && i < text.length && /\S/.test(text[i]!)
  const out: SideToken[] = []
  for (const token of tokenize(base, granularity)) {
    let first = token.start
    for (let k = token.start + 1; k <= token.end; k++) {
      const cut =
        k === token.end || at[k] !== at[k - 1]! + 1 || states[at[k]!] !== states[at[k - 1]!]
      if (!cut) continue
      const start = at[first]!
      const end = at[k - 1]! + 1
      out.push({
        text: base.slice(first, k),
        start,
        end,
        // a piece of a longer word: the word has no equal to be compared with
        fragment: word(start) && (word(start - 1) || word(end)),
      })
      first = k
    }
  }
  return out
}

/**
 * The token differences of two texts that hold tracked changes. Each side is
 * compared as it was before its pending insertions, so a change one side
 * tracks is not a difference; the inserted text of each side then goes in
 * where its own document has it (an insertion of the original as text only
 * the original has, one of the revised document as text only it has).
 * Rejecting every change of the result therefore gives the original as it
 * was before its own.
 */
function trackedTokenOps(
  leftText: string,
  rightText: string,
  granularity: CompareGranularity,
  tracked: TrackedFlags,
  rules: Rules,
): TokenOp[] {
  const words = tokenOps(
    baseTokens(leftText, tracked.left, granularity),
    baseTokens(rightText, tracked.right, granularity),
    rules,
  )
  // a word one side tracks only a piece of has no equal: compare the stretch by character
  const ops: TokenOp[] = []
  for (const stretch of stretches(words)) {
    const gone = stretch.flatMap((op) => (op.kind === 'del' ? [op.l as SideToken] : []))
    const come = stretch.flatMap((op) => (op.kind === 'ins' ? [op.r as SideToken] : []))
    if (gone.length && come.length && [...gone, ...come].some((t) => t.fragment)) {
      ops.push(
        ...tokenOps(
          baseTokens(leftText, tracked.left, 'char', gone[0]!.start, gone[gone.length - 1]!.end),
          baseTokens(rightText, tracked.right, 'char', come[0]!.start, come[come.length - 1]!.end),
          rules,
        ),
      )
    } else ops.push(...stretch)
  }

  // the pending insertions of each side, where its own text has them
  const placed: TokenOp[] = []
  let li = 0
  let ri = 0
  const leftUpTo = (to: number) => {
    if (to > li)
      placed.push({ kind: 'del', l: { text: leftText.slice(li, to), start: li, end: to } })
  }
  const rightUpTo = (to: number) => {
    if (to > ri)
      placed.push({ kind: 'ins', r: { text: rightText.slice(ri, to), start: ri, end: to } })
  }
  for (const op of ops) {
    if (op.kind !== 'ins') {
      leftUpTo(op.l.start)
      li = op.l.end
    }
    if (op.kind !== 'del') {
      rightUpTo(op.r.start)
      ri = op.r.end
    }
    placed.push(op)
  }
  leftUpTo(leftText.length)
  rightUpTo(rightText.length)

  // text one side inserts as a change and the other simply has is the same text, not two
  const out: TokenOp[] = []
  for (const stretch of stretches(placed)) {
    const gone = stretch.flatMap((op) => (op.kind === 'del' ? [op.l] : []))
    const come = stretch.flatMap((op) => (op.kind === 'ins' ? [op.r] : []))
    const whole = (tokens: Token[]) =>
      tokens.every((t, i) => i === 0 || t.start === tokens[i - 1]!.end)
    const pending =
      gone.some((t) => tracked.left[t.start] === 'ins') ||
      come.some((t) => tracked.right[t.start] === 'ins')
    const text = (tokens: Token[]) => tokens.map((t) => t.text).join('')
    if (
      pending &&
      gone.length &&
      come.length &&
      whole(gone) &&
      whole(come) &&
      text(gone) === text(come)
    ) {
      out.push({
        kind: 'eq',
        l: { text: text(gone), start: gone[0]!.start, end: gone[gone.length - 1]!.end },
        r: { text: text(come), start: come[0]!.start, end: come[come.length - 1]!.end },
      })
    } else out.push(...stretch)
  }
  return out
}

/** the ops cut into runs of differences and single equal tokens */
function stretches(ops: TokenOp[]): TokenOp[][] {
  const out: TokenOp[][] = []
  let open: TokenOp[] | null = null
  for (const op of ops) {
    if (op.kind === 'eq') {
      open = null
      out.push([op])
    } else if (open) open.push(op)
    else out.push((open = [op]))
  }
  return out
}

/** neighbouring deletions (or insertions) become one revision region */
function mergeChunks(chunks: Chunk[]): Chunk[] {
  const out: Chunk[] = []
  for (const chunk of chunks) {
    const last = out[out.length - 1]
    if (last && last.kind === chunk.kind && chunk.kind !== 'keep') {
      const lastRange = chunk.kind === 'del' ? last.left! : last.right!
      const range = chunk.kind === 'del' ? chunk.left! : chunk.right!
      if (lastRange[1] === range[0]) {
        lastRange[1] = range[1]
        continue
      }
    }
    out.push({ ...chunk })
  }
  return out
}

function hasRevision(chunks: Chunk[]): boolean {
  return chunks.some((c) => c.kind !== 'keep')
}

/** words (or characters) and the whitespace between them */
function tokenize(text: string, granularity: CompareGranularity): Token[] {
  const re = granularity === 'char' ? /[^\s]|\s+/g : WORD_TOKENS
  const out: Token[] = []
  for (const m of text.matchAll(re)) {
    out.push({ text: m[0], start: m.index, end: m.index + m[0].length })
  }
  return out
}

/** One shared vocabulary for the two sides of a comparison. */
function tokenIds(): (word: string) => number {
  const ids = new Map<string, number>()
  return (word) => {
    let id = ids.get(word)
    if (id === undefined) {
      id = ids.size
      ids.set(word, id)
    }
    return id
  }
}

/** the runs covering a char range of the paragraph text */
function sliceRuns(runs: Run[], start: number, end: number): Run[] {
  const out: Run[] = []
  let pos = 0
  for (const run of runs) {
    const runStart = pos
    const runEnd = pos + run.text.length
    pos = runEnd
    if (runEnd <= start || runStart >= end) continue
    const from = Math.max(start, runStart)
    const to = Math.min(end, runEnd)
    const text = run.text.slice(from - runStart, to - runStart)
    if (!text) continue
    out.push({ ...run, text })
  }
  return out
}

/** the char offset each run starts at */
function runStarts(runs: Run[]): number[] {
  const out: number[] = []
  let pos = 0
  for (const run of runs) {
    out.push(pos)
    pos += run.text.length
  }
  return out
}

/** the formatting of the run a token starts in */
function styleOf(runs: Run[], starts: number[], token: Token, cache: Map<Run, string>): string {
  const index = runIndexAt(starts, token.start)
  const run = index >= 0 ? runs[index] : undefined
  if (!run) return ''
  const previous = cache.get(run)
  if (previous !== undefined) return previous
  const key = JSON.stringify([
    run.styleId ?? null,
    run.bold ?? false,
    run.italic ?? false,
    run.underline ?? false,
    run.strike ?? false,
    run.dstrike ?? false,
    run.color ?? null,
    run.sizeHalfPoints ?? null,
    run.font ?? null,
    run.fontAscii ?? null,
    run.eastAsiaFont ?? null,
    run.highlight ?? null,
    run.shading ?? null,
    run.vertAlign ?? null,
    run.caps ?? null,
    run.vanish ?? false,
    run.charSpacingTwips ?? null,
    run.charScalePct ?? null,
    run.rtl ?? false,
  ])
  cache.set(run, key)
  return key
}

/** the run that holds a char offset */
function runIndexAt(starts: number[], offset: number): number {
  let lo = 0
  let hi = starts.length - 1
  let ans = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (starts[mid]! <= offset) {
      ans = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  return ans
}

/** the block as the generator wants it, with the given runs */
function generatedFrom(block: Block, runs: Run[]): GeneratedBlock {
  const type: GeneratedBlock['type'] =
    block.type === 'heading' ? 'heading' : block.type === 'listItem' ? 'listItem' : 'paragraph'
  return {
    type,
    ...(block.level !== undefined ? { level: block.level } : {}),
    ...(block.outlineOnly ? { outlineOnly: true } : {}),
    ...(block.styleId !== undefined ? { styleId: block.styleId } : {}),
    ...(block.list ? { list: block.list } : {}),
    ...(block.format ? { format: block.format } : {}),
    ...(block.rawPPr !== undefined ? { rawPPr: block.rawPPr } : {}),
    ...(block.bookmarks ? { bookmarks: block.bookmarks } : {}),
    ...(block.hiddenBookmarks ? { hiddenBookmarks: block.hiddenBookmarks } : {}),
    ...(block.commentStarts ? { commentStarts: block.commentStarts } : {}),
    ...(block.commentEnds ? { commentEnds: block.commentEnds } : {}),
    ...(block.sdtShell ? { sdtShell: block.sdtShell } : {}),
    runs,
  }
}

/**
 * The block-level w:ins / w:del wrapper of a whole block, unless the block
 * sits in a content control: the shell bytes ride on the block, and a wrapper
 * around them would open w:del before w:sdt. The runs carry the marks there.
 */
function blockRevision(
  block: Block,
  kind: 'ins' | 'del',
  author: string,
  date: string,
  ids: RevisionIds,
): { revision?: SaveBlock['revision'] } {
  if (block.sdtShell) return {}
  return { revision: { kind, author, date, id: ids.take() } }
}

/** an unchanged block: the original bytes, untouched */
function originalPassthrough(block: Block): SaveBlock {
  if (block.docxIndex !== null) return { kind: 'original', docxIndex: block.docxIndex }
  return { kind: 'generated', block: generatedFrom(block, block.runs ?? []) }
}

/**
 * Blocks of the original carry the halves of its content controls: the first
 * block of a control its opening, the last one its closing. They stay only
 * where a run of such blocks holds whole controls; a half whose other half the
 * revised document did not take would leave the control open.
 */
function settleControls(blocks: SaveBlock[], fromOriginal: (block: SaveBlock) => boolean): void {
  const depthOf = (xml: string): number =>
    xml.split('<w:sdt>').length - xml.split('</w:sdt>').length
  const halves = (block: SaveBlock): [string, string] => {
    if (block.kind === 'generated')
      return [block.block.sdtShell?.openXml ?? '', block.block.sdtShell?.closeXml ?? '']
    if (block.kind !== 'xml') return ['', '']
    const { head, tail } = splitContentControlHalves(block.xml)
    return [head, tail]
  }
  for (let start = 0; start < blocks.length;) {
    let end = start
    while (end < blocks.length && fromOriginal(blocks[end]!)) end++
    if (end === start) {
      start++
      continue
    }
    let depth = 0
    let whole = true
    for (const block of blocks.slice(start, end)) {
      const [open, close] = halves(block)
      depth += depthOf(open) + depthOf(close)
      if (depth < 0) whole = false
    }
    if (depth !== 0 || !whole) {
      for (const block of blocks.slice(start, end)) {
        if (block.kind === 'generated') delete block.block.sdtShell
        else if (block.kind === 'xml') block.xml = splitContentControlHalves(block.xml).body
      }
    }
    start = end
  }
}

/** a block the revised document dropped */
function deletedBlock(block: Block, author: string, date: string, ids: RevisionIds): SaveBlock {
  const revision: RevisionInfo = { author, date, id: ids.take() }
  if (block.runs) {
    const runs = comparableRuns(block.runs).map((r) => ({ ...foreignRun(r), del: revision }))
    return {
      kind: 'generated',
      block: generatedFrom(block, runs),
      ...blockRevision(block, 'del', author, date, ids),
    }
  }
  if (block.type === 'image') {
    return {
      kind: 'generated',
      block: generatedFrom(block, [{ text: '[picture]', del: revision }]),
      revision: { kind: 'del', author, date, id: ids.take() },
    }
  }
  const original = block.originalXml ?? ''
  const { openXml = '', closeXml = '' } = block.sdtShell ?? {}
  const body = settledXml(
    withoutForeignObjects(original.slice(openXml.length, original.length - closeXml.length)),
  )
  const mark = { kind: 'del' as const, author, date, id: ids.take() }
  if (isLoneParagraph(body) && /<w:r[\s>]/.test(body)) {
    const paragraph = markParagraphRevision(
      struckParagraph(body, revision),
      'del',
      revisionAttributes(mark),
    )
    return { kind: 'xml', xml: openXml + paragraph + closeXml }
  }
  return { kind: 'xml', xml: openXml + body + closeXml, revision: mark }
}

/** a deletion cannot hold another one: what the original still tracked inside the block is accepted */
function settledXml(xml: string): string {
  return countTrackedChangesXml(xml) > 0 ? applyTrackedChangesXml(xml, 'accept').xml : xml
}

/**
 * A lone paragraph kept as its XML, struck the way Word strikes one: each run
 * inside a deletion and a link to a bookmark as a HYPERLINK field. Word stops
 * responding on a table of contents removed under one deletion around its
 * paragraphs, or with link elements left around the struck runs.
 */
function struckParagraph(xml: string, revision: RevisionInfo): string {
  const open = `<w:del${revisionAttributes(revision)}>`
  const struck = (runs: string): string => `${open}${runs}</w:del>`
  return wrapRuns(xml, open, '</w:del>')
    .replace(/<(\/?)w:(t|instrText)(?=[\s>/])/g, (_, slash: string, name: string) =>
      name === 't' ? `<${slash}w:delText` : `<${slash}w:delInstrText`,
    )
    .replace(EMPTY_LINK, '')
    .replace(
      /<w:hyperlink\b([^>]*)>([\s\S]*?)<\/w:hyperlink>/g,
      (_, attrs: string, inner: string) => {
        const anchor = /\bw:anchor=(?:"([^"]*)"|'([^']*)')/
          .exec(attrs)
          ?.slice(1)
          .find((v) => v !== undefined)
        if (!anchor) return inner
        return (
          struck(
            '<w:r><w:fldChar w:fldCharType="begin"/></w:r>' +
              `<w:r><w:delInstrText xml:space="preserve"> HYPERLINK \\l "${anchor}" </w:delInstrText></w:r>` +
              '<w:r><w:fldChar w:fldCharType="separate"/></w:r>',
          ) +
          inner +
          struck('<w:r><w:fldChar w:fldCharType="end"/></w:r>')
        )
      },
    )
}

/** a block the revised document added */
function insertedBlock(block: Block, author: string, date: string, ids: RevisionIds): SaveBlock {
  const revision: RevisionInfo = { author, date, id: ids.take() }
  if (block.runs) {
    const runs = comparableRuns(block.runs).map((r) => ({ ...emittedRun(r), ins: revision }))
    return {
      kind: 'generated',
      block: generatedFrom(block, runs),
      ...blockRevision(block, 'ins', author, date, ids),
    }
  }
  if (block.docxIndex !== null) {
    return {
      kind: 'original',
      docxIndex: block.docxIndex,
      revision: { kind: 'ins', author, date, id: ids.take() },
    }
  }
  return {
    kind: 'xml',
    xml: block.originalXml ?? '',
    revision: { kind: 'ins', author, date, id: ids.take() },
  }
}

/** stands in for a picture in the compared text, so a picture is a token the diff keeps or moves */
const PICTURE_TOKEN = '\uFFFC'

/**
 * The runs as a reader sees them with every pending change accepted: deleted
 * text is gone, inserted text is plain. A picture becomes a one-character
 * token so it survives slicing by character range.
 */
function comparableRuns(runs: Run[]): Run[] {
  const out: Run[] = []
  for (const run of runs) {
    if (run.del) continue
    const { ins: _ins, ...rest } = run
    out.push(rest.image && !rest.text ? { ...rest, text: PICTURE_TOKEN } : rest)
  }
  return out
}

/** a run of the revised document, the picture token folded back into the picture run */
function emittedRun(run: Run): Run {
  return run.image && run.text === PICTURE_TOKEN ? { ...run, text: '' } : run
}

/**
 * A run of the original document that ends up in the redline: its picture
 * points at a media part the revised package does not have, so the deletion
 * names it instead of carrying it.
 */
function foreignRun(run: Run): Run {
  if (!run.image) return run
  const { image: _image, ...rest } = run
  return { ...rest, text: '[picture]' }
}

const OBJECT_TAG = /<(\/?)w:(?:drawing|pict|object)(?=[\s>/])[^>]*?(\/?)>/g

/** a text box holds drawings of its own, so an object ends at the close that matches its opening */
function withoutObjects(xml: string): string {
  let out = ''
  let kept = 0
  let depth = 0
  for (const tag of xml.matchAll(OBJECT_TAG)) {
    const closing = tag[1] === '/'
    if (depth === 0) {
      if (closing) continue
      out += xml.slice(kept, tag.index)
    }
    if (tag[2] !== '/') depth += closing ? -1 : 1
    if (depth <= 0) {
      depth = 0
      kept = tag.index + tag[0].length
    }
  }
  return out + xml.slice(kept)
}

/** a link around nothing; a rewrite that pairs link tags would take it for the start of the next */
const EMPTY_LINK = /<w:hyperlink\b[^>]*\/>/g

/** drop the drawings, VML pictures, embedded objects, links and references of a fragment from the other package */
function withoutForeignObjects(xml: string): string {
  return withoutObjects(xml)
    .replace(EMPTY_LINK, '')
    .replace(
      /<w:hyperlink\b([^>]*)>([\s\S]*?)<\/w:hyperlink>/g,
      (link, attrs: string, inner: string) => (/\br:id=/.test(attrs) ? inner : link),
    )
    .replace(/<w:(?:footnote|endnote|comment)Reference\b[^>]*\/>/g, '')
    .replace(/<w:commentRange(?:Start|End)\b[^>]*\/>/g, '')
}

/**
 * Revision ids are unique across the document: they start above every id the
 * revised document already uses, so the redline never repeats one.
 */
class RevisionIds {
  private next: number

  constructor(documentXml: string) {
    let max = 0
    for (const m of documentXml.matchAll(/\bw:id\s*=\s*["'](\d+)["']/g)) {
      max = Math.max(max, parseInt(m[1]!, 10))
    }
    this.next = Math.max(9001, max + 1)
  }

  take(): string {
    return String(this.next++)
  }

  /** the first id not handed out yet */
  peek(): number {
    return this.next
  }
}

const alignmentOf = (aligned: Array<Aligned<{ index: number }>>): TextAlignment[] =>
  aligned.map((entry) =>
    entry.kind === 'pair'
      ? { kind: 'pair', left: entry.left.index, right: entry.right.index }
      : entry.kind === 'removed'
        ? { kind: 'removed', left: entry.left.index }
        : { kind: 'added', right: entry.right.index },
  )

/** how two lists of block texts line up: a block both have, or one only one side has */
export type TextAlignment =
  | { kind: 'pair'; left: number; right: number }
  | { kind: 'removed'; left: number }
  | { kind: 'added'; right: number }

/**
 * The paragraph alignment of a comparison, for a caller that holds the two
 * documents in its own model: identical texts anchor the sequence and the
 * texts between two anchors pair up when they share enough words.
 */
export function alignTexts(
  left: readonly string[],
  right: readonly string[],
  ignore: TextCompareIgnore = {},
): TextAlignment[] {
  const rules = textRules(ignore)
  const units = (texts: readonly string[]) => texts.map((text, index) => ({ index, text }))
  return alignmentOf(alignUnits(units(left), units(right), rules))
}

/** a piece of a compared text: kept, deleted (a range of the original) or inserted (a range of the revised) */
export interface TextChunk {
  kind: 'keep' | 'del' | 'ins'
  left?: [number, number]
  right?: [number, number]
}

/** differences a text comparison sets aside */
export interface TextCompareIgnore {
  case?: boolean
  whitespace?: boolean
}

const textRules = (ignore: TextCompareIgnore): Rules => ({
  ignoreCase: ignore.case ?? false,
  ignoreWhitespace: ignore.whitespace ?? false,
  ignoreFormatting: true,
})

/** the word-level (or character-level) differences of two paragraph texts, formatting set aside */
export function diffText(
  left: string,
  right: string,
  granularity: CompareGranularity = 'word',
  ignore: TextCompareIgnore = {},
): TextChunk[] {
  return paragraphChunks([{ text: left }], [{ text: right }], granularity, textRules(ignore)).map(
    ({ kind, left: l, right: r }) => ({
      kind,
      ...(l ? { left: l } : {}),
      ...(r ? { right: r } : {}),
    }),
  )
}

/**
 * The differences of two paragraph texts that hold tracked changes, both read
 * with their markup: a `keep` chunk flagged `carry` is text one side tracks,
 * character for character over the other side's range.
 */
export function diffTrackedText(
  left: string,
  right: string,
  tracked: TrackedFlags,
  granularity: CompareGranularity = 'word',
  ignore: TextCompareIgnore = {},
): Array<TextChunk & { carry?: boolean }> {
  return paragraphChunks(
    [{ text: left }],
    [{ text: right }],
    granularity,
    textRules(ignore),
    tracked,
  ).map(({ kind, left: l, right: r, carry }) => ({
    kind,
    ...(l ? { left: l } : {}),
    ...(r ? { right: r } : {}),
    ...(carry ? { carry } : {}),
  }))
}
