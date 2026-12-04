/** Excel-style selection statistics for the Sheets footer. */
import { IStatusBarService } from '@univerjs/sheets-ui'

import type { UniverRuntime } from './univer-state'

export const STATUS_BAR_FUNCS = ['AVERAGE', 'COUNTA', 'COUNT', 'MIN', 'MAX', 'SUM'] as const
export type StatusBarFunc = (typeof STATUS_BAR_FUNCS)[number]

/** Excel's out-of-the-box ticks: Average, Count, Sum. */
export const DEFAULT_STATUS_BAR_FUNCS: readonly StatusBarFunc[] = ['AVERAGE', 'COUNTA', 'SUM']

export const STATUS_BAR_STATS_STORAGE_KEY = 'sheets.statusBarStats'

interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export function readStatusBarFuncs(storage: StorageLike | null | undefined): StatusBarFunc[] {
  try {
    const raw = storage?.getItem(STATUS_BAR_STATS_STORAGE_KEY)
    if (raw === null || raw === undefined) return [...DEFAULT_STATUS_BAR_FUNCS]
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return [...DEFAULT_STATUS_BAR_FUNCS]
    return STATUS_BAR_FUNCS.filter((func) => parsed.includes(func))
  } catch {
    return [...DEFAULT_STATUS_BAR_FUNCS]
  }
}

export function writeStatusBarFuncs(
  storage: StorageLike | null | undefined,
  funcs: readonly StatusBarFunc[],
): void {
  try {
    storage?.setItem(STATUS_BAR_STATS_STORAGE_KEY, JSON.stringify(funcs))
  } catch {
    // Storage may be full or disabled; the in-memory choice still applies.
  }
}

export function toggleStatusBarFunc(
  funcs: readonly StatusBarFunc[],
  func: StatusBarFunc,
): StatusBarFunc[] {
  const next = funcs.includes(func) ? funcs.filter((item) => item !== func) : [...funcs, func]
  return STATUS_BAR_FUNCS.filter((item) => next.includes(item))
}

export interface StatusBarStatsFilter {
  /** Re-applies the last upstream state after the preference changes. */
  refresh(): void
  dispose(): void
}

export function installStatusBarStatsFilter(
  runtime: UniverRuntime,
  getEnabled: () => readonly StatusBarFunc[],
): StatusBarStatsFilter {
  const service = runtime.univer.__getInjector().get(IStatusBarService)
  // SUM and AVERAGE need COUNT even when the user hides COUNT in the footer.
  // Compose the preference with Univer's visibility rule so both see the full selection.
  const restoreRules = service.getFunctions().map((entry) => {
    const original = entry.filter
    entry.filter = (state) =>
      getEnabled().some((func) => func === entry.func) && (original?.(state) ?? true)
    return () => {
      if (original) entry.filter = original
      else delete entry.filter
    }
  })
  const setState = service.setState
  let lastState: Parameters<typeof setState>[0] = null
  service.setState = (state) => {
    lastState = state
    setState.call(service, state)
  }
  return {
    refresh() {
      setState.call(service, lastState)
    },
    dispose() {
      service.setState = setState
      for (const restore of restoreRules) restore()
    },
  }
}
