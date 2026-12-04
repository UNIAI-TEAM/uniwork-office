/** Keep a few pdf.js worker requests in flight. Consume results in page order, without retaining
 * the raw annotations for the entire document. read receives a zero-based page index. */
export async function* readPageBatches<T>(count: number, read: (index: number) => Promise<T>) {
  const limit = 8
  for (let first = 0; first < count; first += limit) {
    yield* await Promise.all(
      Array.from({ length: Math.min(limit, count - first) }, (_, offset) => read(first + offset)),
    )
  }
}
