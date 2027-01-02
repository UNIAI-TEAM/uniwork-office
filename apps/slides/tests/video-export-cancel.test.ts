// @vitest-environment node
import { EventEmitter } from 'node:events'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'

const signals: Array<string | undefined> = []

// an encoder blocked on its input: a polite signal is not acted on until more input arrives
vi.mock('node:child_process', () => ({
  execFile: (...args: unknown[]) => {
    const done = args.at(-1) as (error: null, out: { stdout: string }) => void
    done(null, { stdout: ' libx264 \n aac ' })
  },
  spawn: () => {
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stderr: new PassThrough(),
      kill: (signal?: string) => {
        signals.push(signal)
        if (signal === 'SIGKILL') queueMicrotask(() => child.emit('close', null))
        return true
      },
    })
    return child
  },
}))

import { createVideoExporter } from '../src/main/video-export'

describe('cancelling a video export', () => {
  let root = ''
  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('kills an encoder that is waiting for a frame and removes its working folder', async () => {
    root = await mkdtemp(join(tmpdir(), 'video-cancel-'))
    const session = {}
    const exporter = createVideoExporter({
      session: () => session,
      sourcePath: () => null,
      canWrite: () => true,
    })
    const path = join(root, 'out.mp4')
    await exporter.grant(1, path)
    const id = await exporter.open(1, { path, width: 16, height: 16, fps: 30, audio: false })
    await exporter.cancel(1, id)
    expect(signals).toEqual(['SIGKILL'])
    expect(await readdir(root)).toEqual([])
  }, 10_000)
})
