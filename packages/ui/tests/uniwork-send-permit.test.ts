// What a permission to send was given for, asked again as the run is about to start.
import { describe, expect, it } from 'vitest'
import { createUniworkSendGate } from '../src/ai-uniwork-composer/send-gate'

const given = { account: 'acct-1', org: 'org-1', path: '/a.file' }

function permitThen(now: Partial<typeof given>, before: Partial<typeof given> = {}): string {
  const gate = createUniworkSendGate()
  gate.setPanelBlocked(false, { ...given, ...before })
  const check = gate.permit()
  gate.setPanelBlocked(false, { ...given, ...before, ...now })
  return check()
}

describe('a permission to send', () => {
  it('holds while nothing changes', () => {
    expect(permitThen({})).toBe('same')
  })

  it('ends with another organization, another file or a sign-out', () => {
    expect(permitThen({ org: 'org-2' })).toBe('changed')
    expect(permitThen({ path: '/b.file' })).toBe('changed')
    expect(permitThen({ path: '' })).toBe('changed')
    expect(permitThen({ account: '', org: '' })).toBe('changed')
  })

  it('is another person’s when another account signed in', () => {
    expect(permitThen({ account: 'acct-2', org: 'org-2' })).toBe('stranger')
  })

  it('does not end because something became known, or an organization is being asked again', () => {
    expect(permitThen({ path: '/a.file' }, { path: '' })).toBe('same')
    expect(permitThen({ org: 'org-1' }, { org: '' })).toBe('same')
    expect(permitThen({ org: '' })).toBe('same')
  })

  it('waits while it is unsettled, and is then for what was known before', () => {
    const gate = createUniworkSendGate()
    const unsettled = { account: '', org: '', path: given.path, unsettled: true }
    gate.setPanelBlocked(false, given)
    const before = gate.permit()
    gate.setPanelBlocked(true, unsettled)
    const meanwhile = gate.permit()
    expect([before(), meanwhile()]).toEqual(['unsettled', 'unsettled'])
    gate.setPanelBlocked(false, given)
    expect([before(), meanwhile()]).toEqual(['same', 'same'])
    gate.setPanelBlocked(false, { ...given, org: 'org-2' })
    expect([before(), meanwhile()]).toEqual(['changed', 'changed'])
  })

  it('goes along with what a queued message starts', () => {
    const gate = createUniworkSendGate()
    gate.setPanelBlocked(false, given)
    const entered = gate.permit()
    gate.setPanelBlocked(false, { ...given, org: 'org-2' })
    expect(gate.under(entered, () => gate.permit()())).toBe('changed')
    expect(gate.permit()()).toBe('same')
  })

  it('has nothing to compare in a panel that never said what it shows', () => {
    const gate = createUniworkSendGate()
    gate.setPanelBlocked(false)
    expect(gate.permit()()).toBe('same')
  })
})
