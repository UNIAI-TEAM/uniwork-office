import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

const SCRIPT = fileURLToPath(new URL('./web-package.sh', import.meta.url)).replaceAll('\\', '/')
const VERSION = '0.1.0-42a5254'
const FILE = `dist-web-${VERSION}.tar.gz`
const root = mkdtempSync(join(tmpdir(), 'web-package-test-'))
after(() => rmSync(root, { recursive: true, force: true }))

const skip =
  spawnSync('bash', ['-c', 'command -v sha256sum gzip mktemp']).status === 0
    ? false
    : 'needs bash with sha256sum and gzip'

let count = 0
function source(content, { hash, name = FILE } = {}) {
  const dir = join(root, `source-${++count}`)
  mkdirSync(dir)
  const bytes = gzipSync(content)
  writeFileSync(join(dir, FILE), bytes)
  const sum = hash ?? createHash('sha256').update(bytes).digest('hex')
  writeFileSync(join(dir, `${FILE}.sha256`), `${sum}  ${name}\n`)
  return dir
}

function run(dir, target, extra = [], version = VERSION) {
  const env = { ...process.env, WEB_PACKAGE_TARGET_DIR: target }
  for (const name of Object.keys(env)) if (name.startsWith('OFFICE_S3_')) delete env[name]
  return spawnSync('bash', [SCRIPT, '--dir', dir, '--version', version, ...extra], {
    env,
    encoding: 'utf8',
  })
}

describe('web-package.sh', { skip }, () => {
  it('writes the package and its hash below web/<version>/ and prints the address', () => {
    const target = join(root, 'first')
    const dir = source('one')
    const result = run(dir, target)
    assert.equal(result.status, 0, result.stderr)
    for (const name of [FILE, `${FILE}.sha256`]) {
      assert.deepEqual(
        readFileSync(join(target, 'web', VERSION, name)),
        readFileSync(join(dir, name)),
      )
    }
    assert.match(
      result.stdout,
      /url https:\/\/uniworkos\.com\/downloads\/office\/web\/0\.1\.0-42a5254\/dist-web-0\.1\.0-42a5254\.tar\.gz/,
    )
  })

  it('takes the same bytes again and refuses other bytes for a published version', () => {
    const target = join(root, 'again')
    const dir = source('one')
    assert.equal(run(dir, target).status, 0)
    const same = run(dir, target)
    assert.equal(same.status, 0, same.stderr)
    assert.match(same.stdout, /already published with the same bytes/)

    // the hash file is published once too, also when the new one is only written differently
    const published = readFileSync(join(target, 'web', VERSION, `${FILE}.sha256`), 'utf8')
    writeFileSync(join(dir, `${FILE}.sha256`), published.replace('  ', ' *'))
    assert.equal(run(dir, target).status, 0)
    assert.equal(readFileSync(join(target, 'web', VERSION, `${FILE}.sha256`), 'utf8'), published)

    const other = run(source('two'), target)
    assert.equal(other.status, 1)
    assert.match(other.stderr, /already published with other bytes/)
    assert.deepEqual(
      readFileSync(join(target, 'web', VERSION, FILE)),
      readFileSync(join(dir, FILE)),
    )
  })

  it('refuses a wrong hash, a hash of another file and a version that is not one', () => {
    const target = join(root, 'refused')
    assert.match(run(source('x', { hash: '0'.repeat(64) }), target).stderr, /does not name this/)
    assert.match(run(source('x', { name: 'other.tar.gz' }), target).stderr, /does not name this/)
    for (const version of ['latest', '../dev', '0.1.0', '0.1.0-42a5254/..']) {
      assert.match(run(source('x'), target, [], version).stderr, /--version must look like/)
    }
    assert.ok(!existsSync(join(target, 'web')))
  })

  it('a dry run writes nothing', () => {
    const target = join(root, 'dry')
    const result = run(source('one'), target, ['--dry-run'])
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /PUT web\/0\.1\.0-42a5254\/dist-web-0\.1\.0-42a5254\.tar\.gz/)
    assert.ok(!existsSync(join(target, 'web')))
  })
})
