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
    discard: vi.fn(async (ids: string[], go: () => boolean) => {
      if (!go()) return false
      calls.push('discard ' + ids.join(','))
      return true
    }),
    discarded: (openAgain) => void calls.push('told ' + openAgain),
    ...over,
  })

  beforeEach(() => {
    blanks = new BlankDocuments()
    calls = []
    state = { account: 'u1', online: true, elsewhere: false }
    blanks.created('d1', 'u1')
  })

  it('is asked about in order: the queue, the command, then the app is told', async () => {
    blanks.lockGranted('d1', 'l1')
    await blanks.closed('d1', close())
    expect(calls).toEqual(['pending', 'discard l1', 'told false'])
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

  it('tells the app nothing when the server keeps the document', async () => {
    await blanks.closed('d1', close({ discard: async () => false }))
    expect(calls).toEqual(['pending'])
  })

  it.each([
    ['the command fails', { discard: async () => Promise.reject(new Error('500')) }],
    ['the command answers something else', { discard: async () => 'yes' as never }],
    ['the queue cannot be asked', { pending: async () => Promise.reject(new Error('x')) }],
  ])('does nothing more when %s', async (_why, over) => {
    await expect(blanks.closed('d1', close(over))).resolves.toBeUndefined()
    expect(calls.filter((c) => c.startsWith('told'))).toEqual([])
    calls = []
    await blanks.closed('d1', close())
    expect(calls).toEqual([])
  })

  describe('is not asked about', () => {
    const notAsked = async (over: Partial<BlankClose> = {}, documentId = 'd1') => {
      await blanks.closed(documentId, close(over))
      expect(calls.filter((c) => c.startsWith('discard'))).toEqual([])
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

    it.each([
      ['another one', 'u2'],
      ['nobody', null],
    ])('when the account signed in is %s', async (_who, account) => {
      state.account = account
      await notAsked()
    })

    it('when the account changes while the queue is being read', () =>
      notAsked({ pending: async () => ((state.account = 'u2'), false) }))

    it.each([
      ['somebody works on it', () => blanks.changed('d1')],
      ['another account signs in', () => (state.account = 'u2')],
      ['nobody is signed in', () => (state.account = null)],
      ['the network goes', () => (state.online = false)],
      ['it is shown somewhere else', () => (state.elsewhere = true)],
    ])('when %s while the sign-in is renewed', async (_why, happens) => {
      await blanks.closed(
        'd1',
        close({
          discard: async (_ids, go) => {
            happens()
            if (!go()) return false
            calls.push('discard')
            return true
          },
        }),
      )
      expect(calls).toEqual(['pending'])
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
      const renewal = held<void>()
      const leaving = blanks.closed(
        'd1',
        close({
          discard: async (_ids, go) => {
            await renewal.wait
            if (!go()) return false
            calls.push('discard')
            return true
          },
        }),
      )
      await tick()
      const opened = vi.fn(async () => 'view')
      await expect(blanks.whileOpening('d1', opened)).resolves.toBe('view')
      renewal.release()
      await leaving
      expect(calls.filter((c) => c.startsWith('discard'))).toEqual([])
      await blanks.closed('d1', close())
      expect(calls).toContain('discard ')
    })

    it('while the command is out: the opening waits for the answer, and the app is told', async () => {
      const answer = held<boolean>()
      const leaving = blanks.closed('d1', close({ discard: (_ids, go) => (go(), answer.wait) }))
      await tick()
      const order: string[] = []
      const opening = blanks.whileOpening('d1', async () => void order.push('open ' + calls.at(-1)))
      await tick()
      expect(order).toEqual([])
      answer.release(true)
      await Promise.all([leaving, opening])
      // open again by then: the app leaves it in its lists
      expect(order).toEqual(['open told true'])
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
      const leaving = blanks.closed('d1', close({ discard: (_ids, go) => (go(), answer.wait) }))
      await tick()
      await expect(blanks.whileOpening('d2', async () => 'view')).resolves.toBe('view')
      answer.release(false)
      await leaving
    })
  })
})
