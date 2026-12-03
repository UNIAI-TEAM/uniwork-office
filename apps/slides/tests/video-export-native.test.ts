// @vitest-environment node
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createVideoExporter } from '../src/main/video-export'

const exec = promisify(execFile)
let root: string
let current: object | null
let source: string
let exporter: ReturnType<typeof createVideoExporter>
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'slides-video-'))
  current = {}
  source = join(root, 'Original.pptx')
  await writeFile(source, 'original deck')
  exporter = createVideoExporter({
    session: (owner) => (owner === 1 ? current : {}),
    sourcePath: () => source,
    canWrite: (target) => target.startsWith(root),
  })
})
afterEach(async () => {
  await exporter.cancelOwner(1)
  await rm(root, { recursive: true, force: true })
})
const options = (path: string, audio = false) => ({ path, width: 128, height: 72, fps: 30, audio })
const frame = () => new Uint8Array(128 * 72 * 4).fill(255)

describe('video export admission', () => {
  it('requires a native dialog grant and refuses source or non-MP4 destinations', async () => {
    await expect(exporter.open(1, options(join(root, 'Chosen.mp4')))).rejects.toThrow('save dialog')
    await expect(exporter.grant(1, source)).rejects.toThrow('not available')
    await expect(exporter.grant(1, 'relative.mp4')).rejects.toThrow('not available')
  })
  it('consumes a grant once and validates dimensions before starting an encoder', async () => {
    const path = join(root, 'Chosen.mp4')
    await exporter.grant(1, path)
    await expect(exporter.open(1, { ...options(path), width: Infinity })).rejects.toThrow(
      'dimensions',
    )
    await expect(exporter.open(1, options(path))).rejects.toThrow('save dialog')
    expect(await readdir(root)).toEqual(['Original.pptx'])
  })
  it('a replaced or locked session cannot use its old destination grant', async () => {
    const path = join(root, 'Chosen.mp4')
    await exporter.grant(1, path)
    current = {}
    await expect(exporter.open(1, options(path))).rejects.toThrow('save dialog')
    current = null
    await expect(exporter.grant(1, path)).rejects.toThrow('not available')
  })
  it('reports an unavailable encoder without installing anything or creating output', async () => {
    const absent = createVideoExporter({
      session: () => ({}),
      sourcePath: () => null,
      canWrite: () => true,
      binary: join(root, 'not-installed.exe'),
    })
    expect(await absent.available()).toBe(false)
    expect(await readdir(root)).toEqual(['Original.pptx'])
  })
})

describe.runIf(process.env.UNIWORK_TEST_FFMPEG === '1')('installed encoder: ordinary MP4', () => {
  it('does not admit a second export while the first encoder is opening', async () => {
    const first = join(root, 'First.mp4'),
      second = join(root, 'Second.mp4')
    await exporter.grant(1, first)
    const opening = exporter.open(1, options(first))
    await exporter.grant(1, second)
    await expect(exporter.open(1, options(second))).rejects.toThrow('already running')
    await exporter.cancel(1, await opening)
    expect(await readdir(root)).toEqual(['Original.pptx'])
  })
  it('encodes H.264 and narration, commits only on success and leaves the deck untouched', async () => {
    expect(await exporter.available()).toBe(true)
    const path = join(root, 'Presentation.mp4')
    await writeFile(path, 'previous export')
    await exporter.grant(1, path)
    const id = await exporter.open(1, options(path, true))
    const samples = new Float32Array(19_200).map((_, i) => Math.sin(i / 30) * 0.1)
    await exporter.write(1, { id, data: new Uint8Array(samples.buffer) }, true)
    for (let n = 0; n < 12; n++) await exporter.write(1, { id, data: frame() })
    expect(await readFile(path, 'utf8')).toBe('previous export')
    await exporter.finish(1, id)
    const { stdout } = await exec(
      process.env.UNIWORK_FFPROBE_PATH ?? 'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'stream=codec_name,width,height,nb_frames',
        '-show_entries',
        'format=duration',
        '-of',
        'json',
        path,
      ],
      { windowsHide: true },
    )
    const result = JSON.parse(stdout)
    expect(result.streams).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ codec_name: 'h264', width: 128, height: 72, nb_frames: '12' }),
        expect.objectContaining({ codec_name: 'aac' }),
      ]),
    )
    expect(Number(result.format.duration)).toBeCloseTo(0.4, 1)
    expect(await readFile(source, 'utf8')).toBe('original deck')
    expect((await readdir(root)).some((name) => name.startsWith('.uniwork-video-'))).toBe(false)
  })
  it('cancellation preserves an existing destination and removes partial files', async () => {
    const path = join(root, 'Cancelled.mp4')
    await writeFile(path, 'keep existing')
    await exporter.grant(1, path)
    const id = await exporter.open(1, options(path))
    await exporter.write(1, { id, data: frame() })
    await exporter.cancel(1, id)
    expect(await readFile(path, 'utf8')).toBe('keep existing')
    expect((await readdir(root)).some((name) => name.startsWith('.uniwork-video-'))).toBe(false)
  })
  it('another window cannot write or close the handle and locking stops export', async () => {
    const path = join(root, 'Private.mp4')
    await exporter.grant(1, path)
    const id = await exporter.open(1, options(path))
    await expect(exporter.write(2, { id, data: frame() })).rejects.toThrow('closed')
    await exporter.cancel(2, id)
    await exporter.write(1, { id, data: frame() })
    current = null
    await expect(exporter.finish(1, id)).rejects.toThrow('no longer')
    await exporter.cancel(1, id)
    expect(await readdir(root)).toEqual(['Original.pptx'])
  })
})
