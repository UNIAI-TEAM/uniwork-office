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
    clean: async () => (calls.push('clean'), true),
    pending: async () => (calls.push('pending'), false),
    returnLease: async () => void calls.push('lease'),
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
    expect(calls).toEqual(['clean', 'pending', 'lease', 'discard l1', 'remove'])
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

    it('when the editor does not answer clean', () => notAsked({ clean: async () => false }))

    it('when the editor does not answer at all', () =>
      notAsked({ clean: async () => Promise.reject(new Error('gone')) }))

    it.each([
      ['another one', 'u2'],
      ['nobody', null],
    ])('when the account signed in is %s', async (_who, account) => {
      state.account = account
      await notAsked()
    })

    it('when the account changes while the editor is being asked', () =>
      notAsked({ clean: async () => ((state.account = 'u2'), true) }))

    it('when it is opened again while the lease goes back', async () => {
      await blanks.closed('d1', close({ returnLease: async () => void (state.elsewhere = true) }))
      expect(calls.filter((c) => c.startsWith('discard'))).toEqual([])
    })

    it('after the app forgot everything, as at sign-out', async () => {
      blanks.forget()
      await notAsked()
    })
  })
})
