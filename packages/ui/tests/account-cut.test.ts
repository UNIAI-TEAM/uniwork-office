// @vitest-environment jsdom
import { act, createElement as h } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearSentText, useAccountCut, withoutSentFiles } from '../src'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

type Status = { accountId: string | null } | null

describe('the cut at an account change', () => {
  let root: Root
  let push: (status: Status) => void
  let answer: (status: Status) => void
  let cut = 0
  const onCut = vi.fn()

  function Probe() {
    cut = useAccountCut(onCut)
    return null
  }
  const pushed = async (accountId: string | null) => {
    await act(async () => push({ accountId }))
  }
  const read = async (accountId: string) => {
    await act(async () => {
      answer({ accountId })
      await Promise.resolve()
    })
  }

  beforeEach(async () => {
    cut = 0
    onCut.mockClear()
    const first = new Promise<Status>((resolve) => (answer = resolve))
    ;(window as unknown as { uniworkCloudStatus?: unknown }).uniworkCloudStatus = {
      get: () => first,
      onChange: (handler: (status: Status) => void) => {
        push = handler
        return () => undefined
      },
    }
    root = createRoot(document.createElement('div'))
    await act(async () => root.render(h(Probe)))
  })
  afterEach(async () => {
    await act(async () => root.unmount())
    delete (window as unknown as { uniworkCloudStatus?: unknown }).uniworkCloudStatus
  })

  it('counts once for another account, and tells its owner', async () => {
    await read('a')
    await pushed('b')
    expect(cut).toBe(1)
    expect(onCut).toHaveBeenCalledTimes(1)
  })

  it('a push that names no account is not newer than a slow first read', async () => {
    await pushed(null)
    await read('a')
    await pushed('b')
    expect(cut).toBe(1)
  })

  it('a sign-out and the same account again cut nothing', async () => {
    await read('a')
    await pushed(null)
    await pushed('a')
    expect(cut).toBe(0)
  })

  it('a push that names an account is newer than the read', async () => {
    await pushed('b')
    await read('a')
    await pushed('b')
    expect(cut).toBe(0)
  })
})

describe('the box after a send from it', () => {
  it('is emptied while it still holds what was sent', () => {
    expect(clearSentText('hello')('  hello ')).toBe('')
  })

  it('keeps words typed since', () => {
    expect(clearSentText('hello')('hello and more')).toBe('hello and more')
  })
})

describe('the files after a send from the box', () => {
  it('keeps those that did not go with the message', () => {
    const draft = [{ path: '/a' }, { path: '/b' }]
    expect(withoutSentFiles([{ path: '/a' }])(draft)).toEqual([{ path: '/b' }])
    expect(withoutSentFiles([])(draft)).toEqual(draft)
  })
})
