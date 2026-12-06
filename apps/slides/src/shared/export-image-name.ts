/** Pad every page to the same width so sorting by filename preserves slide order. */
export function exportImageName(
  base: string,
  page: number,
  count: number,
  ext: 'png' | 'jpg',
): string {
  return `${base}-${String(page).padStart(Math.max(2, String(count).length), '0')}.${ext}`
}
