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

  it('ends with another organization or another file', () => {
    expect(permitThen({ org: 'org-2' })).toBe('changed')
    expect(permitThen({ path: '/b.file' })).toBe('changed')
    expect(permitThen({ path: '' })).toBe('changed')
  })

  it('is another person’s when another account signed in', () => {
    expect(permitThen({ account: 'acct-2', org: 'org-2' })).toBe('stranger')
  })

  it('does not end because something became known, or an organization is being asked again', () => {
    expect(permitThen({ path: '/a.file' }, { path: '' })).toBe('same')
    expect(permitThen({ org: 'org-1' }, { org: '' })).toBe('same')
    expect(permitThen({ org: '' })).toBe('same')
  })

  it('waits while nobody is known, and is then for what was known before', () => {
    const gate = createUniworkSendGate()
    gate.setPanelBlocked(false, given)
    const before = gate.permit()
    gate.setPanelBlocked(true, { ...given, account: '', org: '' })
    const meanwhile = gate.permit()
    expect([before(), meanwhile()]).toEqual(['unsettled', 'unsettled'])
    gate.setPanelBlocked(false, given)
    expect([before(), meanwhile()]).toEqual(['same', 'same'])
    gate.setPanelBlocked(false, { ...given, org: 'org-2' })
    expect([before(), meanwhile()]).toEqual(['changed', 'changed'])
  })

  it('is for the file shown at the press, also while nobody is known', () => {
    const gate = createUniworkSendGate()
    gate.setPanelBlocked(false, given)
    gate.setPanelBlocked(true, { account: '', org: '', path: '/b.file' })
    const pressed = gate.permit()
    gate.setPanelBlocked(false, given)
    expect(pressed()).toBe('changed')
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

describe('the conversation of a panel', () => {
  const askedFor = { account: 'acct-1', org: 'org-1' }
  function panel() {
    const gate = createUniworkSendGate()
    const left: string[] = []
    return {
      chat: gate.conversation,
      left,
      show: (now: Partial<typeof given> = {}) => gate.setPanelBlocked(false, { ...given, ...now }),
      begin: () => gate.conversation.begin(() => left.push('left')),
    }
  }

  it('is left right before the first turn for another organization, and only then', () => {
    const { chat, left, show, begin } = panel()
    show()
    begin()
    show({ org: '' })
    begin()
    show({ account: '', org: '' })
    expect(chat.elsewhere()).toBe(false)
    begin()
    expect(left).toEqual([])
    show({ org: 'org-2' })
    expect([chat.elsewhere(), left.length]).toEqual([true, 0])
    begin()
    expect([chat.elsewhere(), left.length]).toEqual([false, 1])
    show()
    expect(chat.elsewhere()).toBe(true)
  })

  it('is of whom its first turn was for, and of nobody before one started', () => {
    const { chat, show, begin } = panel()
    show()
    expect(chat.sign('user')).toEqual({ askedFor })
    show({ org: 'org-2' })
    expect(chat.elsewhere()).toBe(false)
    show()
    begin()
    show({ org: 'org-2' })
    expect(chat.elsewhere()).toBe(true)
  })

  it('signs an answer for who asked, although another organization is shown by then', () => {
    const { chat, show, begin } = panel()
    show()
    begin()
    show({ org: 'org-2' })
    expect(chat.sign('assistant')).toEqual({ askedFor })
  })

  it('starts anew after New chat with nothing to leave', () => {
    const { chat, left, show, begin } = panel()
    show()
    begin()
    chat.forget()
    show({ org: 'org-2' })
    begin()
    expect(left).toEqual([])
  })

  it('gives back no saved message of another one than the question already asked', () => {
    const { chat, show, begin } = panel()
    show({ org: 'org-2' })
    begin()
    expect(chat.restored([{ askedFor }])).toEqual([])
    expect(chat.elsewhere()).toBe(false)
  })
})
