import { describe, expect, it } from 'vitest'
import { pageState, type PageFacts } from '../../../tools/uninote/renderer/page-state'

const clean: PageFacts = {
  held: true,
  closed: false,
  conflict: false,
  reading: false,
  dropped: false,
  unsaved: false,
  writing: false,
  failed: false,
  uploading: 0,
}
const flags = [
  'held',
  'closed',
  'conflict',
  'reading',
  'dropped',
  'unsaved',
  'writing',
  'failed',
] as const

/** every state there is */
const all: PageFacts[] = Array.from({ length: 2 ** (flags.length + 1) }, (_, n) => ({
  ...(Object.fromEntries(flags.map((flag, bit) => [flag, !!(n & (1 << bit))])) as Omit<
    PageFacts,
    'uploading'
  >),
  uploading: n & (1 << flags.length) ? 1 : 0,
}))

describe('what a page may do, and what it shows', () => {
  it.each<[string, Partial<PageFacts>, boolean, boolean, string]>([
    ['clean', {}, true, false, 'saved'],
    ['typed', { unsaved: true }, true, true, 'pending'],
    ['on the wire', { unsaved: true, writing: true }, true, false, 'saving'],
    ['not got through', { unsaved: true, failed: true }, true, true, 'failure'],
    ['a picture on its way', { unsaved: true, uploading: 1 }, true, false, 'pending'],
    ['no lock, clean', { held: false }, false, false, 'saved'],
    ['no lock, typed', { held: false, unsaved: true }, false, false, 'lock'],
    ['closed, typed', { closed: true, unsaved: true }, false, false, 'lock'],
    ['conflict', { conflict: true, unsaved: true }, false, false, 'conflict'],
    [
      'conflict without the lock',
      { conflict: true, held: false, unsaved: true },
      false,
      false,
      'conflict',
    ],
    ['read again', { reading: true, unsaved: true }, false, false, 'pending'],
    ['given up', { dropped: true, unsaved: true }, true, false, 'pending'],
  ])('%s', (_name, facts, mayType, mayWrite, status) => {
    expect(pageState({ ...clean, ...facts })).toEqual({ mayType, mayWrite, status })
  })

  it('writes only what may be typed, is unsaved and nobody holds back, in every state', () => {
    for (const f of all) {
      const { mayType, mayWrite, status } = pageState(f)
      expect(mayType).toBe(f.held && !f.closed && !f.conflict && !f.reading)
      expect(mayWrite).toBe(mayType && f.unsaved && !f.dropped && !f.writing && f.uploading === 0)
      // a conflict is shown whatever the lock does, and unsaved work is never called saved
      if (f.conflict) expect(status).toBe('conflict')
      if (f.unsaved) expect(status).not.toBe('saved')
    }
  })
})
