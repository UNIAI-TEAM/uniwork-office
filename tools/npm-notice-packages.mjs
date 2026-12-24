import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'

// Resolve the installed manifest, not a public entry point: some packages have no
// main or do not export package.json. Do not pick an unrelated owner's nested copy.
export function installedPackageClosure(root, seeds) {
  const cache = new Map()
  function find(from, name) {
    const key = join(from, 'node_modules', name)
    if (cache.has(key)) return cache.get(key)
    let found
    if (basename(from) !== 'node_modules' && existsSync(join(key, 'package.json'))) found = key
    else if (from !== root && dirname(from) !== from) found = find(dirname(from), name)
    cache.set(key, found)
    return found
  }

  const packages = new Map()
  const visited = new Set()
  const missing = new Set()
  const queue = [...seeds]
  for (let i = 0; i < queue.length; i++) {
    const seed = queue[i]
    let dir = seed.dir ?? find(seed.from, seed.name)
    if (visited.has(dir)) continue
    if (!dir || (seed.dir && !existsSync(join(dir, 'package.json')))) {
      if (!seed.optional) missing.add(seed.name ?? relative(root, seed.dir))
      continue
    }
    visited.add(dir)
    // Node normally follows workspace links. For an external dependency mirror
    // retain its logical position so resolution is bounded by this install.
    const real = realpathSync(dir)
    const rel = relative(root, real)
    if (rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)) dir = real
    if (packages.has(dir)) continue
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    packages.set(dir, { dir, pkg })
    const optional = pkg.optionalDependencies ?? {}
    for (const name of Object.keys({ ...pkg.dependencies, ...optional })) {
      queue.push({ from: dir, name, optional: Object.hasOwn(optional, name) })
    }
  }
  return { packages: [...packages.values()], missing: [...missing].sort() }
}
