// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import type { RenderSlide } from '@genoffice/pptx-render'
import {
  createBroadcastRecovery,
  mergeSlideReply,
  tryMergeSlideUpdate,
} from '../src/shared/slide-update'

const slide = (partPath: string, name = '') => ({ partPath, name }) as unknown as RenderSlide
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
const tick = async () => {
  await Promise.resolve()
  await Promise.resolve()
}

describe('shared-session mutation replies', () => {
  it('preserves a complete current deck and coalesces missing-slide reply recovery', async () => {
    let current = [slide('first')]
    const original = current
    const fetch = deferred<RenderSlide[]>()
    const load = vi.fn(() => fetch.promise)
    const recovery = createBroadcastRecovery(load, (all) => {
      current = all
    })
    const update = { slides: [slide('first', 'edited')], order: ['first', 'other-window'] }
    expect(tryMergeSlideUpdate(current, update)).toBeNull()
    current = mergeSlideReply(current, update, recovery)
    current = mergeSlideReply(current, update, recovery)
    expect(current).toBe(original)
    await tick()
    expect(load).toHaveBeenCalledOnce()
    const latest = [slide('first', 'edited'), slide('other-window')]
    fetch.resolve(latest)
    await tick()
    expect(current).toBe(latest)
  })
  it('a successful reply invalidates an older refresh and the next fetch supplies the current deck', async () => {
    let current = [slide('first')]
    const old = deferred<RenderSlide[]>(),
      fresh = deferred<RenderSlide[]>()
    const load = vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise)
    const recovery = createBroadcastRecovery(load, (all) => {
      current = all
    })
    current = mergeSlideReply(current, { slides: [], order: ['first', 'second'] }, recovery)
    await tick()
    const edited = slide('first', 'newer edit')
    current = mergeSlideReply(current, { slides: [edited], order: ['first'] }, recovery)
    old.resolve([slide('first', 'stale')])
    await tick()
    expect(current).toEqual([edited])
    expect(load).toHaveBeenCalledTimes(2)
    const latest = [edited, slide('second')]
    fresh.resolve(latest)
    await tick()
    expect(current).toBe(latest)
  })
  it('replacement invalidates reply recovery before its queued fetch starts', async () => {
    const load = vi.fn(async () => [slide('old')])
    const recovery = createBroadcastRecovery(load, vi.fn())
    mergeSlideReply([slide('first')], { slides: [], order: ['missing'] }, recovery)
    recovery.invalidate()
    await tick()
    expect(load).not.toHaveBeenCalled()
  })
})
