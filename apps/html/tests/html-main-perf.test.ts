import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { buildPreviewDocument } from '../src/main/preview-document'
import {
  ASSET_MANIFEST_FILENAME,
  reconcileOwnedAssets,
  writeImageIntoOwnedAssets,
} from '../src/main/asset-lifecycle'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'html-main-perf-'))
  tempDirs.push(dir)
  return dir
}

describe('HTML main-process preview & asset lifecycle optimizations', () => {
  it('injects <base> properly via single-pass scanner in buildPreviewDocument', () => {
    const withHead =
      '<!doctype html><html><head><title>T</title></head><body><p>Hi</p></body></html>'
    const outHead = buildPreviewDocument(withHead, 'html-asset://doc/')
    expect(outHead).toContain('<base href="html-asset://doc/">')
    expect(outHead.indexOf('<base href')).toBeGreaterThan(outHead.indexOf('<head>'))
    expect(outHead.indexOf('<base href')).toBeLessThan(outHead.indexOf('<title>'))

    const existingBase =
      '<html><head><base href="https://example.com/"><title>T</title></head><body></body></html>'
    const outExistingBase = buildPreviewDocument(existingBase, 'html-asset://doc/')
    expect(outExistingBase).not.toContain('html-asset://doc/')
    expect(outExistingBase).toContain('<base href="https://example.com/">')

    const noHead = '<p>Fragment</p>'
    const outNoHead = buildPreviewDocument(noHead, 'html-asset://doc/')
    expect(outNoHead.startsWith('<base href="html-asset://doc/">')).toBe(true)
  })

  it('skips manifest work and writes on empty reconcileOwnedAssets', async () => {
    const dir = makeTempDir()
    const docPath = join(dir, 'doc.html')
    writeFileSync(docPath, '<p>no images</p>', 'utf8')

    const res = await reconcileOwnedAssets(docPath, [])
    expect(res.errors).toEqual([])
    expect(res.deleted).toEqual([])
    expect(existsSync(join(dir, ASSET_MANIFEST_FILENAME))).toBe(false)
  })

  it('leaves the manifest file alone when a save changes nothing in it', async () => {
    const dir = makeTempDir()
    const docPath = join(dir, 'doc.html')
    const source = await writeImageIntoOwnedAssets(docPath, 'a.png', Buffer.from('one'))
    writeFileSync(docPath, `<img src="${source}">`, 'utf8')
    await reconcileOwnedAssets(docPath, [source])

    const manifestPath = join(dir, 'assets', ASSET_MANIFEST_FILENAME)
    const respaced = JSON.stringify(JSON.parse(readFileSync(manifestPath, 'utf8')))
    writeFileSync(manifestPath, respaced, 'utf8')
    await reconcileOwnedAssets(docPath, [source])
    expect(readFileSync(manifestPath, 'utf8')).toBe(respaced)
  })

  it('keeps a file replaced under the same size and time, and does not delete it', async () => {
    const dir = makeTempDir()
    const docPath = join(dir, 'doc.html')
    const source = await writeImageIntoOwnedAssets(docPath, 'a.png', Buffer.from('one'))
    writeFileSync(docPath, `<img src="${source}">`, 'utf8')
    await reconcileOwnedAssets(docPath, [source])

    const path = join(dir, source)
    const before = statSync(path)
    writeFileSync(path, 'two')
    utimesSync(path, before.atime, before.mtime)
    writeFileSync(docPath, '<p>gone</p>', 'utf8')
    const result = await reconcileOwnedAssets(docPath, [])
    expect(result.deleted).toEqual([])
    expect(readFileSync(path, 'utf8')).toBe('two')
  })
})
