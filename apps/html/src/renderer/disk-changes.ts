import type { SaveMode } from '../shared/ipc'

export type DiskNotice = 'changed' | 'conflict' | null

/** The local-file choice outlives a failed/cancelled save, but not a newer disk edit. */
export function createHtmlDiskChanges(deps: {
  path(): string | null
  enabled(): boolean
  dirty(): boolean
  saving(): boolean
  revision(): unknown
  read(path: string): Promise<string>
  acknowledge(): void
  reload(raw: string): void
  notice(value: DiskNotice): void
  error(error: unknown): void
}) {
  let diskText: string | null = null
  let notice: DiskNotice = null
  let overwrite = false
  let generation = 0
  const show = (value: DiskNotice) => {
    notice = value
    deps.notice(value)
  }
  const loaded = (raw: string) => {
    generation++
    diskText = raw
    overwrite = false
    show(null)
  }
  const read = async (path: string, explicit: boolean) => {
    if (!deps.enabled() || deps.path() !== path || (explicit && deps.saving())) return
    const token = ++generation
    const revision = deps.revision()
    try {
      const raw = await deps.read(path)
      if (token !== generation || deps.path() !== path || !deps.enabled()) return
      if (!explicit && raw === diskText) {
        if (!notice) deps.acknowledge()
        return
      }
      diskText = raw
      overwrite = false
      if (
        deps.saving() ||
        (!explicit && deps.dirty()) ||
        (explicit && deps.revision() !== revision)
      ) {
        show('changed')
        return
      }
      // The dirty check happens after the read: typing while I/O waits must not be lost.
      deps.reload(raw)
      loaded(raw)
      deps.acknowledge()
    } catch (error) {
      if (token === generation && deps.path() === path) deps.error(error)
    }
  }
  return {
    loaded,
    changed: (path: string) => read(path, false),
    reload: () => {
      const path = deps.path()
      return path ? read(path, true) : Promise.resolve()
    },
    keepMine() {
      if (!deps.enabled() || deps.saving() || !notice) return false
      generation++
      overwrite = true
      show(null)
      deps.acknowledge()
      return true
    },
    canSave(mode: SaveMode) {
      // A separate copy remains possible; cancellation must leave the original conflict pending.
      if (mode === 'saveAs' || !deps.enabled() || !notice || overwrite) return true
      show('conflict')
      return false
    },
    get overwrite() {
      return overwrite
    },
    conflict() {
      overwrite = false
      show('conflict')
    },
    cancelRead() {
      generation++
    },
  }
}
