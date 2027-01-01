/** Index visible source rows by the members of each requested set of fields. A
 * set is grouped once, on first use, so a lookup reads only its own rows. Groups
 * keep source order for sums, and only member combinations that occur are stored,
 * never the cross product of dimensions (including for sparse pivots). */
export function pivotRowLookup<Row>(
  rows: readonly Row[],
  keyOf: (field: number, row: Row) => string,
) {
  const shapes = new Map<string, Map<string, Row[]>>()
  return (predicates: readonly { field: number; key: string }[]): readonly Row[] => {
    if (predicates.length === 0) return rows
    const shape = predicates.map(({ field }) => field).join()
    let groups = shapes.get(shape)
    if (!groups) {
      groups = new Map()
      for (const row of rows) {
        const groupKey = JSON.stringify(predicates.map(({ field }) => keyOf(field, row)))
        const group = groups.get(groupKey)
        if (group) group.push(row)
        else groups.set(groupKey, [row])
      }
      shapes.set(shape, groups)
    }
    return groups.get(JSON.stringify(predicates.map(({ key }) => key))) ?? []
  }
}
