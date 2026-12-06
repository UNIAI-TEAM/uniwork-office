import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { test } from 'node:test'
import { licenseText } from '../tools/license-text.mjs'
import { installedPackageClosure } from '../tools/npm-notice-packages.mjs'

test('notices follow each installed owner, including transitives of equal versions', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'npm-notice-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  function install(parent, name, version, fields = {}) {
    const dir = join(parent, 'node_modules', name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version, ...fields }))
    return dir
  }
  const app = join(root, 'apps/editor')
  const rootLib = install(root, 'lib', '5.0.0')
  const first = install(app, '@fixture/first', '1.0.0', {
    dependencies: { lib: '^11', cycle: '*' },
  })
  const second = install(root, 'second', '1.0.0', { dependencies: { lib: '^11' } })
  const a = install(first, 'lib', '11.0.0', { exports: {}, dependencies: { leaf: '*' } })
  const b = install(second, 'lib', '11.0.0', { exports: {}, dependencies: { leaf: '*' } })
  const la = install(a, 'leaf', '1.0.0')
  const lb = install(b, 'leaf', '2.0.0')
  const cycle = install(first, 'cycle', '1.0.0', { dependencies: { '@fixture/first': '*' } })
  const decoy = install(root, 'unrelated', '1.0.0')
  install(decoy, 'lib', '99.0.0')
  const seeds = [
    { from: app, name: '@fixture/first' },
    { from: root, name: 'lib' },
    { dir: second },
  ]
  const expected = [rootLib, first, second, a, b, la, lb, cycle].sort()
  for (const order of [seeds, seeds.toReversed()]) {
    const { packages, missing } = installedPackageClosure(root, order)
    assert.deepEqual(packages.map(({ dir }) => dir).sort(), expected)
    assert.deepEqual(missing, [])
  }
})

test('missing optional packages do not hide required misses or select unrelated copies', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'npm-notice-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  function put(path, pkg) {
    mkdirSync(path, { recursive: true })
    writeFileSync(join(path, 'package.json'), JSON.stringify({ version: '1', ...pkg }))
    return path
  }
  const a = put(join(root, 'node_modules/a'), {
    name: 'a',
    optionalDependencies: { absent: '*', maybe: '*' },
  })
  const b = put(join(root, 'node_modules/b'), { name: 'b', dependencies: { absent: '*' } })
  put(join(a, 'node_modules/maybe'), { name: 'maybe' })
  put(join(root, 'node_modules/unrelated/node_modules/absent'), { name: 'absent' })
  for (const dirs of [
    [a, b],
    [b, a],
  ]) {
    const { packages, missing } = installedPackageClosure(
      root,
      dirs.map((dir) => ({ dir })),
    )
    assert.deepEqual(missing, ['absent'])
    assert.deepEqual(packages.map(({ dir }) => relative(root, dir).split(sep).join('/')).sort(), [
      'node_modules/a',
      'node_modules/a/node_modules/maybe',
      'node_modules/b',
    ])
  }
})

test('reads the supplied license documents of this instance, including component attributions', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'npm-notice-text-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  // Plain markers make it possible to check inclusion without inventing licensing terms.
  writeFileSync(join(dir, 'LICENSE-MIT.txt'), 'Fixture root document')
  mkdirSync(join(dir, 'lib/web/fetch'), { recursive: true })
  writeFileSync(join(dir, 'lib/web/fetch/LICENSE'), 'Fixture component document')
  assert.equal(licenseText('undici', dir), 'Fixture root document\n\nFixture component document')
  writeFileSync(join(dir, 'lib/web/fetch/LICENSE'), 'Fixture root document')
  assert.equal(licenseText('undici', dir), 'Fixture root document')
})
