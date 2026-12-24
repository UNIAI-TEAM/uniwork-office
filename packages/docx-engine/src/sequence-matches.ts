/**
 * Exact longest common subsequence for document paragraphs and text tokens.
 * Match equal heads immediately; on a tie discard the left item first. Both
 * rules matter for the position of a change among repeated words or blank lines.
 */
export function sequenceMatches<T extends string | number>(
  left: readonly T[],
  right: readonly T[],
): Array<[number, number]> {
  return sequenceMatchesWithin(left, right, Infinity)!
}

/** The same alignment, or null if the next band exceeds the remaining cell allowance. */
export function sequenceMatchesWithin<T extends string | number>(
  left: readonly T[],
  right: readonly T[],
  remainingCells: number,
): Array<[number, number]> | null {
  const pairs: Array<[number, number]> = []
  let start = 0
  while (start < left.length && start < right.length && left[start] === right[start]) {
    pairs.push([start, start])
    start++
  }
  const n = left.length - start
  const m = right.length - start
  if (!n || !m) return pairs

  // A path with at most k insertions/deletions never strays more than k
  // diagonals from the origin. Widen until the exact result fits; do not
  // pre-match a common suffix, which could select a different repeated item.
  const full = Math.max(n, m)
  const smallMatrix = n * m <= 16_000_000
  for (let k = Math.min(full, Math.max(4, Math.abs(n - m))); ; k = Math.min(full, k * 4)) {
    // On a small enough, widely changed middle, finish in a single dense pass.
    // Bounded callers must still get the chance to finish in a narrower band.
    if (remainingCells === Infinity && smallMatrix && k >= full / 8) k = full
    // Include the boundary column and charge each widening before allocating its table.
    const cells = n * Math.min(m + 1, 2 * k + 1)
    if (cells > remainingCells) return null
    remainingCells -= cells
    const width = Math.min(m, 2 * k + 1)
    const advanceRight = new Uint8Array(Math.ceil((n * width) / 8))
    const cost = new Uint32Array(m + 1)
    if (k === full && smallMatrix) {
      // LCS lengths on one rolling row. The packed decisions have exactly
      // the same tie policy as the band's edit distances.
      for (let i = n - 1; i >= 0; i--) {
        const value = left[start + i]
        let beside = 0
        let diagonal = 0
        for (let j = m - 1; j >= 0; j--) {
          const below = cost[j]!
          if (value === right[start + j]) cost[j] = beside = diagonal + 1
          else if (beside > below) {
            const bit = i * m + j
            advanceRight[bit >>> 3]! |= 1 << (bit & 7)
            cost[j] = beside
          } else beside = below
          diagonal = below
        }
      }
    } else {
      for (let j = Math.max(0, n - k); j <= m; j++) cost[j] = m - j
      for (let i = n - 1; i >= 0; i--) {
        const lo = Math.max(0, i - k)
        const hi = Math.min(m, i + k)
        let beside = Infinity
        let diagonal = cost[hi + 1]!
        for (let j = hi; j >= lo; j--) {
          const below = j < i + 1 - k ? Infinity : cost[j]!
          if (j === m) beside = n - i
          else if (left[start + i] === right[start + j]) beside = diagonal
          else if (beside < below) {
            const bit = i * width + j - lo
            advanceRight[Math.floor(bit / 8)]! |= 1 << (bit % 8)
            beside++
          } else beside = below + 1
          cost[j] = beside
          diagonal = below
        }
      }
    }
    if (cost[0]! > k && k < full) {
      // Entirely replaced passages have no alignment to reconstruct.
      if (k === Math.max(4, Math.abs(n - m))) {
        const keys = new Set(left.slice(start))
        if (!right.some((value, index) => index >= start && keys.has(value))) return pairs
      }
      continue
    }
    let i = 0
    let j = 0
    while (i < n && j < m) {
      if (left[start + i] === right[start + j]) {
        pairs.push([start + i++, start + j++])
      } else {
        const bit = i * width + j - Math.max(0, i - k)
        if (advanceRight[Math.floor(bit / 8)]! & (1 << (bit % 8))) j++
        else i++
      }
    }
    return pairs
  }
}
