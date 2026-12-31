/**
 * Runs the committed UniNote page bundle in jsdom: the web's own strip, bar and editor as the
 * desktop ships them, with a stand-in only for the bridge to main.
 */
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { JSDOM, VirtualConsole } from 'jsdom'

const bundleDir = fileURLToPath(new URL('../../../../tools/uninote/bundle', import.meta.url))

let code: Promise<string> | undefined
async function pageCode(): Promise<string> {
  const files = JSON.parse(
    gunzipSync(await readFile(join(bundleDir, 'uninote.json.gz'))).toString(),
  ) as Record<string, string>
  const dir = await mkdtemp(join(tmpdir(), 'uninote-page-'))
  try {
    for (const [name, content] of Object.entries(files)) {
      if (!name.endsWith('.js')) continue
      const path = join(dir, name)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, Buffer.from(content, 'base64'))
    }
    const html = Buffer.from(files['index.html']!, 'base64').toString()
    const entry = /<script type="module"[^>]*src="\.\/([^"]+)"/.exec(html)![1]!
    const built = await build({
      entryPoints: [join(dir, entry)],
      bundle: true,
      write: false,
      format: 'iife',
      logLevel: 'silent',
      define: { 'import.meta.url': '"https://uninote.invalid/assets/index.js"' },
    })
    return built.outputFiles[0]!.text
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

export async function openShippedPage(bridge: Record<string, unknown>) {
  const script = await (code ??= pageCode())
  const errors: string[] = []
  const virtualConsole = new VirtualConsole()
  virtualConsole.on('jsdomError', (e) => errors.push(String(e.message)))
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'https://uninote.invalid/index.html',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    virtualConsole,
  })
  const win = dom.window as unknown as Window & typeof globalThis
  Object.assign(win, {
    uniNote: bridge,
    matchMedia: (query: string) => ({
      matches: false,
      media: query,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    }),
    ResizeObserver: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
    IntersectionObserver: class {
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return []
      }
    },
    structuredClone,
    TextEncoder,
    TextDecoder,
  })
  win.eval(script)
  const doc = win.document
  return { doc, win, errors, close: () => dom.window.close() }
}
