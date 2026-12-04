import { afterEach, describe, expect, it, vi } from 'vitest'
import { canExportVideo, resetForTest, videoExportApi } from '../src/renderer/capabilities'
import { Mp4Writer, EncoderUnsupportedError } from '../src/renderer/video-export/encoder'

afterEach(() => {
  vi.unstubAllGlobals()
  resetForTest()
})
const bridge = () => ({
  getVideoExportSupport: vi.fn(async () => true),
  pickExportVideoPath: vi.fn(),
  videoFileOpen: vi.fn(async () => 8),
  videoFileWrite: vi.fn(async () => {}),
  videoAudioWrite: vi.fn(async () => {}),
  videoFileClose: vi.fn(async () => {}),
})
describe('video export platform gates', () => {
  it('does not offer a missing desktop bridge on a web host', () => {
    vi.stubGlobal('window', { slidesApi: { capabilities: { platform: 'web', saveAs: true } } })
    expect(canExportVideo()).toBe(false)
    expect(videoExportApi()).toBeNull()
  })
  it.each([{ saveAs: false }, { exportVideo: false }])(
    'honors the host export grant: %s',
    (capabilities) => {
      vi.stubGlobal('window', { slidesApi: { ...bridge(), capabilities } })
      expect(canExportVideo()).toBe(false)
    },
  )
  it('does not open an output when the local encoder is unavailable', async () => {
    const api = bridge()
    api.getVideoExportSupport.mockResolvedValue(false)
    vi.stubGlobal('window', { slidesApi: api })
    await expect(
      Mp4Writer.create({ path: 'Chosen.mp4', width: 1280, height: 720, fps: 30, audio: false }),
    ).rejects.toBeInstanceOf(EncoderUnsupportedError)
    expect(api.videoFileOpen).not.toHaveBeenCalled()
  })
  it('abort is idempotent and closes only its own handle as discarded', async () => {
    const api = bridge()
    vi.stubGlobal('window', { slidesApi: api })
    const writer = await Mp4Writer.create({
      path: 'Chosen.mp4',
      width: 1280,
      height: 720,
      fps: 30,
      audio: false,
    })
    await writer.abort()
    await writer.abort()
    expect(api.videoFileClose).toHaveBeenCalledExactlyOnceWith(8, true)
    await expect(writer.finish()).rejects.toThrow('stopped')
  })
})
