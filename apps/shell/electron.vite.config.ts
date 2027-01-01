import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import react from '@vitejs/plugin-react'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'

export default defineConfig({
  // Bundle everything into the shell main (same policy as apps/docs): the
  // imported docs/sheets main modules are TS source with no build artifacts,
  // so externalizing them would break Node ESM resolution at runtime.
  main: {
    plugins: [
      externalizeDepsPlugin({
        exclude: ['@genoffice/odf2ooxml', '@genoffice/hwp2docx', '@rhwp/core'],
      }),
      {
        name: 'local-uninote-renderer',
        generateBundle() {
          const dir = resolve(__dirname, '../../tools/uninote/bundle')
          const bytes = readFileSync(resolve(dir, 'uninote.json.gz'))
          const manifest = JSON.parse(readFileSync(resolve(dir, 'manifest.json'), 'utf8'))
          if (createHash('sha256').update(bytes).digest('hex') !== manifest.rendererSha256)
            throw Error('UniNote bundle integrity check failed')
          const files: Record<string, string> = JSON.parse(
            gunzipSync(bytes, { maxOutputLength: 96 * 1024 * 1024 }).toString(),
          )
          if (
            !files['index.html'] ||
            JSON.stringify(Object.keys(files)) !== JSON.stringify(manifest.files)
          )
            throw Error('Incomplete UniNote renderer')
          for (const [name, encoded] of Object.entries(files)) {
            if (name !== 'index.html' && !/^assets\/[a-zA-Z0-9_.-]+$/.test(name))
              throw Error('Unexpected UniNote asset name: ' + name)
            this.emitFile({
              type: 'asset',
              fileName: 'uninote/' + name,
              source: Buffer.from(encoded, 'base64'),
            })
          }
        },
      },
    ],
    // node:sqlite is a Node 22+ builtin the bundler's builtin list may predate
    build: {
      rollupOptions: {
        external: ['node:sqlite'],
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          'convert-child': resolve(__dirname, 'src/main/pdf-convert/convert-child.ts'),
          'odf-fallback-worker': resolve(__dirname, 'src/main/odf-fallback-worker.ts'),
        },
      },
    },
  },
  preload: {
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/preload/index.ts'),
          // dedicated preload for the auto-update window
          update: resolve(__dirname, 'src/preload/update.ts'),
          // dedicated preload for the PDF password prompt window
          'pdf-password': resolve(__dirname, 'src/preload/pdf-password.ts'),
          uninote: resolve(__dirname, 'src/preload/uninote.ts'),
        },
      },
    },
  },
  renderer: {
    plugins: [react()],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/renderer/index.html'),
          // strong-guidance update window (see src/main/update-window.ts)
          update: resolve(__dirname, 'src/renderer/update.html'),
          // PDF password prompt window (see src/main/pdf-password-dialog.ts)
          'pdf-password': resolve(__dirname, 'src/renderer/pdf-password.html'),
          // a tab's hover card (see src/main/tab-hover-card.ts)
          'tab-card': resolve(__dirname, 'src/renderer/tab-card.html'),
        },
      },
    },
    server: {
      port: Number(process.env.SHELL_DEV_PORT) || 5199,
      strictPort: Boolean(process.env.SHELL_DEV_PORT),
    },
  },
})
