/** Frames stream to the desktop's installed FFmpeg; the destination is committed only on success. */
import type { VideoExportApi } from '../../shared/ipc'
import { videoExportApi } from '../capabilities'
export const AUDIO_SAMPLE_RATE = 48_000
export class EncoderUnsupportedError extends Error {}

interface Mp4WriterOptions {
  path: string
  width: number
  height: number
  fps: number
  audio: boolean
}

export class Mp4Writer {
  private audioSamples = 0
  private closed = false
  private constructor(
    private readonly id: number,
    private readonly options: Mp4WriterOptions,
    private readonly api: VideoExportApi,
  ) {}

  static async create(options: Mp4WriterOptions): Promise<Mp4Writer> {
    const api = videoExportApi()
    if (!api || !(await api.getVideoExportSupport()))
      throw new EncoderUnsupportedError('No local video encoder')
    return new Mp4Writer(await api.videoFileOpen(options), options, api)
  }
  get hasAudio() {
    return this.options.audio
  }
  get audioSeconds() {
    return this.audioSamples / AUDIO_SAMPLE_RATE
  }

  async addFrame(canvas: HTMLCanvasElement): Promise<void> {
    if (this.closed) throw new Error('Video export stopped')
    if (canvas.width !== this.options.width || canvas.height !== this.options.height)
      throw new Error('Video frame size changed')
    const context = canvas.getContext('2d')
    if (!context) throw new Error('No video canvas')
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data
    await this.api.videoFileWrite({
      id: this.id,
      data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
    })
  }
  async addAudio(samples: Float32Array<ArrayBuffer>): Promise<void> {
    if (!this.hasAudio) return
    for (let at = 0; at < samples.length; at += AUDIO_SAMPLE_RATE) {
      if (this.closed) throw new Error('Video export stopped')
      const chunk = samples.subarray(at, at + AUDIO_SAMPLE_RATE)
      await this.api.videoAudioWrite({
        id: this.id,
        data: new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength),
      })
      this.audioSamples += chunk.length
    }
  }
  async finish(): Promise<void> {
    if (this.closed) throw new Error('Video export stopped')
    await this.api.videoFileClose(this.id, false)
    this.closed = true
  }
  async abort(): Promise<void> {
    if (this.closed) return
    this.closed = true
    await this.api.videoFileClose(this.id, true).catch(() => undefined)
  }
}
