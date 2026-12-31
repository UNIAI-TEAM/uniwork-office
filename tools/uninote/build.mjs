// Build the desktop renderer from the same pinned editor used by UniWork web.
// The source checkout and its pnpm dependencies are read-only; staging stays in the Office checkout.
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  rmdir,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join, resolve, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'
import { nativePageHeaderPlugin } from './page-header-plugin.mjs'

const here = dirname(fileURLToPath(import.meta.url)),
  root = resolve(here, '../..')
const source = process.argv[2] && resolve(process.argv[2])
const pinned = '363ff4ee3275639712558a2ed6c151270e964e65'
if (!source)
  throw new Error('Usage: node tools/uninote/build.mjs <installed UniWork source checkout>')
const sha = execFileSync('git', ['-C', source, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
if (sha !== pinned) throw new Error('Unexpected UniWork editor revision: ' + sha)
if (
  execFileSync('git', ['-C', source, 'status', '--porcelain', '--', 'packages', 'apps/web'], {
    encoding: 'utf8',
  }).trim()
)
  throw new Error('Build the shared editor from a clean pinned checkout')
const view = join(source, 'packages/views'),
  web = join(source, 'apps/web')
const libs = createRequire(join(view, 'package.json')),
  webLibs = createRequire(join(web, 'package.json'))
const { build } = await import(pathToFileURL(libs.resolve('vite')).href)
const tailwind = webLibs('@tailwindcss/postcss')
const scratch = join(root, 'node_modules', '.cache', 'uninote-build')
await mkdir(scratch, { recursive: true })
const stage = await mkdtemp(join(scratch, 'stage-'))
async function removeStage() {
  const scratchRoot = await realpath(scratch)
  if (dirname(await realpath(stage)) !== scratchRoot) throw Error('Unexpected UniNote build stage')
  const dependencies = join(stage, 'node_modules')
  const stat = await lstat(dependencies).catch((e) => {
    if (e.code !== 'ENOENT') throw e
  })
  if (stat) {
    if (!stat.isSymbolicLink()) throw Error('Unexpected staged dependencies')
    if (process.platform === 'win32') await rmdir(dependencies)
    else await unlink(dependencies)
  }
  await rm(stage, { recursive: true })
}
try {
  const output = join(stage, 'build')
  await cp(join(here, 'renderer'), stage, { recursive: true })
  await symlink(
    join(view, 'node_modules'),
    join(stage, 'node_modules'),
    process.platform === 'win32' ? 'junction' : 'dir',
  )
  const css = await readFile(join(stage, 'style.css'), 'utf8')
  await writeFile(
    join(stage, 'style.css'),
    css.replace(
      'uniwork-page-styles',
      relative(stage, join(web, 'app/globals.css')).split('\\').join('/'),
    ),
  )
  await build({
    root: stage,
    base: './',
    configFile: false,
    publicDir: false,
    cacheDir: join(stage, 'cache'),
    plugins: [
      nativePageHeaderPlugin(view, stage),
      {
        name: 'desktop-note-data',
        enforce: 'pre',
        resolveId(id, importer) {
          const from = importer?.replaceAll('\\', '/').split('/').pop()
          // Vite's own ids use forward slashes: a Windows path would be a second copy of the module
          const staged = (name) => join(stage, name).replaceAll('\\', '/')
          // web's bar asks for its own header actions; the page draws the desktop's there
          if (from === 'document-bar.tsx' && id === './document-header-actions')
            return staged('header-actions.tsx')
          if (
            (from === 'document-editor.tsx' && id === '@uniwork/core/permissions') ||
            (from === 'document-image-view.tsx' && id === '@uniwork/core/documents/hooks') ||
            (from === 'use-mention-picker.ts' &&
              id === '@uniwork/core/api/endpoints/document-comments')
          )
            return staged('desktop-queries.ts')
        },
      },
    ],
    resolve: {
      dedupe: ['react', 'react-dom', '@tanstack/react-query', 'react-i18next', 'i18next'],
      alias: {
        '@uniwork/views': view,
      },
    },
    css: { postcss: { plugins: [tailwind({ base: web })] } },
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    build: {
      outDir: output,
      target: 'chrome132',
      assetsInlineLimit: 4096,
      chunkSizeWarningLimit: 2500,
    },
  })
  const files = {}
  async function walk(dir) {
    for (const e of (await readdir(dir, { withFileTypes: true })).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const f = join(dir, e.name)
      if (e.isDirectory()) {
        await walk(f)
        continue
      }
      files[relative(output, f).split('\\').join('/')] = (await readFile(f)).toString('base64')
    }
  }
  await walk(output)
  for (const family of ['inter', 'plus-jakarta-sans', 'jetbrains-mono']) {
    const license = family + '-LICENSE.txt'
    files['assets/' + license] = (await readFile(join(stage, 'fonts', license))).toString('base64')
  }
  const bytes = gzipSync(Buffer.from(JSON.stringify(files)), { level: 9 })
  const dest = join(here, 'bundle')
  await mkdir(dest, { recursive: true })
  await writeFile(join(dest, 'uninote.json.gz'), bytes)
  await writeFile(
    join(dest, 'manifest.json'),
    JSON.stringify(
      {
        source: 'UNIAI-TEAM/uniwork',
        commit: sha,
        rendererSha256: createHash('sha256').update(bytes).digest('hex'),
        files: Object.keys(files),
      },
      null,
      2,
    ) + '\n',
  )
  console.log(
    'Built local UniNote renderer:',
    Object.keys(files).length,
    'files,',
    bytes.length,
    'compressed bytes',
  )
} finally {
  await removeStage()
}
