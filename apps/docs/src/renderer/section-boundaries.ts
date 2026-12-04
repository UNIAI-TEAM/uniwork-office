/** First section whose inclusive end contains an original block. Preserve file order
 * even for repeated or out-of-order boundaries left by pending section edits. */
export function indexSectionEnds(sections: ReadonlyArray<{ lastBlockIndex: number }>) {
  // A boundary hidden by an earlier, larger end can never be the first match.
  const ends: number[] = []
  const owners: number[] = []
  sections.forEach(({ lastBlockIndex: end }, i) => {
    if (!Number.isNaN(end) && (!ends.length || end > ends[ends.length - 1])) {
      ends.push(end)
      owners.push(i)
    }
  })
  return (index: number): number => {
    let lo = 0
    let hi = ends.length
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2)
      if (index <= ends[mid]) hi = mid
      else lo = mid + 1
    }
    return owners[lo] ?? -1
  }
}
