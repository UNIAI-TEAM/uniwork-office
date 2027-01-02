// @vitest-environment jsdom
import { StrictMode, act, createElement as h, useEffect, useRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSendLeftBehind, type PendingSend, type UniworkPermit } from '../src'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('a send still being prepared when its panel goes', () => {
  let root: Root
  let tell: Array<(status: { accountId: string | null }) => void>
  let given: UniworkPermit
  let sending: { current: PendingSend | null }
  const keep = vi.fn()

  /** sends as soon as it is there, as a panel does with a question handed to it */
  function Panel({ queued = false }: { queued?: boolean }) {
    const sendRef = useRef<PendingSend | null>(null)
    sending = sendRef
    useSendLeftBehind(sendRef)
    useEffect(() => {
      sendRef.current ??= { end: () => {}, permit: () => given, ...(queued ? {} : { keep }) }
    }, [queued])
    return null
  }
  const show = (panel: Parameters<Root['render']>[0]) => act(async () => root.render(panel))

  beforeEach(() => {
    given = 'same'
    tell = []
    keep.mockClear()
    ;(window as unknown as { uniworkCloudStatus?: unknown }).uniworkCloudStatus = {
      get: async () => ({ accountId: 'a' }),
      onChange: (handler: (typeof tell)[number]) => {
        tell.push(handler)
        return () => (tell = tell.filter((other) => other !== handler))
      },
    }
    root = createRoot(document.createElement('div'))
  })
  afterEach(async () => {
    await act(async () => root.unmount())
    delete (window as unknown as { uniworkCloudStatus?: unknown }).uniworkCloudStatus
  })

  it('is kept once', async () => {
    await show(h(Panel))
    await show(null)
    expect(keep).toHaveBeenCalledTimes(1)
  })

  it('is neither kept nor ended by the double effect of StrictMode', async () => {
    await show(h(StrictMode, null, h(Panel)))
    expect(keep).not.toHaveBeenCalled()
    expect(sending.current).not.toBeNull()
    await show(null)
    expect(keep).toHaveBeenCalledTimes(1)
  })

  it.each(['changed', 'stranger', 'unsettled'] as const)('goes when it is %s', async (permit) => {
    await show(h(Panel))
    given = permit
    await show(null)
    expect(keep).not.toHaveBeenCalled()
  })

  it('goes with another account, also when the panel was not told', async () => {
    await show(h(Panel))
    await act(async () => {
      tell.forEach((handler) => handler({ accountId: 'b' }))
      root.render(null)
    })
    expect(keep).not.toHaveBeenCalled()
  })

  it('a send of the next account is kept again', async () => {
    await show(h(Panel))
    await act(async () => tell.forEach((handler) => handler({ accountId: 'b' })))
    sending.current = { end: () => {}, permit: () => given, keep }
    await show(null)
    expect(keep).toHaveBeenCalledTimes(1)
  })

  it('of a page queue is left to its queue', async () => {
    await show(h(Panel, { queued: true }))
    await show(null)
    expect(keep).not.toHaveBeenCalled()
  })
})
