import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { OPEN_DIALOG_EXTENSIONS } from '../shared/open-extensions'

/** Every extension the suite opens; also the contract the packaged file
 *  associations must advertise (tests/file-associations.test.ts), so a file
 *  the app accepts is one the OS can send it. */
export { OPEN_DIALOG_EXTENSIONS as LAUNCHABLE_EXTS }

const SUPPORTED_LAUNCH_RE = new RegExp(`\\.(${OPEN_DIALOG_EXTENSIONS.join('|')})$`, 'i')
const UNSUPPORTED_LAUNCH_RE = /\.(rtf|pps|xlsb|pages|key|numbers)$/i

interface LaunchPayload {
  launchPaths?: unknown
  launchPath?: unknown
}

function payloadLaunchPaths(additionalData: unknown): string[] {
  if (!additionalData || typeof additionalData !== 'object') return []
  const data = additionalData as LaunchPayload
  const paths = Array.isArray(data.launchPaths)
    ? data.launchPaths.filter((path): path is string => typeof path === 'string' && path.length > 0)
    : []
  if (typeof data.launchPath === 'string' && data.launchPath.length > 0) paths.push(data.launchPath)
  return paths
}

const URL_ARG_RE = /^[a-z][a-z0-9+.-]+:\/\//i
const NETWORK_PATH_RE = /^[\\/]{2}/

/**
 * A desktop entry with %U hands files over as file:// URLs instead of paths.
 * Only a local file URL names a document: a remote host (`file://server/share`,
 * a UNC path on Windows), another scheme or a URL that does not convert gives
 * null. A plain path comes back unchanged.
 */
function launchArgPath(arg: string): string | null {
  if (!URL_ARG_RE.test(arg)) return arg
  if (!/^file:/i.test(arg)) return null
  try {
    const path = fileURLToPath(arg)
    return NETWORK_PATH_RE.test(path) ? null : path
  } catch {
    return null
  }
}

export function collectLaunchPaths(
  argv: readonly string[],
  additionalData?: unknown,
  exists: (path: string) => boolean = existsSync,
): string[] {
  const args = argv.map(launchArgPath).filter((path): path is string => path !== null)
  const supported = args.filter((path) => SUPPORTED_LAUNCH_RE.test(path) && exists(path))
  const payload = payloadLaunchPaths(additionalData)
  const fallback =
    supported.length === 0 && payload.length === 0
      ? args.find((path) => UNSUPPORTED_LAUNCH_RE.test(path) && exists(path))
      : undefined
  return [...new Set([...supported, ...payload, ...(fallback ? [fallback] : [])])]
}
