import type { App } from 'electron'
import { USER_FILE_PATHS_SEEN_CHANNEL, seenFilePaths } from './drop-open'
import { realpathSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { mayTouchPath } from './network-path'

// Shell and editor bundles share the process, but may load separate module instances.
const key = Symbol.for('uniwork.office.user-file-grants')
type Ledger = WeakMap<object, Set<string>>
const holder = globalThis as Record<symbol, Ledger | undefined>
const ledger = (holder[key] ??= new WeakMap<object, Set<string>>())

function existingPath(path: unknown): string | undefined {
  if (typeof path !== 'string' || !isAbsolute(path) || path.length > 4096) return undefined
  try {
    return realpathSync(path)
  } catch {
    return undefined
  }
}

/** Only main-process picks, preload-resolved drops and paste results call this. */
export function rememberUserFiles(view: object, paths: readonly string[]): void {
  for (const path of paths) {
    const real = existingPath(path)
    if (!real) continue
    let grants = ledger.get(view)
    if (!grants) ledger.set(view, (grants = new Set()))
    grants.delete(real)
    grants.add(real)
    if (grants.size > 512) grants.delete(grants.values().next().value!)
  }
}

/** a share is looked up only for a file the person gave this view, or one beside its document */
function mayLookUp(view: object, path: string, document?: string | null): boolean {
  return (
    mayTouchPath(path, document ? [dirname(document)] : []) ||
    ledger.get(view)?.has(resolve(path)) === true
  )
}

export function viewHasFile(view: object, path: string): boolean {
  if (!mayLookUp(view, path)) return false
  const real = existingPath(path)
  return real !== undefined && ledger.get(view)?.has(real) === true
}

function belowDocumentFolder(docPath: string, real: string): boolean {
  const root = existingPath(dirname(docPath))
  if (!root) return false
  const rel = relative(root, real)
  return rel !== '' && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)
}

/** A managed working copy never makes its private cache a local attachment folder. */
export function canReadAttachment(
  view: object,
  path: string,
  document: string | null | undefined,
  managed: (path: string) => boolean,
): boolean {
  if (!mayLookUp(view, path, document)) return false
  const real = existingPath(path)
  if (!real || managed(path) || (real !== path && managed(real))) return false
  return (
    ledger.get(view)?.has(real) === true ||
    (!!document && !managed(document) && belowDocumentFolder(document, real))
  )
}

/** A standalone editor has no shell IPC guard. Accept only its own top-level renderer. */
export function observeStandaloneUserFiles(app: App, editorUrl: () => string): void {
  app.on('web-contents-created', (_event, view) => {
    view.ipc.on(USER_FILE_PATHS_SEEN_CHANNEL, (event, raw: unknown) => {
      if (!event.senderFrame || event.senderFrame !== view.mainFrame) return
      const actual = new URL(event.senderFrame.url)
      const expected = new URL(editorUrl())
      if (
        actual.protocol === expected.protocol &&
        actual.host === expected.host &&
        actual.pathname === expected.pathname
      )
        rememberUserFiles(view, seenFilePaths(raw))
    })
  })
}
