/**
 * genoffice#2788: `render` writes each page's PNG as soon as it is rendered
 * instead of holding the whole document's PNGs, and the files are the same.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { describe, expect, it } from 'vitest'

import { forEachRasterizedPage, rasterizePdf } from '../src/formats/slide-spec'
import { run, tempDir, writeMinimalPdf } from './helpers'

describe('incremental PDF rasterizing', () => {
  it('hands each page over in order, the same as the collected list', async () => {
    const dir = tempDir()
    const bytes = new Uint8Array(
      readFileSync(writeMinimalPdf(join(dir, 'three.pdf'), ['one', 'two', 'three'])),
    )
    const seen: Array<{ index: number; png: Uint8Array }> = []
    await forEachRasterizedPage(bytes, 1, (page) => seen.push({ index: page.index, png: page.png }))
    expect(seen.map((p) => p.index)).toEqual([0, 1, 2])
    const listed = await rasterizePdf(bytes, 1)
    expect(seen.map((p) => Buffer.from(p.png).equals(Buffer.from(listed[p.index]!.png)))).toEqual([
      true,
      true,
      true,
    ])
  })

  it('stops before handing anything over for a page out of range', async () => {
    const dir = tempDir()
    const bytes = new Uint8Array(readFileSync(writeMinimalPdf(join(dir, 'one.pdf'))))
    let calls = 0
    await expect(forEachRasterizedPage(bytes, 1, () => calls++, 4)).rejects.toThrow('out of range')
    expect(calls).toBe(0)
  })

  it('render writes the same PNG files, one per page', async () => {
    const dir = tempDir()
    const pdf = writeMinimalPdf(join(dir, 'report.pdf'), ['one', 'two', 'three'])
    const shots = join(dir, 'shots')
    const r = await run(['render', pdf, '--out', shots, '--json'])
    expect(r.code).toBe(0)
    const files = r.json().detail.files as Array<{ page: number; path: string }>
    expect(files.map((f) => f.path)).toEqual(
      ['report-01.png', 'report-02.png', 'report-03.png'].map((name) => join(shots, name)),
    )
    const listed = await rasterizePdf(new Uint8Array(readFileSync(pdf)), 1)
    files.forEach((f, i) => {
      expect(readFileSync(f.path).equals(Buffer.from(listed[i]!.png))).toBe(true)
    })
    // Both lists come from the same function, so look at the pictures too.
    const inked = files.map((f) => {
      const { data } = PNG.sync.read(readFileSync(f.path))
      return data.filter((value, at) => at % 4 === 0 && value < 128).length
    })
    for (const dark of inked) expect(dark).toBeGreaterThan(0)
    expect(new Set(files.map((f) => readFileSync(f.path).toString('base64'))).size).toBe(3)
  })

  it('a page that cannot be written takes no other page away', async () => {
    const dir = tempDir()
    const pdf = writeMinimalPdf(join(dir, 'report.pdf'), ['one', 'two'])
    const shots = join(dir, 'shots')
    mkdirSync(join(shots, 'report-02.png'), { recursive: true })
    writeFileSync(join(shots, 'report-01.png'), 'old')
    writeFileSync(join(shots, 'other.png'), 'old')
    const r = await run(['render', pdf, '--out', shots, '--json'])
    expect(r.code).not.toBe(0)
    expect(readdirSync(shots).sort()).toEqual(['other.png', 'report-01.png', 'report-02.png'])
    expect(readFileSync(join(shots, 'other.png'), 'utf8')).toBe('old')
    // Pages are copied in order, so those before the blocked one are already new.
    const [first] = await rasterizePdf(new Uint8Array(readFileSync(pdf)), 1)
    expect(readFileSync(join(shots, 'report-01.png')).equals(Buffer.from(first!.png))).toBe(true)
  })

  it('an out-of-range page creates no output folder', async () => {
    const dir = tempDir()
    const pdf = writeMinimalPdf(join(dir, 'report.pdf'))
    const shots = join(dir, 'never')
    const r = await run(['render', pdf, '--out', shots, '--page', '5', '--json'])
    expect(r.code).toBe(1)
    expect(existsSync(shots)).toBe(false)
  })
})
