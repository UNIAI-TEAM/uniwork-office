import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { readAppSettings, writeAppSettingThen } from '../src/main/app-settings'

const faults = vi.hoisted(() => ({ read: '' }))
vi.mock('node:fs', async (load) => {
  const fs = await load<typeof import('node:fs')>()
  return {
    ...fs,
    readFileSync: (...args: Parameters<typeof fs.readFileSync>) => {
      if (args[0] === faults.read)
        throw Object.assign(new Error('temporary disk read failure'), { code: 'EIO' })
      return fs.readFileSync(...args)
    },
  }
})
afterEach(() => {
  faults.read = ''
})

it('retains the on-disk preferences and live value when the merge cannot read its preimage', () => {
  const dir = mkdtempSync(join(tmpdir(), 'settings-merge-'))
  const file = join(dir, 'app-settings.json')
  try {
    const before = JSON.stringify({ language: 'vi', favorites: ['Quarterly report'] })
    writeFileSync(file, before)
    let live = 'vi'
    faults.read = file
    expect(readAppSettings(file)).toEqual({})
    expect(() =>
      writeAppSettingThen(file, 'language', 'ja', (v) => {
        live = v
      }),
    ).toThrow('temporary disk read failure')
    faults.read = ''
    expect(live).toBe('vi')
    expect(readFileSync(file, 'utf8')).toBe(before)
    writeAppSettingThen(file, 'language', 'ja', (v) => {
      live = v
    })
    expect(live).toBe('ja')
    expect(readAppSettings(file)).toEqual({ language: 'ja', favorites: ['Quarterly report'] })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
