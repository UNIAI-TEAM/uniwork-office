import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { buildRelease } from './release-manifest.mjs'

const cli = fileURLToPath(new URL('./release-manifest.mjs', import.meta.url))
const version = '0.11.0-dev.2'
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'office-catalog-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
function run(dir, command, previous) {
  const args = [cli, command, '--channel', 'dev', '--previous', previous]
  if (command === 'update')
    args.push(
      '--dir',
      dir,
      '--version',
      version,
      '--tag',
      'v' + version,
      '--git-sha',
      'a'.repeat(40),
      '--keep-versions',
      version,
    )
  return spawnSync(process.execPath, args, { encoding: 'utf8' })
}

test('an unreadable or incompatible catalog cannot become a successful empty history', (t) => {
  const dir = fixture(t)
  const prev = join(dir, 'previous.json')
  for (const content of [
    null,
    '',
    'null',
    '{"schema":2,"channels":{"stable":{"releases":[]}}}',
    '{"schema":1,"channels":[]}',
    '{"schema":1,"channels":{"dev":{"latest":"old"}}}',
  ]) {
    if (content !== null) writeFileSync(prev, content)
    for (const cmd of ['versions', 'update']) {
      const result = run(dir, cmd, prev)
      assert.notEqual(result.status, 0, cmd + ' accepted ' + content)
      assert.equal(result.stdout, '')
    }
  }
  assert.equal(run(dir, 'versions', '').status, 0)
  assert.equal(JSON.parse(run(dir, 'update', '').stdout).channels.dev.latest, version)
})

test('current rerun retains its timestamp and other channels; size and SHA cover all bytes', (t) => {
  const dir = fixture(t),
    prev = join(dir, 'previous.json')
  const bytes = Buffer.alloc(2 * 1024 * 1024 + 17, 0x56),
    file = 'UniWork-Office_' + version + '_unsigned_win32_x64-setup.exe'
  bytes[bytes.length - 1] = 0x37
  writeFileSync(join(dir, file), bytes)
  const before = {
    schema: 1,
    channels: {
      stable: { latest: '0.10.0', releases: [{ version: '0.10.0' }] },
      dev: { latest: version, releases: [{ version, published_at: '2026-01-02T00:00:00Z' }] },
    },
  }
  writeFileSync(prev, JSON.stringify(before))
  const result = run(dir, 'update', prev)
  assert.equal(result.status, 0, result.stderr)
  const m = JSON.parse(result.stdout),
    entry = m.channels.dev.releases[0]
  assert.equal(entry.published_at, before.channels.dev.releases[0].published_at)
  assert.deepEqual(m.channels.stable, before.channels.stable)
  assert.equal(entry.assets[0].size, bytes.length)
  assert.equal(entry.assets[0].sha256, createHash('sha256').update(bytes).digest('hex'))
  assert.equal(entry.assets[0].signed, false)
  assert.deepEqual(
    buildRelease({ dir, channel: 'dev', version, baseUrl: m.base_url }).assets,
    entry.assets,
  )
})
