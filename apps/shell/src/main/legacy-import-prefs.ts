import type { IpcMain, MessageBoxOptions, MessageBoxReturnValue } from 'electron'
import { extname } from 'node:path'
import { HOME_CHANNELS } from '../shared/home-api'
import { readAppSettings, writeAppSettings } from './app-settings'
import type { LocalImportFormat } from './legacy-converter'

const PROMPT_KEY = 'legacyImportPrompt'
const SKIP_KEY = 'legacyImportSkipConfirm'
type LegacyImportKind = LocalImportFormat | 'dot'
const FORMATS = [
  'doc',
  'dot',
  'xls',
  'ppt',
  'odt',
  'ott',
  'ods',
  'ots',
  'odp',
  'otp',
  'hwp',
  'hwpx',
] as const satisfies readonly LegacyImportKind[]

function skippedFormats(
  settings: Record<string, unknown>,
): Partial<Record<LegacyImportKind, true>> {
  const raw = settings[SKIP_KEY]
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  return Object.fromEntries(
    FORMATS.filter((kind) => (raw as Record<string, unknown>)[kind] === true).map((kind) => [
      kind,
      true,
    ]),
  )
}

interface LegacyImportPrefsDeps {
  settingsPath(): string
  showMessageBox(options: MessageBoxOptions): Promise<MessageBoxReturnValue>
  labels(path: string): {
    message: string
    detail: string
    convert: string
    cancel: string
    skip: string
  }
}

/** Opt-in confirmation for the central LOCAL opener, never the cloud conversion path. */
export function createLegacyImportPrefs(deps: LegacyImportPrefsDeps) {
  // A dialog from before a Settings reset must not restore a skip after that reset.
  let generation = 0
  let pending: Promise<unknown> = Promise.resolve()
  const getPrompt = () => readAppSettings(deps.settingsPath())[PROMPT_KEY] === true
  const setPrompt = (on: boolean): boolean => {
    if (typeof on !== 'boolean') throw new Error('Invalid legacy import preference.')
    writeAppSettings(deps.settingsPath(), { [PROMPT_KEY]: on, [SKIP_KEY]: {} })
    generation++
    return on
  }
  const confirm = (
    path: string,
    format: LocalImportFormat,
    signal: AbortSignal,
  ): Promise<boolean> => {
    // DOT shares the DOC converter, but the checkbox names the file's format.
    const kind = format === 'doc' && extname(path).toLowerCase() === '.dot' ? 'dot' : format
    const run = async () => {
      if (signal.aborted) return false
      const settings = readAppSettings(deps.settingsPath())
      if (settings[PROMPT_KEY] !== true || skippedFormats(settings)[kind]) return true
      const mine = generation
      const labels = deps.labels(path)
      const result = await deps.showMessageBox({
        type: 'question',
        message: labels.message,
        detail: labels.detail,
        buttons: [labels.convert, labels.cancel],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
        checkboxLabel: labels.skip,
        checkboxChecked: false,
        signal,
      })
      if (signal.aborted || result.response !== 0) return false
      if (result.checkboxChecked && mine === generation && getPrompt()) {
        try {
          writeAppSettings(deps.settingsPath(), {
            [SKIP_KEY]: { ...skippedFormats(readAppSettings(deps.settingsPath())), [kind]: true },
          })
        } catch {
          // Approval still holds; an unwritable preference means the next import asks again.
        }
      }
      return true
    }
    // File-open batches share one modal at a time and re-read skips after each answer.
    const next = pending.catch(() => undefined).then(run)
    pending = next
    return next
  }
  return { getPrompt, setPrompt, confirm }
}

/** Registered only with the shell's guarded IPC facade. */
export function registerLegacyImportSettings(
  ipc: IpcMain,
  prefs: Pick<ReturnType<typeof createLegacyImportPrefs>, 'getPrompt' | 'setPrompt'>,
): void {
  ipc.handle(HOME_CHANNELS.getLegacyImportPrompt, () => prefs.getPrompt())
  ipc.handle(HOME_CHANNELS.setLegacyImportPrompt, (_event, on: unknown) => {
    if (typeof on !== 'boolean') throw new Error('Invalid legacy import preference.')
    return prefs.setPrompt(on)
  })
}
