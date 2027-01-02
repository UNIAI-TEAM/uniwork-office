// A stylesheet that @genoffice/ui does not export stops the renderer build, which no other test
// and no typecheck notices.
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const renderer = resolve(__dirname, '../src/renderer')
const ui = resolve(__dirname, '../../../packages/ui')
const exported = JSON.parse(readFileSync(resolve(ui, 'package.json'), 'utf8')).exports as Record<
  string,
  string
>

describe('PDF renderer stylesheets', () => {
  it('imports only stylesheets that exist', () => {
    const entry = readFileSync(resolve(renderer, 'main.tsx'), 'utf8')
    const imports = [...entry.matchAll(/^import '((?:\.\/|@genoffice\/ui\/)[^']+\.css)'/gm)].map(
      (m) => m[1]!,
    )
    expect(imports.length).toBeGreaterThan(5)
    const missing = imports.filter((name) => {
      if (name.startsWith('./')) return !existsSync(resolve(renderer, name))
      const sub = name.replace('@genoffice/ui/', './')
      return !exported[sub] || !existsSync(resolve(ui, exported[sub]!))
    })
    expect(missing).toEqual([])
  })
})
