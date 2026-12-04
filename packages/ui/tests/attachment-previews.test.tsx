// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useAttachmentPreviews } from '../src/attachment-previews'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const image = { path: '/example/chart.png', ext: 'png' }
const imageExts = new Set(['png'])
type Response = { ok: boolean; base64?: string; mime?: string }
function deferred() {
  let resolve!: (result: Response) => void
  let reject!: (error: Error) => void
  const promise = new Promise<Response>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}
let root: ReturnType<typeof createRoot> | undefined
afterEach(() => {
  if (root) act(() => root!.unmount())
  root = undefined
})
function mount() {
  const reads: ReturnType<typeof deferred>[] = []
  const read = vi.fn(() => {
    const d = deferred()
    reads.push(d)
    return d.promise
  })
  const host = document.createElement('div')
  root = createRoot(host)
  type Props = {
    composer: (typeof image)[]
    messages: { attachments: (typeof image)[] }[]
    history?: { attachments: (typeof image)[] }[]
  }
  function Probe({ composer, messages, history }: Props) {
    const previews = useAttachmentPreviews({
      attachments: composer,
      chat: messages,
      history,
      imageExtensions: imageExts,
      readImage: read,
    })
    return <span>{previews[image.path]}</span>
  }
  const show = async (
    composer: Props['composer'],
    messages: Props['messages'] = [],
    history?: Props['history'],
  ) => {
    await act(async () =>
      root!.render(<Probe composer={composer} messages={messages} history={history} />),
    )
  }
  return { host, reads, read, show }
}
const response = (base64: string) => ({ ok: true, mime: 'image/png', base64 })
describe('attachment previews', () => {
  it.each(['resolve', 'reject'] as const)(
    'ignores a stale %s after removing and reattaching the same path',
    async (late) => {
      const { host, reads, read, show } = mount()
      await show([image])
      await show([])
      await show([image])
      expect(read).toHaveBeenCalledTimes(2)
      await act(async () => {
        if (late === 'resolve') reads[0]!.resolve(response('old'))
        else reads[0]!.reject(new Error('stale'))
      })
      expect(host.textContent).toBe('')
      await show([image])
      expect(read).toHaveBeenCalledTimes(2)
      await act(async () => reads[1]!.resolve(response('new')))
      expect(host.textContent).toBe('data:image/png;base64,new')
    },
  )
  it('keeps sent and historical images, ignores non-images, and retries a bridge rejection', async () => {
    const { host, reads, read, show } = mount()
    await show([image, { path: '/notes.md', ext: 'md' }], [{ attachments: [image] }])
    expect(read.mock.calls.length).toBe(1)
    await act(async () => reads[0]!.reject(new Error('read interrupted')))
    await show([], [{ attachments: [image] }])
    await act(async () => reads[1]!.resolve(response('ok')))
    await show([], [], [{ attachments: [image] }])
    expect(read.mock.calls.length).toBe(2)
    expect(host.textContent).toBe('data:image/png;base64,ok')
    await show([])
    expect(host.textContent).toBe('')
  })
})
