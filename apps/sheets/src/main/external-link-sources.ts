import { realpath, stat } from 'node:fs/promises'
import { extname, isAbsolute } from 'node:path'

/** Resolve only sources the host permits. Never contact a network share just
 * because a downloaded workbook named it. A missing source keeps its cache. */
export async function approvedLinkSources(
  links: readonly { source: string | null }[],
  permitted: (path: string) => boolean,
  inspect?: (path: string) => void,
): Promise<Record<string, string>> {
  const approved: Record<string, string> = Object.create(null)
  for (const raw of new Set(links.map((link) => link.source))) {
    if (
      !raw ||
      !isAbsolute(raw) ||
      /^[\\/]{2}/.test(raw) ||
      !['.xlsx', '.xlsm', '.xltx', '.xltm'].includes(extname(raw).toLowerCase()) ||
      !permitted(raw)
    )
      continue
    let actual: string
    try {
      actual = await realpath(raw)
    } catch {
      continue
    }
    if (
      /^[\\/]{2}/.test(actual) ||
      !permitted(actual) ||
      !(await stat(actual).catch(() => null))?.isFile()
    )
      continue
    inspect?.(actual)
    approved[raw] = actual
  }
  return approved
}
