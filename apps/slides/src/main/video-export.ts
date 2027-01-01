import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { appendFile, mkdtemp, realpath, rename, rm } from 'node:fs/promises'
import { dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import type { VideoFileOpen, VideoFileWrite } from '../shared/ipc'

const exec = promisify(execFile)
const SAMPLE_RATE = 48_000
const MAX_SECONDS = 3600
const key = (path: string) =>
  process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path)

interface ExportDeps {
  /** Only a live, unlocked Slides session may export. Identity changes invalidate outstanding jobs. */
  session(owner: number): object | null
  sourcePath(owner: number): string | null
  canWrite(path: string): boolean
  binary?: string
  idleMs?: number
}

interface Job {
  owner: number
  session: object
  destination: string
  dir: string
  video: string
  audio: string
  options: VideoFileOpen
  child: ChildProcess
  done: Promise<number | null>
  failure: Error | null
  frames: number
  samples: number
  writing: boolean
  cancelled: boolean
  finishing?: Promise<void>
  timer: ReturnType<typeof setTimeout>
}

/** Native H.264/AAC export using an already installed FFmpeg; never installs or downloads it. */
export function createVideoExporter(deps: ExportDeps) {
  const binary = deps.binary ?? process.env.UNIWORK_FFMPEG_PATH ?? 'ffmpeg'
  const grants = new Map<number, { path: string; session: object; expires: number }>()
  const jobs = new Map<number, Job>()
  const opening = new Set<number>()
  let nextId = 1
  let probe: Promise<boolean> | undefined
  const available = () =>
    (probe ??= exec(binary, ['-hide_banner', '-encoders'], {
      windowsHide: true,
      timeout: 5000,
      maxBuffer: 1024 * 1024,
    })
      .then(({ stdout }) => /\blibx264\s/.test(stdout) && /\baac\s/.test(stdout))
      .catch(() => false))

  async function destinationAllowed(owner: number, path: string): Promise<boolean> {
    if (!isAbsolute(path) || extname(path).toLowerCase() !== '.mp4' || !deps.canWrite(path))
      return false
    const source = deps.sourcePath(owner)
    if (!source) return true
    const [actualSource, actualTarget] = await Promise.all([
      realpath(source).catch(() => source),
      realpath(path).catch(() => path),
    ])
    return key(actualSource) !== key(actualTarget)
  }

  async function grant(owner: number, path: string): Promise<void> {
    grants.delete(owner)
    const session = deps.session(owner)
    if (!session || !(await destinationAllowed(owner, path)) || deps.session(owner) !== session)
      throw new Error('Video export destination is not available.')
    grants.set(owner, { path: resolve(path), session, expires: Date.now() + 120_000 })
  }

  function get(owner: number, id: number): Job {
    const job = jobs.get(id)
    if (!job || job.owner !== owner) throw new Error('Video export is closed.')
    if (job.cancelled || deps.session(owner) !== job.session || !deps.canWrite(job.destination))
      throw new Error('Video export is no longer available.')
    if (job.failure) throw job.failure
    return job
  }

  const remove = async (id: number, job: Job) => {
    clearTimeout(job.timer)
    if (jobs.get(id) === job) jobs.delete(id)
    await rm(job.dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined)
  }

  async function cancel(owner: number, id: number): Promise<void> {
    const job = jobs.get(id)
    if (!job || job.owner !== owner) return
    job.cancelled = true
    // FFmpeg only acts on SIGTERM once its blocked read of stdin returns, and no more frames
    // come after a cancel. The output is thrown away, so there is nothing to let it finish.
    job.child.kill('SIGKILL')
    await job.done
    // A finishing pass owns cleanup after its muxer has also stopped.
    if (job.finishing) await job.finishing.catch(() => undefined)
    else await remove(id, job)
  }

  function touch(id: number, job: Job, final = false) {
    clearTimeout(job.timer)
    job.timer = setTimeout(
      () => void cancel(job.owner, id),
      final ? 120_000 : (deps.idleMs ?? 60_000),
    )
    job.timer.unref?.()
  }

  async function open(owner: number, options: VideoFileOpen): Promise<number> {
    const session = deps.session(owner)
    const approved = grants.get(owner)
    grants.delete(owner)
    if (
      !session ||
      !approved ||
      approved.session !== session ||
      approved.expires < Date.now() ||
      typeof options?.path !== 'string' ||
      key(options.path) !== key(approved.path)
    )
      throw new Error('Choose the video destination in the save dialog first.')
    const { width, height, fps, audio } = options
    if (
      ![width, height, fps].every(Number.isSafeInteger) ||
      width < 2 ||
      height < 2 ||
      width % 2 ||
      height % 2 ||
      width * height > 8_294_400 ||
      width > 4096 ||
      height > 4096 ||
      ![24, 25, 30, 60].includes(fps) ||
      typeof audio !== 'boolean'
    )
      throw new Error('Unsupported video dimensions or frame rate.')
    if (opening.has(owner) || [...jobs.values()].some((job) => job.owner === owner))
      throw new Error('A video export is already running.')
    opening.add(owner)
    try {
      if (!(await available()))
        throw new Error('An installed FFmpeg with H.264 and AAC encoders is required.')
      if (deps.session(owner) !== session || !(await destinationAllowed(owner, approved.path)))
        throw new Error('Video export is no longer available.')
      // The final name is untouched until a successful atomic rename on the same filesystem.
      const dir = await mkdtemp(join(dirname(approved.path), '.uniwork-video-'))
      if (deps.session(owner) !== session || !deps.canWrite(approved.path)) {
        await rm(dir, { recursive: true, force: true })
        throw new Error('Video export is no longer available.')
      }
      const video = join(dir, 'video.mp4')
      const child = spawn(
        binary,
        [
          '-nostdin',
          '-hide_banner',
          '-loglevel',
          'error',
          '-f',
          'rawvideo',
          '-pixel_format',
          'rgba',
          '-video_size',
          `${width}x${height}`,
          '-framerate',
          String(fps),
          '-i',
          'pipe:0',
          '-an',
          '-c:v',
          'libx264',
          '-preset',
          'fast',
          '-pix_fmt',
          'yuv420p',
          '-g',
          String(fps * 2),
          '-movflags',
          '+faststart',
          '-f',
          'mp4',
          video,
        ],
        { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] },
      )
      const id = nextId++
      let stderr = ''
      const job: Job = {
        owner,
        session,
        destination: approved.path,
        dir,
        video,
        audio: join(dir, 'audio.pcm'),
        options: { ...options, path: approved.path },
        child,
        failure: null,
        frames: 0,
        samples: 0,
        writing: false,
        cancelled: false,
        timer: undefined as unknown as ReturnType<typeof setTimeout>,
        done: undefined as unknown as Promise<number | null>,
      }
      child.stderr?.on('data', (chunk: Buffer) => {
        stderr = (stderr + chunk.toString()).slice(-8192)
      })
      child.stdin?.on('error', (error) => {
        job.failure ??= error
      })
      job.done = new Promise<number | null>((done) => {
        child.once('error', (error) => {
          job.failure = error
          done(null)
        })
        child.once('close', (code) => {
          if (code !== 0) job.failure ??= new Error(stderr.trim() || 'Video encoder stopped.')
          done(code)
        })
      })
      jobs.set(id, job)
      touch(id, job)
      return id
    } finally {
      opening.delete(owner)
    }
  }

  async function write(owner: number, op: VideoFileWrite, audio = false): Promise<void> {
    const job = get(owner, op.id)
    if (!(op.data instanceof Uint8Array) || job.writing || job.finishing)
      throw new Error('Invalid video export write.')
    const bytes = Buffer.from(op.data.buffer, op.data.byteOffset, op.data.byteLength)
    if (audio) {
      if (
        !job.options.audio ||
        !bytes.length ||
        bytes.length % 4 ||
        bytes.length > 1_048_576 ||
        job.samples + bytes.length / 4 > SAMPLE_RATE * MAX_SECONDS
      )
        throw new Error('Invalid narration chunk.')
    } else if (
      bytes.length !== job.options.width * job.options.height * 4 ||
      job.frames >= job.options.fps * MAX_SECONDS
    ) {
      throw new Error('Invalid video frame.')
    }
    job.writing = true
    touch(op.id, job)
    try {
      if (audio) {
        await appendFile(job.audio, bytes, { mode: 0o600 })
        job.samples += bytes.length / 4
      } else {
        await new Promise<void>((done, reject) =>
          job.child.stdin!.write(bytes, (error) => (error ? reject(error) : done())),
        )
        job.frames++
      }
      get(owner, op.id)
    } finally {
      job.writing = false
    }
  }

  async function finish(owner: number, id: number): Promise<void> {
    const job = get(owner, id)
    if (job.finishing) return job.finishing
    if (job.writing || !job.frames) throw new Error('Video export has no complete frames.')
    touch(id, job, true)
    job.finishing = (async () => {
      try {
        job.child.stdin!.end()
        await job.done
        get(owner, id)
        let output = job.video
        if (job.samples) {
          output = join(job.dir, 'complete.mp4')
          const mux = spawn(
            binary,
            [
              '-nostdin',
              '-hide_banner',
              '-loglevel',
              'error',
              '-i',
              job.video,
              '-f',
              'f32le',
              '-ar',
              String(SAMPLE_RATE),
              '-ac',
              '1',
              '-i',
              job.audio,
              '-map',
              '0:v:0',
              '-map',
              '1:a:0',
              '-c:v',
              'copy',
              '-c:a',
              'aac',
              '-b:a',
              '96000',
              '-t',
              String(job.frames / job.options.fps),
              '-movflags',
              '+faststart',
              output,
            ],
            { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] },
          )
          job.child = mux
          let errorText = ''
          mux.stderr?.on('data', (chunk: Buffer) => {
            errorText = (errorText + chunk.toString()).slice(-8192)
          })
          await new Promise<void>((done, reject) => {
            mux.once('error', reject)
            mux.once('close', (code) =>
              code === 0 ? done() : reject(new Error(errorText || 'Narration encoding stopped.')),
            )
          })
        }
        get(owner, id)
        if (!(await destinationAllowed(owner, job.destination)))
          throw new Error('Video export destination changed.')
        get(owner, id)
        await rename(output, job.destination)
      } finally {
        await remove(id, job)
      }
    })()
    return job.finishing
  }

  async function cancelOwner(owner: number) {
    grants.delete(owner)
    await Promise.all(
      [...jobs].filter(([, job]) => job.owner === owner).map(([id]) => cancel(owner, id)),
    )
  }
  return { available, grant, open, write, finish, cancel, cancelOwner }
}
