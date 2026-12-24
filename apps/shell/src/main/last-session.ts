import { isUnderExcludedFolder } from '@genoffice/electron-utils/excluded-folders'
import { statSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { isDraftPreviewPath } from '@genoffice/electron-utils/draft-preview'
import { describeExtraRoot } from './folder-roots'
import { isInsideRoot } from './folder-tree'

/**
 * Reopen the documents of the previous session at launch.
 * Off by default; when on, the shell window's file tabs and detached editor
 * windows are stored in app-settings.json as it closes and reopened at the
 * next launch.
 */
export const RESTORE_LAST_SESSION_KEY = 'restoreLastSession'
export const LAST_SESSION_DOCUMENTS_KEY = 'lastSessionDocuments'
export const LAST_SESSION_ATTEMPTS_KEY = 'lastSessionRestoreAttempts'

/** a hand-edited settings file must not open hundreds of tabs at launch */
const MAX_RESTORED_DOCUMENTS = 50

export interface LastSessionFilterDeps {
  excludedFolders?: readonly string[]
  /** path lies inside the UniWork working-copy store (reopening as a plain file would bypass the bound open flow and edit lock) */
  inUniworkStore?: (path: string) => boolean
  /** path lies under a revoked or unreachable folder root */
  inUnreachableRoot?: (path: string) => boolean
}

export interface LastSessionFilterEnv {
  excludedFolders?: readonly string[]
  userDataDir: string
  extraRoots: readonly string[]
  inStore: (path: string) => boolean
  inSourceViews: (path: string) => boolean
}

export function createLastSessionFilterDeps(env: LastSessionFilterEnv): LastSessionFilterDeps {
  const unreachableRoots = env.extraRoots.filter((root) => !describeExtraRoot(root).readable)
  return {
    excludedFolders: env.excludedFolders ?? [],
    inUniworkStore: (path) =>
      env.inStore(path) || env.inSourceViews(path) || isDraftPreviewPath(env.userDataDir, path),
    inUnreachableRoot: (path) => unreachableRoots.some((root) => isInsideRoot(root, path)),
  }
}

export function restoreLastSessionEnabled(settings: Record<string, unknown>): boolean {
  return settings[RESTORE_LAST_SESSION_KEY] === true
}

/**
 * Filter paths eligible for session persistence and restoration:
 * - absolute string paths only, deduplicated in order, capped at 50
 * - excludes paths inside the UniWork store
 * - excludes paths under revoked or unreachable folder roots
 */
export function filterLastSessionDocuments(
  raw: unknown,
  deps: LastSessionFilterDeps = {},
): string[] {
  if (!Array.isArray(raw)) return []
  const { inUniworkStore, inUnreachableRoot } = deps
  const paths = new Set<string>()
  for (const p of raw) {
    if (typeof p !== 'string' || paths.has(p) || !isAbsolute(p)) continue
    if (
      inUniworkStore?.(p) ||
      inUnreachableRoot?.(p) ||
      isUnderExcludedFolder(p, deps.excludedFolders ?? [])
    )
      continue
    paths.add(p)
    if (paths.size === MAX_RESTORED_DOCUMENTS) break
  }
  return [...paths]
}

/** the saved tab paths, once each, absolute only, in tab order */
export function readLastSessionDocuments(
  settings: Record<string, unknown>,
  deps: LastSessionFilterDeps = {},
): string[] {
  return filterLastSessionDocuments(settings[LAST_SESSION_DOCUMENTS_KEY], deps)
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

/**
 * What to open at launch: the previous session's documents that still exist,
 * then the files the launch itself names, so a double-clicked file ends up the
 * active tab. A file already restored is not opened twice.
 */
export function launchPathsWithLastSession(
  settings: Record<string, unknown>,
  launchPaths: readonly string[],
  exists: (path: string) => boolean = isFile,
  deps: LastSessionFilterDeps = {},
): string[] {
  if (!restoreLastSessionEnabled(settings)) return [...launchPaths]
  const restored = readLastSessionDocuments(settings, deps).filter(
    (p) => !launchPaths.includes(p) && exists(p),
  )
  return [...restored, ...launchPaths]
}

/**
 * Record an attempt before opening any saved tabs. A successful launch clears the counter,
 * so a single crash can retry the same list; two interrupted restores discard that list only.
 */
export function beginLastSessionRestore(
  settings: Record<string, unknown>,
  launch: readonly string[],
  filters: LastSessionFilterDeps | (() => LastSessionFilterDeps),
  write: (update: Record<string, unknown>) => boolean,
  exists: (path: string) => boolean = isFile,
): { targets: string[]; restored: string[] } {
  const explicit = { targets: [...launch], restored: [] }
  if (!restoreLastSessionEnabled(settings)) return explicit
  const raw = settings[LAST_SESSION_ATTEMPTS_KEY]
  const attempts = typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0 ? raw : 0
  if (attempts >= 2) {
    write({ [LAST_SESSION_DOCUMENTS_KEY]: undefined, [LAST_SESSION_ATTEMPTS_KEY]: undefined })
    return explicit
  }
  const stored = settings[LAST_SESSION_DOCUMENTS_KEY]
  const targets =
    Array.isArray(stored) && stored.length
      ? launchPathsWithLastSession(
          settings,
          launch,
          exists,
          typeof filters === 'function' ? filters() : filters,
        )
      : explicit.targets
  const restored = targets.slice(0, targets.length - launch.length)
  if (!restored.length) {
    if (attempts) write({ [LAST_SESSION_ATTEMPTS_KEY]: undefined })
    return explicit
  }
  return write({ [LAST_SESSION_ATTEMPTS_KEY]: attempts + 1 }) ? { targets, restored } : explicit
}

interface RestoreView {
  once(event: string, listener: () => void): unknown
  removeListener(event: string, listener: () => void): unknown
}

/** Electron loads the page before its editor parses the file. Allow five seconds after the
 * last load, or ten seconds from opening for views which never report a page load. */
export function releaseLastSessionAfterLoad(
  views: readonly (RestoreView | undefined)[],
  clear: () => void,
): () => void {
  const detach: Array<() => void> = []
  let remaining = views.length
  let done = false
  const finish = () => {
    if (done) return
    done = true
    clearTimeout(timer)
    for (const off of detach) off()
    clear()
  }
  let timer = setTimeout(finish, 10_000)
  const events = ['did-finish-load', 'did-fail-load', 'render-process-gone']
  for (const view of views) {
    if (!view) continue // a deferred/converted tab has no view yet; the grace timer covers it
    const off = () => {
      for (const event of events) view.removeListener(event, loaded)
    }
    const loaded = () => {
      off()
      if (--remaining === 0 && !done) {
        clearTimeout(timer)
        timer = setTimeout(finish, 5_000)
      }
    }
    for (const event of events) view.once(event, loaded)
    detach.push(off)
  }
  return finish
}

export interface LaunchSequenceDeps {
  targets: readonly string[]
  launchUrl: string | null
  openPath: (path: string) => boolean
  afterOpeningPaths?: () => void
  openUrl: (url: string) => Promise<boolean> | boolean
  openHomeTab: () => void
}

/**
 * Execute the startup open sequence:
 * - Each target in `targets` (restored session documents + launch paths) is opened at most once.
 * - When `launchUrl` is present, it is opened after `targets` so the URL document becomes active.
 * - The Home tab opens only when neither a target nor the launch URL opened a document.
 */
export async function openLaunchSequence(deps: LaunchSequenceDeps): Promise<void> {
  const { targets, launchUrl, openPath, openUrl, openHomeTab } = deps
  let targetOpened = false
  for (const filePath of targets) {
    targetOpened = openPath(filePath) || targetOpened
  }
  deps.afterOpeningPaths?.()
  let urlOpened = false
  if (launchUrl) {
    urlOpened = await openUrl(launchUrl)
  }
  if (!targetOpened && !urlOpened) {
    openHomeTab()
  }
}

export interface SessionSnapshotRecorderDeps {
  enabled: () => boolean
  filterDeps: () => LastSessionFilterDeps
  write: (paths: string[]) => void
}

export interface SessionSnapshotRecorder {
  onBeforeQuit: (
    shellPaths: readonly string[] | null,
    detachedPaths: readonly string[],
    finalDetached?: () => readonly string[],
  ) => void
  onQuitCommitted: () => void
  onShellClosed: (droppedShellPaths: readonly string[], detachedPaths: readonly string[]) => void
  onShellCreated: () => void
  onQuitVetoed: () => void
}

/**
 * Process-wide session snapshot state:
 * - `onBeforeQuit` writes `[...shellPaths (or paths captured when the shell closed earlier), ...detachedPaths]`
 *   and marks quit in progress so the shell `closed` listener does not overwrite it with a smaller list.
 * - `onShellClosed` captures the final shell paths, but never drops a detached window already closed.
 * - `onQuitCommitted` corrects the fallback if any close prompt actually saved to another path.
 */
export function createSessionSnapshotRecorder(
  deps: SessionSnapshotRecorderDeps,
): SessionSnapshotRecorder {
  let quit: { first: string[]; detached: () => readonly string[] } | null = null
  let closedShellPaths: string[] = []

  const persist = (raw: readonly string[], previous?: readonly string[]): string[] => {
    if (!deps.enabled()) return []
    const paths = raw.length ? filterLastSessionDocuments(raw, deps.filterDeps()) : []
    if (!previous || paths.length !== previous.length || paths.some((p, i) => p !== previous[i]))
      deps.write(paths)
    return paths
  }

  return {
    onBeforeQuit(shellPaths, detachedPaths, finalDetached = () => detachedPaths) {
      if (quit) return
      if (shellPaths) closedShellPaths = [...shellPaths]
      quit = { first: persist([...closedShellPaths, ...detachedPaths]), detached: finalDetached }
    },
    onQuitCommitted() {
      // A close prompt may have saved an untitled document or chosen another path.
      if (quit) persist([...closedShellPaths, ...quit.detached()], quit.first)
      quit = null
    },
    onShellClosed(droppedShellPaths, detachedPaths) {
      closedShellPaths = [...droppedShellPaths]
      if (quit) return
      persist([...droppedShellPaths, ...detachedPaths])
    },
    onShellCreated() {
      closedShellPaths = []
      quit = null
    },
    onQuitVetoed() {
      quit = null
    },
  }
}
