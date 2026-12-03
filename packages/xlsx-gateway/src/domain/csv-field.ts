/** RFC 4180 field encoding for both Sheets and the CLI. Optional text markers
 * protect formula-shaped values while retaining ordinary signed numbers and handles. */
export function csvField(text: string, neutralizeFormulas = false): string {
  let value = text.replace(/\r\n|\r/g, '\n')
  if (neutralizeFormulas) {
    const trimmed = value.replace(/^ +/, '')
    if (
      /^[=\t]/.test(trimmed) ||
      (/^[@+-]/.test(trimmed) &&
        (/[A-Za-z_][A-Za-z0-9_.]*\(/.test(trimmed) ||
          (trimmed.includes('|') && trimmed.includes('!'))))
    ) {
      value = "'" + value
    }
  }
  return /[",\n]/.test(value) ? '"' + value.replace(/"/g, '""') + '"' : value
}
