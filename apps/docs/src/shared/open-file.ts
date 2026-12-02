export const DOC_OPEN_EXTENSIONS = ['docx', 'doc', 'dot', 'odt', 'ott', 'hwp', 'hwpx'] as const

export function findDocxPath(argv: readonly string[]): string | null {
  return (
    argv.find((arg) => {
      const value = arg.trim()
      return value.length > 0 && !value.startsWith('-') && /\.docx$/i.test(value)
    }) ?? null
  )
}
