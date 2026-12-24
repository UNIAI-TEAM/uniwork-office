/** A filter may cover an Excel sheet, but a save must not send a million JS row indices. */
export const MAX_FILTER_ROW_LIST = 100_000
export const MAX_FILTER_ROW_WORDS = 1_048_576 / 32

interface RowSpan {
  startRow: number
  endRow: number
}

export function validFilterRowMask(words: unknown, range: RowSpan): words is number[] {
  const count = range.endRow - range.startRow // excludes the header
  if (
    !Number.isInteger(range.startRow) ||
    !Number.isInteger(range.endRow) ||
    range.startRow < 0 ||
    range.endRow >= 1_048_576 ||
    count <= 0 ||
    !Array.isArray(words) ||
    words.length !== Math.ceil(count / 32)
  )
    return false
  for (const word of words)
    if (!Number.isInteger(word) || word < 0 || word > 0xffff_ffff) return false
  return count % 32 === 0 || words[words.length - 1] < 2 ** (count % 32)
}

export function filterRowVisibility(
  rows: number[] | ReadonlySet<number>,
  range: RowSpan,
): {
  hiddenRows: number[]
  hiddenRowMask?: number[]
} {
  if (Array.isArray(rows)) {
    if (rows.length <= MAX_FILTER_ROW_LIST) return { hiddenRows: rows }
  } else if (rows.size <= MAX_FILTER_ROW_LIST) {
    return { hiddenRows: [...rows] }
  }
  const count = range.endRow - range.startRow
  if (range.startRow < 0 || range.endRow >= 1_048_576 || count < 1)
    throw new RangeError('Invalid filter visibility range.')
  const words: number[] = Array(Math.ceil(count / 32)).fill(0)
  for (const row of rows) {
    const offset = row - range.startRow - 1
    if (!Number.isInteger(offset) || offset < 0 || offset >= count)
      throw new RangeError('Hidden row outside filter range.')
    words[offset >>> 5] = (words[offset >>> 5]! | (1 << (offset % 32))) >>> 0
  }
  return { hiddenRows: [], hiddenRowMask: words }
}

export function* rowsFromFilterMask(words: readonly number[], startRow: number): Generator<number> {
  for (let i = 0; i < words.length; i++) {
    let bits = words[i]!
    while (bits !== 0) {
      const bit = 31 - Math.clz32(bits & -bits)
      yield startRow + 1 + i * 32 + bit
      bits = (bits & (bits - 1)) >>> 0
    }
  }
}
