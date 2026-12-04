/// Hidden rows have the same accumulated height as their previous neighbor.
/// Jump over each run of equal positions in the sheet's physical coordinates.
export function* boundaryRows(
  accumulation: readonly number[],
  start: number,
  end: number,
): Iterable<number> {
  let index = start
  while (index <= end) {
    const position = accumulation[index]!
    yield index
    index += 1
    if (accumulation[index] !== position) continue
    let low = index + 1
    let high = end + 1
    while (low < high) {
      const mid = low + Math.floor((high - low) / 2)
      if (accumulation[mid]! <= position) low = mid + 1
      else high = mid
    }
    index = low
  }
}

export function* distinctBoundaries(
  accumulation: readonly number[],
  start: number,
  end: number,
): Iterable<number> {
  for (const row of boundaryRows(accumulation, start, end)) yield accumulation[row]!
}
