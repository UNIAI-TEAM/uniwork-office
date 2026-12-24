import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { answer, offeredVersion } from './windows-update-check.mjs'

const EXE = 'UniWork-Office_1.0.0-beta.15_unsigned_win32_x64-setup.exe'
const offer = { channel: 'beta', version: '1.0.0-beta.15', files: [EXE, 'beta.yml'] }

describe('windows-update-check.mjs', () => {
  it('answers like the download server, for the channel of the build only', () => {
    const base = '/downloads/office/update/'
    assert.deepEqual(answer('uniworkos.com', `${base}beta/beta.yml`, offer), { file: 'beta.yml' })
    assert.deepEqual(answer('uniworkos.com', `${base}beta/${EXE}`, offer), { file: EXE })
    for (const path of [`${base}beta.yml`, `${base}dev/dev.yml`, `${base}beta/latest.yml`, '/']) {
      assert.equal(answer('uniworkos.com', path, offer), null, path)
    }
  })

  it('answers like the GitHub releases the older apps read', () => {
    const base = '/UNIAI-TEAM/uniwork-office/releases'
    assert.match(
      answer('github.com', `${base}.atom`, offer).body,
      /href="https:\/\/github\.com\/UNIAI-TEAM\/uniwork-office\/releases\/tag\/v1\.0\.0-beta\.15"/,
    )
    assert.deepEqual(answer('github.com', `${base}/download/v1.0.0-beta.15/${EXE}`, offer), {
      file: EXE,
    })
    assert.equal(answer('github.com', `${base}/download/v1.0.0-beta.14/beta.yml`, offer), null)
    assert.equal(answer('example.com', `${base}.atom`, offer), null)
  })

  it('reads the version a feed file offers', () => {
    assert.equal(offeredVersion('version: 1.0.0-beta.15\npath: x\n'), '1.0.0-beta.15')
    assert.throws(() => offeredVersion('path: x\n'), /names no version/)
  })

  it('refuses to run on a machine that is not a runner', () => {
    const env = { ...process.env, GITHUB_ACTIONS: '' }
    const script = fileURLToPath(new URL('./windows-update-check.mjs', import.meta.url))
    const result = spawnSync(process.execPath, [script, '--channel', 'beta'], {
      env,
      encoding: 'utf8',
    })
    assert.equal(result.status, 1)
    assert.match(result.stdout, /GitHub Actions Windows runner only/)
  })
})
