/** Index visible source rows by the members of each requested field. Starting
 * with the smallest bucket keeps source order for sums and avoids constructing
 * the cross product of dimensions (including for sparse pivots). */
export function pivotRowLookup<Row>(
  rows: readonly Row[],
  keyOf: (field: number, row: Row) => string,
) {
  const fields = new Map<number, Map<string, Row[]>>()
  return (predicates: readonly { field: number; key: string }[]): readonly Row[] => {
    let candidates = rows
    let chosen = -1
    for (let i = 0; i < predicates.length; i++) {
      const { field, key } = predicates[i]!
      let members = fields.get(field)
      if (!members) {
        members = new Map()
        for (const row of rows) {
          const label = keyOf(field, row)
          const group = members.get(label)
          if (group) group.push(row)
          else members.set(label, [row])
        }
        fields.set(field, members)
      }
      const group = members.get(key)
      if (!group) return []
      if (chosen < 0 || group.length < candidates.length) {
        chosen = i
        candidates = group
      }
    }
    return predicates.length < 2
      ? candidates
      : candidates.filter((row) =>
          predicates.every(({ field, key }, i) => i === chosen || keyOf(field, row) === key),
        )
  }
}
