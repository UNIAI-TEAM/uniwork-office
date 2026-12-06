// Copies the runtime dependencies the bundle leaves external (jsdom and its
// tree) into dist/node_modules, mirroring their layout under the checkout's
// node_modules so nested versions keep resolving. The packaged app ships the
// result beside genoffice.cjs (Resources/cli/node_modules); src/dom.ts resolves
// jsdom from there.
import { build } from 'esbuild'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const rootModules = resolve(here, '../../node_modules')
const out = join(here, 'dist', 'node_modules')
const EXTERNALS = ['jsdom', '@rhwp/core']

function resolvePkg(name, from) {
  let dir = from
  for (;;) {
    const candidate = join(dir, 'node_modules', name)
    if (existsSync(join(candidate, 'package.json'))) return candidate
    const parent = dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

const seen = new Set()
function walk(name, from) {
  const dir = resolvePkg(name, from)
  if (!dir) throw new Error(`genoffice deps: cannot resolve ${name} from ${from}`)
  if (seen.has(dir)) return
  seen.add(dir)
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  for (const dep of Object.keys(pkg.dependencies ?? {})) walk(dep, dir)
  for (const dep of Object.keys(pkg.optionalDependencies ?? {})) {
    if (resolvePkg(dep, dir)) walk(dep, dir)
  }
}
for (const name of EXTERNALS) walk(name, resolve(here, '..', '..'))

rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
for (const dir of seen) {
  const rel = relative(rootModules, dir)
  if (rel.startsWith('..'))
    throw new Error(`genoffice deps: ${dir} is outside the root node_modules`)
  cpSync(dir, join(out, rel), {
    recursive: true,
    dereference: true,
    // nested node_modules are copied by their own closure entries
    filter: (src) => !relative(dir, src).split(sep).includes('node_modules'),
  })
}
// Keep the original package intact: its synchronous XHR worker requires the raw
// public API and matching generated IDL utilities in its own Node realm.
// Keep the CSS implementations in their original CommonJS scope (some CSSOM
// setters depend on it), and use the installed cookie/dispatcher classes and
// optional native canvas. Everything is resolved at build time or locally.
const jsdomDir = join(out, 'jsdom')
const lib = join(jsdomDir, 'lib')
const xhr = join(lib, 'jsdom/living/xhr')
// The bundle belongs beside xhr-sync-worker.js; the stylesheet helper's
// ../../browser/default-stylesheet.css resolves identically from here.
for (const asset of [
  join(xhr, 'xhr-sync-worker.js'),
  resolve(xhr, '../../browser/default-stylesheet.css'),
]) {
  if (!existsSync(asset)) throw new Error(`genoffice deps: jsdom layout changed: ${asset}`)
}
await build({
  // api.js is strict. A plain CJS entry keeps its directive inside its own
  // module wrapper, rather than imposing strict mode on other CJS modules.
  stdin: {
    resolveDir: lib,
    sourcefile: 'genoffice-jsdom-entry.cjs',
    contents: `
      const api = require('./api.js')
      Object.assign(exports, api)
      exports.JSDOM = api.JSDOM
      exports.VirtualConsole = api.VirtualConsole
      exports.CookieJar = api.CookieJar
      exports.requestInterceptor = api.requestInterceptor
      exports.toughCookie = api.toughCookie
    `,
  },
  outfile: join(xhr, 'genoffice-api.cjs'),
  bundle: true,
  external: [
    './xhr-sync-worker.js',
    '@acemir/cssom',
    'cssstyle',
    'tough-cookie',
    'undici',
    'http-proxy-agent',
    'https-proxy-agent',
    'canvas',
  ],
  platform: 'node',
  target: 'node22',
  format: 'cjs',
})
writeFileSync(
  join(jsdomDir, 'genoffice.cjs'),
  "module.exports = require('./lib/jsdom/living/xhr/genoffice-api.cjs')\n",
)

console.log(`genoffice deps: ${seen.size} packages → ${relative(here, out)}`)
