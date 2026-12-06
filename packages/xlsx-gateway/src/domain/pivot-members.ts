/** Member identity is an Excel scalar; the caption is only its presentation. */
export type PivotNumberCaptions = ReadonlyMap<number, ReadonlyMap<number, string>>
export type PivotMember = string | number | boolean | null
export interface PivotAxisMembers {
  readonly field: number
  readonly values: readonly PivotMember[]
}
export function pivotMemberKey(value: PivotMember | undefined): string {
  return JSON.stringify(value ?? null)
}
export function pivotCaption(value: PivotMember): string {
  return String(value ?? '')
}
/** The old string-only DSL can select a value by caption only when unique. */
export function uniqueCaptionIndex(labels: readonly string[], caption: string): number {
  let found = -1
  for (let i = 0; i < labels.length; i++) {
    if (labels[i] !== caption) continue
    if (found !== -1) return -1
    found = i
  }
  return found
}
