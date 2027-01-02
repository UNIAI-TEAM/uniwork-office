// @vitest-environment jsdom
import {
  StrictMode,
  act,
  createElement as h,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  useSendLeftBehind,
  useUniworkNotice,
  useUniworkSendGate,
  type PendingSend,
  type UniworkBindingApi,
} from '../src'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('a send still being prepared when its panel goes', () => {
  let root: Root
  let tell: Array<(status: object) => void>
  /** a file on this computer, unless a test says otherwise */
  let api: UniworkBindingApi
  let sending: { current: PendingSend | null }
  const keep = vi.fn()
  const signedIn = { signedIn: true, accountId: 'a', orgId: 'org-1' }
  const signedOut = { signedIn: false, accountId: null, orgId: null }

  /** sends as soon as it knows for whom, as a panel does with a question handed to it */
  function Panel({
    queued = false,
    atOnce,
    onDrawn,
  }: {
    queued?: boolean
    /** prepared from the first moment */
    atOnce?: PendingSend
    onDrawn?: (status: object | null) => void
  }) {
    const gate = useUniworkSendGate()
    const notice = useUniworkNotice(api, 'C:/a.docx')
    gate.setPanelBlocked(notice.blocked, notice.subject)
    const sendRef = useRef<PendingSend | null>(null)
    sending = sendRef
    useLayoutEffect(() => onDrawn?.(notice.status), [onDrawn, notice.status])
    useEffect(() => {
      if (atOnce) sendRef.current = atOnce
    }, [atOnce])
    useSendLeftBehind(sendRef, gate, notice)
    useEffect(() => {
      if (notice.known)
        sendRef.current ??= { end: () => {}, permit: gate.permit(), ...(queued ? {} : { keep }) }
    }, [queued, gate, notice.known])
    return null
  }
  const show = (panel: Parameters<Root['render']>[0]) =>
    act(async () => {
      root.render(panel)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  const push = (status: object) => tell.forEach((handler) => handler(status))

  beforeEach(() => {
    api = { uniworkState: async () => ({ bound: false }) }
    tell = []
    keep.mockClear()
    ;(window as unknown as { uniworkCloudStatus?: unknown }).uniworkCloudStatus = {
      get: async () => signedIn,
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
    const end = vi.fn()
    const send: PendingSend = { end, permit: () => 'same', keep }
    let starts = 0
    const Counted = () => {
      useEffect(() => void starts++, [])
      return h(Panel, { atOnce: send })
    }
    await show(h(StrictMode, null, h(Counted)))
    expect(starts, 'the effects ran twice').toBe(2)
    expect(keep).not.toHaveBeenCalled()
    expect(end).not.toHaveBeenCalled()
    expect(sending.current).toBe(send)
    await show(null)
    expect(keep).toHaveBeenCalledTimes(1)
  })

  describe.each([
    ['another account', { ...signedIn, accountId: 'b' }],
    ['another organization', { ...signedIn, orgId: 'org-2' }],
    ['a sign-out', signedOut],
  ])('with %s', (_case, status) => {
    it('goes when the panel was told before', async () => {
      await show(h(Panel))
      await act(async () => push(status))
      await show(null)
      expect(keep).not.toHaveBeenCalled()
    })

    it('goes when the panel is taken away in the same step', async () => {
      await show(h(Panel))
      await act(async () => {
        push(status)
        root.render(null)
      })
      expect(keep).not.toHaveBeenCalled()
    })
  })

  it('goes when another account comes right behind a refresh of the first', async () => {
    let refreshed: object | null = null
    function Window() {
      const [open, setOpen] = useState(true)
      const drawn = useRef((status: object | null) => {
        if (!status || status !== refreshed) return
        // drawn, and its effects did not run yet
        push({ ...signedIn, accountId: 'b' })
        setOpen(false)
      })
      return open ? h(Panel, { onDrawn: drawn.current }) : null
    }
    await show(h(Window))
    await act(async () => push((refreshed = { ...signedIn })))
    expect(tell, 'the panel is gone').toEqual([])
    expect(keep).not.toHaveBeenCalled()
  })

  it('is kept when the same person is named again in the same step', async () => {
    await show(h(Panel))
    await act(async () => {
      push(signedOut)
      push({ ...signedIn })
      root.render(null)
    })
    expect(keep).toHaveBeenCalledTimes(1)
  })

  it('of a UniWork document is kept when another organization is selected', async () => {
    api = { uniworkState: async () => ({ bound: true, orgId: 'org-1' }) }
    await show(h(Panel))
    await act(async () => {
      push({ ...signedIn, orgId: 'org-2' })
      root.render(null)
    })
    expect(keep).toHaveBeenCalledTimes(1)
  })

  it('of a page queue is left to its queue', async () => {
    await show(h(Panel, { queued: true }))
    await show(null)
    expect(keep).not.toHaveBeenCalled()
  })
})
