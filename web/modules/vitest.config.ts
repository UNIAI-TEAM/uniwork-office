import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const here = dirname(fileURLToPath(import.meta.url))

// Standalone: web/modules is not an npm workspace.
// Run: npx vitest run --root web/modules (part of `npm run test:web`)
export default defineConfig({
  // `?raw` op docs of the packages live outside this root
  server: { fs: { allow: [resolve(here, '../..')] } },
  test: {
    environment: 'jsdom',
    include: ['**/*.test.ts'],
    // slides/ and pdf/ run under their own configs (engine shims, long golden tests): --root web/modules/<m>
    exclude: ['**/node_modules/**', 'slides/**', 'pdf/**'],
  },
})
