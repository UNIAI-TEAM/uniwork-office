/// Fetch a table from a remote source, for a workbook's data connection.
///
/// A workbook's web query names a URL; refreshing it means fetching that
/// address and reading the table out of the answer. (A text query names a local
/// file instead, which the SSRF gate rightly refuses, so only web queries are
/// refreshed for now.) This module does the fetch and the reading, and nothing
/// else: no workbook is touched here, the caller decides where the rows land.
///
/// The fetch goes through the SSRF gate (`fetchWithSsrfGuard`), because the
/// address comes out of a file the app did not write — a workbook could name
/// loopback, a cloud metadata endpoint or a UNC share. The body is capped, and
/// so is the table: a page that answers with a gigabyte of markup must not
/// turn into a gigabyte of cells.
import { fetchWithSsrfGuard } from '@genoffice/electron-utils/safe-remote-url'
import { readBodyCapped } from '@genoffice/electron-utils/remote-image'
import { csvRows, resolveImportDelimiter } from '@genoffice/xlsx-gateway/gateway/csv-import'
import type { RefreshedTable } from '@genoffice/xlsx-gateway/gateway/xlsx-connection-refresh'
import { parseFragment } from 'parse5'

/// A table this large is already past what a spreadsheet shows; the cap keeps
/// a hostile page from turning into an allocation spike.
const MAX_REMOTE_TABLE_BYTES = 16 * 1024 * 1024
const MAX_REMOTE_TABLE_ROWS = 50_000
const MAX_REMOTE_TABLE_COLUMNS = 1_000
/// Cells longer than this are clipped: a page can put a whole document into
/// one cell, and the value would be unreadable in the grid anyway.
const MAX_REMOTE_TABLE_CELL_CHARS = 32_767
/// A server that trickles its answer must not pin the refresh (and its status
/// bar) forever: the caller has no cancel button, so the fetch owns a deadline.
export const REMOTE_TABLE_TIMEOUT_MS = 30_000

interface TextNode {
  readonly nodeName: '#text'
  readonly value: string
}

interface ElementNode {
  readonly nodeName: string
  readonly tagName?: string
  readonly value?: string
  readonly childNodes?: readonly TreeNode[]
}

type TreeNode = TextNode | ElementNode

function isElement(node: TreeNode): node is ElementNode {
  return node.nodeName !== '#text'
}

function childrenOf(node: TreeNode): readonly TreeNode[] {
  return isElement(node) ? (node.childNodes ?? []) : []
}

// Walk the document once. A nested table owns its own rows; a layout table
// cannot duplicate its child's values or force recursion through arbitrary HTML.
export function parseHtmlTable(html: string): RefreshedTable | null {
  type Cell = { parts: string[]; length: number }
  type Frame = {
    node: TreeNode
    table?: Cell[][] | undefined
    row?: Cell[] | undefined
    cell?: Cell | undefined
  }
  const tables: Cell[][][] = []
  const stack: Frame[] = [{ node: parseFragment(html) as unknown as TreeNode }]
  let count = 0
  while (stack.length) {
    const f = stack.pop()!
    if (!isElement(f.node)) {
      if (f.cell && f.cell.length < MAX_REMOTE_TABLE_CELL_CHARS) {
        const str = f.node.value.slice(0, MAX_REMOTE_TABLE_CELL_CHARS - f.cell.length)
        f.cell.parts.push(str)
        f.cell.length += str.length
      }
      continue
    }
    let { table, row, cell } = f
    switch (f.node.tagName) {
      case 'script':
      case 'style':
        continue
      case 'table':
        table = []
        tables.push(table)
        row = undefined
        cell = undefined
        break
      case 'tr':
        if (!table) break
        if (table.length >= MAX_REMOTE_TABLE_ROWS) return null
        row = []
        table.push(row)
        cell = undefined
        break
      case 'td':
      case 'th':
        if (!row) break
        if (++count > 1_000_000 || row.length >= MAX_REMOTE_TABLE_COLUMNS) return null
        cell = { parts: [], length: 0 }
        row.push(cell)
        break
    }
    const children = childrenOf(f.node)
    for (let i = children.length - 1; i >= 0; i--)
      stack.push({ node: children[i]!, table, row, cell })
  }
  let best: Cell[][] = []
  for (const table of tables) {
    const nonempty = table.filter((r) => r.length)
    if (nonempty.length > best.length) best = nonempty
  }
  const [headers, ...rows] = best.map((r) =>
    r.map((c) => c.parts.join('').replace(/\s+/g, ' ').trim()),
  )
  return headers ? { headers, rows } : null
}

export function parseDelimitedTable(
  text: string,
  delimiter = resolveImportDelimiter(text),
): RefreshedTable | null {
  const rows: string[][] = []
  let cells = 0
  for (const row of csvRows(text, delimiter)) {
    if (row.length === 1 && row[0] === '') continue
    cells += row.length
    if (
      cells > 1_000_000 ||
      row.length > MAX_REMOTE_TABLE_COLUMNS ||
      rows.length >= MAX_REMOTE_TABLE_ROWS
    )
      return null
    rows.push(row)
  }
  const [headers, ...data] = rows
  return headers ? { headers, rows: data } : null
}

function clipCell(text: string): string {
  return text.length > MAX_REMOTE_TABLE_CELL_CHARS
    ? `${text.slice(0, MAX_REMOTE_TABLE_CELL_CHARS - 1)}…`
    : text
}

/** Clips every cell and drops a trailing empty row, as a page often ends with one. */
function finish(table: RefreshedTable): RefreshedTable {
  const clip = (row: readonly string[]): string[] => row.map((cell) => clipCell(cell))
  const rows = table.rows.map(clip)
  while (rows.length > 0 && rows[rows.length - 1]!.every((cell) => cell === '')) rows.pop()
  return { ...table, headers: clip(table.headers), rows }
}

/**
 * Fetches a table over HTTP. Returns null when the address is refused by the
 * SSRF gate, the answer is not a table, or the body cannot be read — the
 * caller shows the same "could not refresh" message for all of them, so the
 * reason stays out of the UI.
 */
export async function fetchRemoteTable(
  rawUrl: string,
  options: { readonly fetchImpl?: typeof fetch } = {},
): Promise<RefreshedTable | null> {
  let response: Response | null
  try {
    response = await fetchWithSsrfGuard(rawUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0',
        Accept: 'text/html,application/xhtml+xml,text/csv,text/plain;q=0.9,*/*;q=0.5',
      },
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      signal: AbortSignal.timeout(REMOTE_TABLE_TIMEOUT_MS),
    })
  } catch {
    return null
  }
  if (!response) return null
  if (!response.ok) {
    await response.body?.cancel()
    return null
  }
  let bytes: Uint8Array
  try {
    bytes = await readBodyCapped(response, MAX_REMOTE_TABLE_BYTES)
  } catch {
    return null
  }
  const contentType = response.headers.get('content-type') ?? ''
  const text = new TextDecoder('utf-8').decode(bytes)
  const looksDelimited = /text\/csv|text\/plain|application\/csv/i.test(contentType)
  // A CSV answer sometimes arrives as text/html. Falling back to the delimited
  // reader is only safe while the body does not look like markup — otherwise
  // every page on the web would come back as a one-row table.
  const looksLikeMarkup = /<[a-z!/][\s\S]*>/i.test(text)
  const table = looksDelimited
    ? parseDelimitedTable(text)
    : (parseHtmlTable(text) ?? (looksLikeMarkup ? null : parseDelimitedTable(text)))
  if (!table) return null
  return finish(table)
}
