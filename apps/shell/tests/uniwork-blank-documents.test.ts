// UNI-3062 point 9: which document a run may ask the server to discard. In doubt, it is kept.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BlankDocuments, type BlankClose } from '../src/main/uniwork-docs/blank-documents'

describe('a document made blank and left as it was', () => {
  let blanks: BlankDocuments
  let calls: string[]
  let state: { account: string | null; online: boolean; elsewhere: boolean }
  const close = (over: Partial<BlankClose> = {}): BlankClose => ({
    account: () => state.account,
    online: () => state.online,
    openElsewhere: () => state.elsewhere,
    pending: async () => (calls.push('pending'), false),
    returnLease: async () => (calls.push('lease'), true),
    discard: vi.fn(async (ids: string[]) => (calls.push('discard ' + ids.join(',')), true)),
    removeLocal: async () => void calls.push('remove'),
    ...over,
  })

  beforeEach(() => {
    blanks = new BlankDocuments()
    calls = []
    state = { account: 'u1', online: true, elsewhere: false }
    blanks.created('d1', 'u1')
  })

  it('is asked about in order: clean, the offline lease back, the command, then the copy', async () => {
    blanks.lockGranted('d1', 'l1')
    await blanks.closed('d1', close())
    expect(calls).toEqual(['pending', 'lease', 'pending', 'discard l1', 'remove'])
  })

  it('sends every edit lock this run got for it, a lost one and the one that replaced it', async () => {
    blanks.lockGranted('d1', 'l1')
    blanks.lockGranted('d1', 'l2')
    blanks.lockGranted('d1', 'l1')
    blanks.lockGranted('other', 'l9')
    await blanks.closed('d1', close())
    expect(calls).toContain('discard l1,l2')
  })

  it('is asked about once', async () => {
    await blanks.closed('d1', close())
    calls = []
    await blanks.closed('d1', close())
    expect(calls).toEqual([])
  })

  it('keeps the local copy when the server keeps the document', async () => {
    await blanks.closed('d1', close({ discard: async () => false }))
    expect(calls).not.toContain('remove')
  })

  it.each([
    ['the command fails', { discard: async () => Promise.reject(new Error('500')) }],
    ['the command answers something else', { discard: async () => 'yes' as never }],
    ['the lease cannot be given back', { returnLease: async () => Promise.reject(new Error('x')) }],
  ])('does nothing more when %s', async (_why, over) => {
    await expect(blanks.closed('d1', close(over))).resolves.toBeUndefined()
    expect(calls).not.toContain('remove')
    calls = []
    await blanks.closed('d1', close())
    expect(calls).toEqual([])
  })

  describe('is not asked about', () => {
    const notAsked = async (over: Partial<BlankClose> = {}, documentId = 'd1') => {
      await blanks.closed(documentId, close(over))
      expect(calls.filter((c) => c === 'lease' || c.startsWith('discard'))).toEqual([])
    }

    it('when this run did not make it', () => notAsked({}, 'd2'))

    it('when the editor ever reported a change', async () => {
      blanks.changed('d1')
      await notAsked()
    })

    it('when a save or a sync waits', () => notAsked({ pending: async () => true }))

    it('offline', async () => {
      state.online = false
      await notAsked()
    })

    it('when it is open in another window, and is once that one has gone too', async () => {
      state.elsewhere = true
      await notAsked()
      state.elsewhere = false
      await blanks.closed('d1', close())
      expect(calls).toContain('discard ')
    })

    it('when the lease is not confirmed back', async () => {
      await blanks.closed('d1', close({ returnLease: async () => false }))
      expect(calls.filter((c) => c.startsWith('discard'))).toEqual([])
    })

    it('when a save starts while the lease goes back', async () => {
      let busy = false
      await blanks.closed(
        'd1',
        close({ pending: async () => busy, returnLease: async () => ((busy = true), true) }),
      )
      expect(calls.filter((c) => c.startsWith('discard'))).toEqual([])
    })

    it('when somebody works on it while the lease goes back', async () => {
      await blanks.closed('d1', close({ returnLease: async () => (blanks.changed('d1'), true) }))
      expect(calls.filter((c) => c.startsWith('discard'))).toEqual([])
    })

    it.each([
      ['another one', 'u2'],
      ['nobody', null],
    ])('when the account signed in is %s', async (_who, account) => {
      state.account = account
      await notAsked()
    })

    it('when the account changes while the queue is being read', () =>
      notAsked({ pending: async () => ((state.account = 'u2'), false) }))

    it('when it is opened again while the lease goes back', async () => {
      await blanks.closed('d1', close({ returnLease: async () => (state.elsewhere = true) }))
      expect(calls.filter((c) => c.startsWith('discard'))).toEqual([])
    })

    it('after the app forgot everything, as at sign-out', async () => {
      blanks.forget()
      await notAsked()
    })
  })

  describe('is being left, and an opening comes', () => {
    /** a promise the test settles when it likes */
    const held = <T>() => {
      let release!: (value: T) => void
      const wait = new Promise<T>((resolve) => (release = resolve))
      return { wait, release }
    }
    const tick = () => new Promise((resolve) => setImmediate(resolve))

    it('before the command left: the command is called off, and it is asked again later', async () => {
      const lease = held<boolean>()
      const leaving = blanks.closed('d1', close({ returnLease: () => lease.wait }))
      await tick()
      const opened = vi.fn(async () => 'view')
      await expect(blanks.whileOpening('d1', opened)).resolves.toBe('view')
      lease.release(true)
      await leaving
      expect(calls.filter((c) => c.startsWith('discard'))).toEqual([])
      await blanks.closed('d1', close())
      expect(calls).toContain('discard ')
    })

    it('while the command is out: the opening waits for the answer and the cleaning', async () => {
      const answer = held<boolean>()
      const leaving = blanks.closed('d1', close({ discard: () => answer.wait }))
      await tick()
      const order: string[] = []
      const opening = blanks.whileOpening('d1', async () => void order.push('open ' + calls.at(-1)))
      await tick()
      expect(order).toEqual([])
      answer.release(true)
      await Promise.all([leaving, opening])
      expect(order).toEqual(['open remove'])
    })

    it('keeps a document that is still on its way to the screen', async () => {
      const view = held<void>()
      const opening = blanks.whileOpening('d1', () => view.wait)
      await blanks.closed('d1', close())
      expect(calls).toEqual([])
      view.release()
      await opening
      await blanks.closed('d1', close())
      expect(calls).toContain('discard ')
    })

    it('one document opening does not hold another back', async () => {
      const answer = held<boolean>()
      const leaving = blanks.closed('d1', close({ discard: () => answer.wait }))
      await tick()
      await expect(blanks.whileOpening('d2', async () => 'view')).resolves.toBe('view')
      answer.release(false)
      await leaving
    })
  })
})
