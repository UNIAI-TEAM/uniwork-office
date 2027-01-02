// @vitest-environment jsdom
// The line of handed-over questions: the window puts them in, a panel mounted later takes them.
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  discardHanded,
  handedForPath,
  leaveHanded,
  useHandedFor,
  useHandedLine,
  useHandedQuestion,
  type HandedDocument,
  type HandedQuestions,
} from '../src/use-handed-question'

beforeAll(() => vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true))
afterAll(() => vi.unstubAllGlobals())

interface Preset {
  readonly text: string
  readonly nonce: number
}

const notice = {
  known: true,
  subject: { account: '', org: '', path: '' },
  disclosure: {
    ackKey: { account: '', org: '' },
    variant: 'local' as const,
    orgName: undefined,
    waiting: false,
  },
}

function mountWindow() {
  const taken: string[] = []
  let hand: (preset: Preset | null) => void
  let kept: { current: HandedQuestions<Preset> }
  function Panel(props: { preset: Preset | null; line: { current: HandedQuestions<Preset> } }) {
    useHandedQuestion({
      question: props.preset,
      store: props.line,
      notice,
      take: (preset, { held, mayRun }) =>
        taken.push(`${mayRun ? '' : held ? 'below: ' : 'box: '}${preset.text}`),
    })
    return null
  }
  function Window({ panel, shown }: { panel: boolean; shown: HandedDocument }) {
    const [preset, setPreset, line] = useHandedLine<Preset>()
    useHandedFor(line, shown)
    hand = setPreset
    kept = line
    return panel ? createElement(Panel, { preset, line }) : null
  }
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  const show = (panel: boolean, shown: HandedDocument = {}) =>
    act(async () => root.render(createElement(Window, { panel, shown })))
  return {
    taken,
    show,
    line: () => kept.current,
    hand: (preset: Preset | null) => act(async () => hand(preset)),
    unmount: () => {
      act(() => root.unmount())
      container.remove()
    },
  }
}

describe('the line of handed-over questions', () => {
  it('keeps both of two handed over before the panel is there', async () => {
    const shown = mountWindow()
    await shown.show(false)
    await shown.hand({ text: 'one', nonce: 1 })
    await shown.hand({ text: 'two', nonce: 2 })
    await shown.show(true)
    expect(shown.taken).toEqual(['one', 'two'])
    shown.unmount()
  })

  it('does not take a number that starts again for the old one', async () => {
    const shown = mountWindow()
    await shown.show(true)
    await shown.hand({ text: 'one', nonce: 1 })
    await shown.hand(null)
    await shown.hand({ text: 'two', nonce: 1 })
    expect(shown.taken).toEqual(['one', 'two'])
    shown.unmount()
  })

  it('takes each only once when the panel is mounted again', async () => {
    const shown = mountWindow()
    await shown.show(true)
    await shown.hand({ text: 'one', nonce: 1 })
    await shown.show(false)
    await shown.show(true)
    expect(shown.taken).toEqual(['one'])
    shown.unmount()
  })

  it('discards one and keeps the others', async () => {
    const shown = mountWindow()
    await shown.show(false)
    const one = { text: 'one', nonce: 1 }
    await shown.hand(one)
    await shown.hand({ text: 'two', nonce: 2 })
    discardHanded(shown.line(), one)
    await shown.show(true)
    expect(shown.taken).toEqual(['two'])
    shown.unmount()
  })

  it.each([
    ['/a', ['one']],
    ['/b', []],
  ])('one for /a that is not shown yet, when %s is: %j', async (path, taken) => {
    const shown = mountWindow()
    await shown.show(false)
    const one = { text: 'one', nonce: 1 }
    await shown.hand(one)
    handedForPath(shown.line(), one, '/a')
    await shown.show(false)
    await shown.show(true, { path, instance: 1 })
    expect(shown.taken).toEqual(taken)
    shown.unmount()
  })

  it.each([
    ['saved under its path', { path: '/a', instance: 1 }, { path: '/a', instance: 2 }, ['one']],
    ['a new one saved', { instance: 1 }, { path: '/a', instance: 1 }, ['one']],
    ['another new one', { instance: 1 }, { instance: 2 }, []],
    ['a new one after a file', { path: '/a', instance: 1 }, { instance: 2 }, []],
  ])('knows the document again: %s', async (_case, was, now, taken) => {
    const shown = mountWindow()
    await shown.show(false, was)
    await shown.hand({ text: 'one', nonce: 1 })
    await shown.show(true, now)
    expect(shown.taken).toEqual(taken)
    shown.unmount()
  })

  /** what the shell says at first, and then */
  function cloud(first: object): (status: object) => Promise<void> {
    let tell!: (status: object) => void
    vi.stubGlobal('uniworkCloudStatus', {
      get: async () => first,
      onChange: (handler: typeof tell) => {
        tell = handler
        return () => {}
      },
    })
    return (status) => act(async () => tell(status))
  }
  const inOrg = (orgId: string) => ({ signedIn: true, accountId: 'acct-1', orgId })
  const nobody = { signedIn: false, accountId: null, orgId: null }

  it('goes below the draft when the shell says that nobody is known yet', async () => {
    cloud(nobody)
    const shown = mountWindow()
    await shown.show(true)
    await shown.hand({ text: 'one', nonce: 1 })
    expect(shown.taken).toEqual(['below: one'])
    shown.unmount()
    vi.stubGlobal('uniworkCloudStatus', undefined)
  })

  it.each([
    ['another organization was shown meanwhile', [inOrg('org-2'), inOrg('org-1')], ['below: one']],
    ['nobody was known for a moment', [nobody, inOrg('org-1')], ['one']],
  ])('back in its organization after %s: %j', async (_case, statuses, taken) => {
    const tell = cloud(inOrg('org-1'))
    const shown = mountWindow()
    await shown.show(false)
    await shown.hand({ text: 'one', nonce: 1 })
    for (const status of statuses) await tell(status)
    await shown.show(true)
    expect(shown.taken).toEqual(taken)
    shown.unmount()
    vi.stubGlobal('uniworkCloudStatus', undefined)
  })

  it('goes with the conversation of its organization, and one for the next stays', async () => {
    const tell = cloud(inOrg('org-1'))
    const shown = mountWindow()
    await shown.show(false)
    await shown.hand({ text: 'for A', nonce: 1 })
    await tell(inOrg('org-2'))
    await shown.hand({ text: 'for B', nonce: 2 })
    leaveHanded(shown.line(), true)
    await shown.show(true)
    expect(shown.taken).toEqual(['for B'])
    shown.unmount()
    vi.stubGlobal('uniworkCloudStatus', undefined)
  })

  it('goes into the box when nobody comes back in ten seconds', async () => {
    let tell!: (status: object) => void
    const signedIn = { signedIn: true, accountId: 'acct-1', orgId: 'org-1' }
    vi.stubGlobal('uniworkCloudStatus', {
      get: async () => signedIn,
      onChange: (handler: typeof tell) => {
        tell = handler
        return () => {}
      },
    })
    const shown = mountWindow()
    await shown.show(true)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      await act(async () => tell({ signedIn: false, accountId: null, orgId: null }))
      await shown.hand({ text: 'one', nonce: 1 })
      await act(async () => vi.advanceTimersByTimeAsync(9_900))
      expect(shown.taken).toEqual([])
      await act(async () => vi.advanceTimersByTimeAsync(200))
      expect(shown.taken).toEqual(['below: one'])
    } finally {
      vi.useRealTimers()
      shown.unmount()
      vi.stubGlobal('uniworkCloudStatus', undefined)
    }
  })

  it('empties with the preset', async () => {
    const shown = mountWindow()
    await shown.show(false)
    await shown.hand({ text: 'one', nonce: 1 })
    await shown.hand(null)
    await shown.show(true)
    expect(shown.taken).toEqual([])
    shown.unmount()
  })
})
