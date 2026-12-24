/**
 * Local Workbench backup: ZIP containing SQLite DB (+ optional IndexedDB media).
 * Both directions work on the signed-in account's database only: `resolveDb`
 * returns null once the account changed (see workbench-accounts.ts), and it
 * is asked again after the file dialog, so a backup never crosses accounts.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BrowserWindow, dialog } from 'electron'
import JSZip from 'jszip'
import type { WorkbenchIdbMediaDump } from '../shared/home-api'
import { isAllowedWbKey, type WbKvMap, type WorkbenchDb } from './workbench-db'

export interface WorkbenchBackupManifest {
  version: 1
  kind: 'uniwork-workbench-backup'
  createdAt: string
  app: 'shell'
  keyCount: number
  /** Present when ZIP includes idb_media.json */
  hasIdbMedia?: boolean
}

function isMediaDump(value: unknown): value is WorkbenchIdbMediaDump {
  if (!value || typeof value !== 'object') return false
  const v = value as WorkbenchIdbMediaDump
  return v.version === 1 && typeof v.tasks === 'object' && v.tasks != null
}

function isKeyTable(value: unknown): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.entries(value).every(([k, v]) => !isAllowedWbKey(k) || typeof v === 'string')
  )
}

export async function exportWorkbenchBackup(
  parent: BrowserWindow | null,
  resolveDb: () => WorkbenchDb | null,
  media?: WorkbenchIdbMediaDump | null,
): Promise<{ ok: true; path: string } | { ok: false; error: string; canceled?: boolean }> {
  try {
    const db = resolveDb()
    if (!db) return { ok: false, error: 'account-changed' }
    const keys = db.loadAll()
    const hasMedia = isMediaDump(media)
    const zip = new JSZip()
    const manifest: WorkbenchBackupManifest = {
      version: 1,
      kind: 'uniwork-workbench-backup',
      createdAt: new Date().toISOString(),
      app: 'shell',
      keyCount: Object.keys(keys).length,
      ...(hasMedia ? { hasIdbMedia: true } : {}),
    }
    zip.file('manifest.json', JSON.stringify(manifest, null, 2))
    zip.file('wb_kv.json', JSON.stringify(keys))
    if (hasMedia) {
      zip.file('idb_media.json', JSON.stringify(media))
    }
    // The raw fallback must contain the same committed rows as the JSON table.
    zip.file('workbench.sqlite', db.snapshotBytes())

    const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
    const opts = {
      title: 'Export Workbench backup',
      defaultPath: `uniwork-workbench-${manifest.createdAt.slice(0, 10)}.zip`,
      filters: [{ name: 'UniWork backup', extensions: ['zip'] }],
    }
    const result =
      parent && !parent.isDestroyed()
        ? await dialog.showSaveDialog(parent, opts)
        : await dialog.showSaveDialog(opts)
    if (result.canceled || !result.filePath) {
      return { ok: false, error: 'canceled', canceled: true }
    }
    // signed out or switched while the dialog was open: nothing is written
    if (resolveDb() !== db) return { ok: false, error: 'account-changed' }
    writeFileSync(result.filePath, buffer)
    return { ok: true, path: result.filePath }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export async function importWorkbenchBackup(
  parent: BrowserWindow | null,
  resolveDb: () => WorkbenchDb | null,
): Promise<
  | { ok: true; keyCount: number; keys: WbKvMap; media?: WorkbenchIdbMediaDump }
  | { ok: false; error: string; canceled?: boolean }
> {
  try {
    const openOpts = {
      title: 'Import Workbench backup',
      properties: ['openFile' as const],
      filters: [{ name: 'UniWork backup', extensions: ['zip', 'json'] }],
    }
    const picked =
      parent && !parent.isDestroyed()
        ? await dialog.showOpenDialog(parent, openOpts)
        : await dialog.showOpenDialog(openOpts)
    if (picked.canceled || !picked.filePaths[0]) {
      return { ok: false, error: 'canceled', canceled: true }
    }
    const filePath = picked.filePaths[0]
    // the account may have changed while the dialog was open
    const db = resolveDb()
    if (!db) return { ok: false, error: 'account-changed' }

    if (filePath.endsWith('.json')) {
      // Legacy localStorage snapshot from backup-addons.ts
      const raw = JSON.parse(readFileSync(filePath, 'utf8')) as {
        kind?: string
        version?: number
        keys?: unknown
      }
      if (raw?.kind !== 'uniwork-local-backup' || raw.version !== 1 || !isKeyTable(raw.keys)) {
        return { ok: false, error: 'invalid-legacy-format' }
      }
      const n = db.replaceAll(raw.keys)
      db.setMeta('migrated_from_localstorage', '1')
      return { ok: true, keyCount: n, keys: db.loadAll() }
    }

    const zip = await JSZip.loadAsync(readFileSync(filePath))
    const manifestEntry = zip.file('manifest.json')
    const kvEntry = zip.file('wb_kv.json')
    const sqliteEntry = zip.file('workbench.sqlite')
    const mediaEntry = zip.file('idb_media.json')
    let media: WorkbenchIdbMediaDump | undefined
    if (mediaEntry) {
      try {
        const parsed: unknown = JSON.parse(await mediaEntry.async('string'))
        if (isMediaDump(parsed)) media = parsed
      } catch {
        /* optional */
      }
    }

    if (manifestEntry) {
      const manifest = JSON.parse(await manifestEntry.async('string')) as WorkbenchBackupManifest
      if (manifest.kind !== 'uniwork-workbench-backup' || manifest.version !== 1) {
        return { ok: false, error: 'invalid-manifest' }
      }
    }

    if (kvEntry) {
      const keys: unknown = JSON.parse(await kvEntry.async('string'))
      if (!isKeyTable(keys)) return { ok: false, error: 'invalid-key-table' }
      if (resolveDb() !== db) return { ok: false, error: 'account-changed' }
      const n = db.replaceAll(keys)
      db.setMeta('migrated_from_localstorage', '1')
      return { ok: true, keyCount: n, keys: db.loadAll(), ...(media ? { media } : {}) }
    }

    if (sqliteEntry) {
      const dir = mkdtempSync(join(tmpdir(), 'uw-wb-import-'))
      try {
        const incoming = join(dir, 'workbench.sqlite')
        writeFileSync(incoming, await sqliteEntry.async('nodebuffer'))
        if (resolveDb() !== db) return { ok: false, error: 'account-changed' }
        db.replaceDatabaseFile(incoming)
        return {
          ok: true,
          keyCount: db.keyCount(),
          keys: db.loadAll(),
          ...(media ? { media } : {}),
        }
      } finally {
        try {
          rmSync(dir, { recursive: true, force: true })
        } catch {
          /* ignore */
        }
      }
    }

    return { ok: false, error: 'backup-empty' }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}
