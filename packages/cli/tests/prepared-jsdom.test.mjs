// Run after npm run build -w @genoffice/cli. Normal source tests need no prepared dependency.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = new URL('../dist/node_modules/jsdom/', import.meta.url)
const fromPackage = createRequire(new URL('package.json', root))
const source = pathToFileURL(fromPackage.resolve('jsdom'))
const prepared = new URL('genoffice.cjs', root)

test('prepared jsdom keeps its public exports, stylesheet, cookies and local sync worker', async () => {
  const api = fromPackage(fileURLToPath(prepared))
  const esm = await import(prepared.href)
  const raw = fromPackage(fileURLToPath(source))
  assert.deepEqual(Object.keys(api).sort(), Object.keys(raw).sort())
  for (const name of Object.keys(raw)) assert.equal(esm[name], api[name], name)
  assert.equal(api.toughCookie, raw.toughCookie)
  const jar = new api.CookieJar()
  assert.ok(jar instanceof raw.toughCookie.CookieJar)

  const dom = new api.JSDOM('<h2>Title</h2><table><tr><td>Local</td></tr></table>', {
    cookieJar: jar,
    url: 'file:///document.html',
  })
  try {
    const { document, getComputedStyle, XMLHttpRequest } = dom.window
    assert.equal(getComputedStyle(document.querySelector('h2')).display, 'block')
    assert.equal(getComputedStyle(document.querySelector('td')).display, 'table-cell')
    // This exercises the original worker and its IDL utilities without a network request.
    const xhr = new XMLHttpRequest()
    xhr.open('GET', 'data:text/plain,offline-worker', false)
    xhr.send()
    assert.equal(xhr.status, 200)
    assert.equal(xhr.responseText, 'offline-worker')
  } finally {
    dom.window.close()
  }
})
