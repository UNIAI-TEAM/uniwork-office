import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import JSZip from 'jszip'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { WorkbenchDb } from '../src/main/workbench-db'
import { exportWorkbenchBackup, importWorkbenchBackup } from '../src/main/workbench-backup'

const picker = vi.hoisted(() => ({ showSaveDialog: vi.fn(), showOpenDialog: vi.fn() }))
vi.mock('electron', () => ({ dialog: picker }))
let dir: string
let db: WorkbenchDb
const key = 'uniwork.wb.calendar.view'
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'workbench-delivery-'))
  db = new WorkbenchDb(dir)
  db.set(key, 'month')
  db.setMeta('last-plan', 'Q4')
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
  vi.clearAllMocks()
})

it('exports a standalone SQLite snapshot including committed WAL rows and metadata', async () => {
  const dest = join(dir, 'profile.zip')
  picker.showSaveDialog.mockResolvedValue({ canceled: false, filePath: dest })
  expect(await exportWorkbenchBackup(null, () => db)).toEqual({ ok: true, path: dest })
  const archive = await JSZip.loadAsync(readFileSync(dest))
  const snap = join(dir, 'snapshot.sqlite')
  writeFileSync(snap, await archive.file('workbench.sqlite')!.async('nodebuffer'))
  const sql = new DatabaseSync(snap, { readOnly: true })
  try {
    expect(sql.prepare('select value from wb_kv where key = ?').get(key)?.value).toBe('month')
    expect(sql.prepare('select value from meta where key = ?').get('last-plan')?.value).toBe('Q4')
  } finally {
    sql.close()
  }
  expect(JSON.parse(await archive.file('wb_kv.json')!.async('string'))).toEqual({ [key]: 'month' })
  // Exercise the raw-only compatibility branch with those exact extracted bytes.
  archive.remove('wb_kv.json')
  writeFileSync(dest, await archive.generateAsync({ type: 'nodebuffer' }))
  db.set(key, 'day')
  picker.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [dest] })
  expect(await importWorkbenchBackup(null, () => db)).toMatchObject({
    ok: true,
    keys: { [key]: 'month' },
  })
  db.close()
  db = new WorkbenchDb(dir)
  expect(db.get(key)).toBe('month')
  expect(db.getMeta('last-plan')).toBe('Q4')
})

it.each(['legacy JSON', 'archive JSON'])(
  'declines a malformed %s key table before clearing live rows',
  async (kind) => {
    const legacy = kind === 'legacy JSON'
    const backup = join(dir, legacy ? 'backup.json' : 'backup.zip')
    if (legacy)
      writeFileSync(backup, JSON.stringify({ kind: 'uniwork-local-backup', version: 1, keys: [] }))
    else
      writeFileSync(
        backup,
        await new JSZip().file('wb_kv.json', '[]').generateAsync({ type: 'nodebuffer' }),
      )
    picker.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [backup] })
    expect(await importWorkbenchBackup(null, () => db)).toMatchObject({ ok: false })
    db.close()
    db = new WorkbenchDb(dir)
    expect(db.get(key)).toBe('month')
  },
)

it('leaves the live database usable after a damaged raw SQLite backup is rejected', async () => {
  const backup = join(dir, 'incomplete.zip')
  writeFileSync(
    backup,
    await new JSZip()
      .file('workbench.sqlite', 'incomplete local backup')
      .generateAsync({ type: 'nodebuffer' }),
  )
  picker.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [backup] })
  expect(await importWorkbenchBackup(null, () => db)).toMatchObject({ ok: false })
  expect(db.get(key)).toBe('month')
  db.set(key, 'week')
  db.close()
  db = new WorkbenchDb(dir)
  expect(db.get(key)).toBe('week')
  expect(db.getMeta('last-plan')).toBe('Q4')
})

it.each(['legacy JSON', 'archive JSON'])(
  'replaces valid %s keys, preserving allowed values across reopen',
  async (kind) => {
    const keys = { [key]: 'week', 'uniwork.wb.note': 'Thursday, 09:00', 'old.untracked': 'ignore' }
    const media = { version: 1, tasks: {} }
    const legacy = kind === 'legacy JSON'
    const backup = join(dir, legacy ? 'valid.json' : 'valid.zip')
    if (legacy) {
      writeFileSync(backup, JSON.stringify({ kind: 'uniwork-local-backup', version: 1, keys }))
    } else {
      const zip = new JSZip().file('wb_kv.json', JSON.stringify(keys))
      zip.file('idb_media.json', JSON.stringify(media))
      writeFileSync(backup, await zip.generateAsync({ type: 'nodebuffer' }))
    }
    picker.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [backup] })
    const expected = { [key]: 'week', 'uniwork.wb.note': 'Thursday, 09:00' }
    expect(await importWorkbenchBackup(null, () => db)).toEqual({
      ok: true,
      keyCount: 2,
      keys: expected,
      ...(legacy ? {} : { media }),
    })
    db.close()
    db = new WorkbenchDb(dir)
    expect(db.loadAll()).toEqual(expected)
    expect(db.getMeta('migrated_from_localstorage')).toBe('1')
  },
)

it('cancels both pickers without changing the current database or the existing backup', async () => {
  const file = join(dir, 'previous.zip')
  writeFileSync(file, 'previous')
  picker.showSaveDialog.mockResolvedValue({ canceled: true, filePath: file })
  picker.showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [file] })
  expect(await exportWorkbenchBackup(null, () => db)).toEqual({
    ok: false,
    error: 'canceled',
    canceled: true,
  })
  expect(await importWorkbenchBackup(null, () => db)).toEqual({
    ok: false,
    error: 'canceled',
    canceled: true,
  })
  expect(readFileSync(file, 'utf8')).toBe('previous')
  db.close()
  db = new WorkbenchDb(dir)
  expect(db.get(key)).toBe('month')
})

it('does not apply an unzipped table after its local database goes away', async () => {
  const backup = join(dir, 'week.zip')
  writeFileSync(
    backup,
    await new JSZip()
      .file('wb_kv.json', JSON.stringify({ [key]: 'week' }))
      .generateAsync({ type: 'nodebuffer' }),
  )
  picker.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [backup] })
  let active: WorkbenchDb | null = db
  const resolve = () => {
    const current = active
    if (current)
      queueMicrotask(() => {
        active = null
      })
    return current
  }
  expect(await importWorkbenchBackup(null, resolve)).toEqual({
    ok: false,
    error: 'account-changed',
  })
  db.close()
  db = new WorkbenchDb(dir)
  expect(db.get(key)).toBe('month')
})
