/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useChatRunQueue, type ChatRunEnding, type ChatRunQueue } from '../src/chat-run-queue'

let host: HTMLDivElement
let root: ReturnType<typeof createRoot>
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.restoreAllMocks()
})

interface ProbeProps {
  busy: boolean
  submit: (text: string, meta: string | undefined) => boolean
  resetKey?: string | number
  scope?: string
  ending?: () => ChatRunEnding
}

let latest: ChatRunQueue<string | undefined>
/** mounts the hook through a probe component so busy/submit are drivable per render */
function Probe(props: ProbeProps) {
  latest = useChatRunQueue<string | undefined>({
    busy: props.busy,
    submit: props.submit,
    resetKey: props.resetKey,
    scope: props.scope,
    unnamedScope: '',
    ending: props.ending,
  })
  return null
}

function render(props: ProbeProps) {
  act(() => root.render(createElement(Probe, props)))
}

it('queues a draft while busy and pumps it when the run settles', () => {
  const submitted: string[] = []
  render({
    busy: true,
    submit: (text) => {
      submitted.push(text)
      return true
    },
  })
  act(() => latest.enqueue('first', undefined))
  expect(latest.queued.map((m) => m.text)).toEqual(['first'])
  // the run settles: the pump starts the queued message and drops it from the strip
  render({
    busy: false,
    submit: (text) => {
      submitted.push(text)
      return true
    },
  })
  expect(submitted).toEqual(['first'])
  expect(latest.queued).toHaveLength(0)
})

it('pumps the queue in order across consecutive settles and passes the meta through', () => {
  const seen: Array<[string, string | undefined]> = []
  let busy = true
  const renderAt = () =>
    render({
      busy,
      submit: (text, meta) => {
        seen.push([text, meta])
        return true
      },
    })
  renderAt()
  act(() => {
    latest.enqueue('a', 'meta-a')
    latest.enqueue('b', undefined)
  })
  expect(latest.queued.map((m) => [m.text, m.meta])).toEqual([
    ['a', 'meta-a'],
    ['b', undefined],
  ])
  // two run cycles: each settle pumps exactly one queued message
  for (let i = 0; i < 2; i++) {
    busy = false
    renderAt()
    busy = true
    renderAt()
  }
  expect(seen).toEqual([
    ['a', 'meta-a'],
    ['b', undefined],
  ])
  expect(latest.queued).toHaveLength(0)
})

it('submits straight away when enqueue lands on an idle panel', () => {
  const submitted: string[] = []
  render({
    busy: false,
    submit: (text) => {
      submitted.push(text)
      return true
    },
  })
  act(() => latest.enqueue('now', undefined))
  expect(submitted).toEqual(['now'])
  expect(latest.queued).toHaveLength(0)
})

it('keeps the message queued when submit refuses, then retries it', () => {
  vi.useFakeTimers()
  try {
    let accept = false
    const submitted: string[] = []
    let busy = true
    const renderAt = () =>
      render({
        busy,
        submit: (text) => {
          if (!accept) return false
          submitted.push(text)
          return true
        },
      })
    renderAt()
    act(() => latest.enqueue('patient', undefined))
    // settle with submit refusing: the message stays queued for the retry net
    busy = false
    renderAt()
    expect(submitted).toEqual([])
    expect(latest.queued).toHaveLength(1)
    act(() => {
      vi.advanceTimersByTime(900)
    })
    expect(submitted).toEqual([])
    accept = true
    act(() => {
      vi.advanceTimersByTime(900)
    })
    expect(submitted).toEqual(['patient'])
    expect(latest.queued).toHaveLength(0)
  } finally {
    vi.useRealTimers()
  }
})

it('edits, removes, and clears queued messages', () => {
  render({ busy: true, submit: () => true })
  act(() => {
    latest.enqueue('one', undefined)
    latest.enqueue('two', undefined)
  })
  act(() => latest.update('q1', 'one!'))
  expect(latest.queued.map((m) => m.text)).toEqual(['one!', 'two'])
  // empty edits are ignored, not destructive
  act(() => latest.update('q1', '   '))
  expect(latest.queued[0]!.text).toBe('one!')
  act(() => latest.remove('q1'))
  expect(latest.queued.map((m) => m.text)).toEqual(['two'])
  act(() => latest.clear())
  expect(latest.queued).toHaveLength(0)
})

it('holds several queued messages while paused and runs them once resumed', () => {
  const submitted: string[] = []
  let busy = true
  const renderAt = () =>
    render({
      busy,
      submit: (text) => {
        submitted.push(text)
        return true
      },
    })
  renderAt()
  act(() => {
    latest.enqueue('first', undefined)
    latest.enqueue('second', undefined)
  })
  expect(latest.queued.map((m) => m.text)).toEqual(['first', 'second'])
  act(() => latest.setPaused(true))
  expect(latest.paused).toBe(true)
  // the run in flight settles: a paused queue does not start the next one
  busy = false
  renderAt()
  expect(submitted).toEqual([])
  expect(latest.queued).toHaveLength(2)
  // resuming opens the gate and the panel is idle, so the head starts at once
  act(() => latest.setPaused(false))
  expect(submitted).toEqual(['first'])
  expect(latest.queued.map((m) => m.text)).toEqual(['second'])
})

it('never starts a message while paused, not even after an edit or a retry tick', () => {
  vi.useFakeTimers()
  try {
    const submitted: string[] = []
    render({
      busy: false,
      submit: (text) => {
        submitted.push(text)
        return true
      },
    })
    // pause first: on an idle panel, enqueueing would start the message at once
    act(() => latest.setPaused(true))
    act(() => {
      latest.enqueue('one', undefined)
      latest.enqueue('two', undefined)
    })
    expect(latest.queued).toHaveLength(2)
    // the retry net is down while paused: no timer can slip a message out
    act(() => {
      vi.advanceTimersByTime(2000)
    })
    expect(submitted).toEqual([])
    // editing one queued message must not set the other off
    act(() => latest.update('q2', 'two!'))
    act(() => {
      vi.advanceTimersByTime(2000)
    })
    expect(submitted).toEqual([])
    expect(latest.queued.map((m) => m.text)).toEqual(['one', 'two!'])
    act(() => latest.togglePaused())
    expect(submitted).toEqual(['one'])
    expect(latest.queued.map((m) => m.text)).toEqual(['two!'])
  } finally {
    vi.useRealTimers()
  }
})

it('reorders queued messages and clamps out-of-range targets', () => {
  render({ busy: true, submit: () => true })
  act(() => {
    latest.enqueue('one', undefined)
    latest.enqueue('two', undefined)
    latest.enqueue('three', undefined)
  })
  act(() => latest.move('q3', 0))
  expect(latest.queued.map((m) => m.text)).toEqual(['three', 'one', 'two'])
  act(() => latest.move('q3', 2))
  expect(latest.queued.map((m) => m.text)).toEqual(['one', 'two', 'three'])
  // clamping keeps the message in the queue instead of dropping it
  act(() => latest.move('q1', 99))
  expect(latest.queued.map((m) => m.text)).toEqual(['two', 'three', 'one'])
  act(() => latest.move('q1', -5))
  expect(latest.queued.map((m) => m.text)).toEqual(['one', 'two', 'three'])
  // unknown ids are a no-op
  act(() => latest.move('nope', 0))
  expect(latest.queued.map((m) => m.text)).toEqual(['one', 'two', 'three'])
})

it('keeps the meta with the message when it is moved', () => {
  render({ busy: true, submit: () => true })
  act(() => {
    latest.enqueue('first', 'meta-1')
    latest.enqueue('second', 'meta-2')
  })
  act(() => latest.move('q2', 0))
  expect(latest.queued.map((m) => [m.text, m.meta])).toEqual([
    ['second', 'meta-2'],
    ['first', 'meta-1'],
  ])
})

it('wipes the queue when the reset key changes', () => {
  render({ busy: true, submit: () => true, resetKey: 'doc-1' })
  act(() => {
    latest.enqueue('stale', undefined)
  })
  render({ busy: true, submit: () => true, resetKey: 'doc-2' })
  expect(latest.queued).toHaveLength(0)
})

it('ignores blank drafts', () => {
  render({ busy: true, submit: () => true })
  act(() => latest.enqueue('   ', undefined))
  expect(latest.queued).toHaveLength(0)
})

it('a Stop holds the queue: the settle does not start the next message until resumed', () => {
  const submitted: string[] = []
  const submit = (text: string) => {
    submitted.push(text)
    return true
  }
  render({ busy: true, submit })
  act(() => latest.enqueue('next', undefined))
  // the user stops the run in flight; the panel calls hold() before cancelling
  act(() => latest.hold())
  expect(latest.paused).toBe(true)
  render({ busy: false, submit })
  expect(submitted).toEqual([])
  expect(latest.queued.map((m) => m.text)).toEqual(['next'])
  act(() => latest.setPaused(false))
  expect(submitted).toEqual(['next'])
})

it('a Stop with nothing queued does not close the gate, and an emptied queue reopens it', () => {
  const submit = () => true
  render({ busy: true, submit })
  act(() => latest.hold())
  expect(latest.paused).toBe(false)
  act(() => latest.enqueue('a', undefined))
  act(() => latest.hold())
  expect(latest.paused).toBe(true)
  act(() => latest.clear())
  expect(latest.paused).toBe(false)
})

/** a panel with conversations, whose runs end as told; `sent` is what was submitted */
function panel() {
  const sent: string[] = []
  let props: ProbeProps = { busy: true, scope: 'c1', submit: () => true }
  const set = (next: Partial<ProbeProps>) => {
    props = { ...props, ...next }
    render(props)
  }
  set({
    submit: (text) => {
      sent.push(text)
      return true
    },
  })
  const queue = (...texts: string[]) =>
    act(() => texts.forEach((t) => latest.enqueue(t, undefined)))
  const texts = () => latest.queued.map((m) => m.text)
  return { sent, set, queue, texts }
}

it('keeps a queue with its conversation: never sent into another, held when come back to', () => {
  const p = panel()
  p.queue('one')
  // another conversation is opened: the panel drops the run in the same commit
  p.set({ scope: 'c2', busy: false })
  expect(p.texts()).toEqual([])
  expect(p.sent).toEqual([])
  p.set({ scope: 'c1' })
  expect(p.texts()).toEqual(['one'])
  expect(latest.paused).toBe(true)
  expect(p.sent).toEqual([])
  act(() => latest.setPaused(false))
  expect(p.sent).toEqual(['one'])
})

it('follows a new chat to the id its first answer gives it', () => {
  const p = panel()
  p.set({ scope: '' })
  p.queue('one')
  p.set({ scope: 'c9' })
  expect(p.texts()).toEqual(['one'])
  expect(latest.paused).toBe(false)
  p.set({ busy: false })
  expect(p.sent).toEqual(['one'])
})

it('holds when the run ends with something waiting for the person', () => {
  const p = panel()
  p.set({ ending: () => 'card' })
  p.queue('one')
  p.set({ busy: false })
  expect(p.sent).toEqual([])
  expect(latest.paused).toBe(true)
})

it('takes back a message the run was refused for, and its retry sends that one', () => {
  const p = panel()
  p.queue('one', 'two')
  p.set({ busy: false })
  p.set({ busy: true, ending: () => 'refused' })
  p.set({ busy: false })
  expect(p.sent).toEqual(['one'])
  expect(p.texts()).toEqual(['one', 'two'])
  expect(latest.paused).toBe(true)
  act(() => expect(latest.retry('two')).toBe(false))
  act(() => expect(latest.retry('one')).toBe(true))
  expect(p.sent).toEqual(['one', 'one'])
  expect(p.texts()).toEqual(['two'])
})

it('send now waits for the stopped run to end, then sends that one and no other', () => {
  const p = panel()
  p.set({ ending: () => 'card' })
  p.queue('one', 'two')
  act(() => latest.sendNow('q2'))
  expect(p.sent).toEqual([])
  p.set({ busy: false })
  expect(p.sent).toEqual(['two'])
  expect(p.texts()).toEqual(['one'])
})

it('send now opens a held queue for that message only, and Stop gives it up', () => {
  const p = panel()
  p.queue('one', 'two')
  act(() => latest.setPaused(true))
  p.set({ busy: false })
  act(() => latest.sendNow('q2'))
  expect(p.sent).toEqual(['two'])
  p.set({ busy: true })
  p.set({ busy: false })
  expect(p.sent).toEqual(['two'])
  p.set({ busy: true })
  act(() => latest.sendNow('q1'))
  act(() => latest.hold())
  p.set({ busy: false })
  expect(p.sent).toEqual(['two'])
})

it('reset forgets the queue of every conversation', () => {
  const p = panel()
  p.queue('one')
  p.set({ scope: 'c2', busy: false })
  act(() => latest.reset())
  p.set({ scope: 'c1' })
  expect(p.texts()).toEqual([])
})

it('does not send a message from under the person editing it', () => {
  const p = panel()
  p.queue('one')
  act(() => latest.setEditing('q1'))
  p.set({ busy: false })
  expect(p.sent).toEqual([])
  act(() => latest.update('q1', 'one, edited'))
  act(() => latest.setEditing(null))
  expect(p.sent).toEqual(['one, edited'])
})

it('remembers why it is held, as the web does', () => {
  const p = panel()
  p.queue('one', 'two')
  expect(latest.held).toBeNull()
  act(() => latest.togglePaused())
  expect(latest.held).toBe('paused')
  // a run that ends badly while the person's own pause is on keeps their reason
  p.set({ ending: () => 'failed' })
  p.set({ busy: false })
  expect(latest.held).toBe('paused')
  act(() => latest.hold())
  expect(latest.held).toBe('stopped')
})

it.each(['stopped', 'failed', 'card', 'question', 'away'] as const)(
  'holds with the reason the run ended with: %s',
  (why) => {
    const p = panel()
    p.set({ ending: () => why })
    p.queue('one')
    p.set({ busy: false })
    expect(latest.held).toBe(why)
  },
)

it('says a refused message was not sent, and a queue come back to is just on hold', () => {
  const p = panel()
  p.set({ scope: 'c1' })
  p.queue('one', 'two')
  p.set({ busy: false })
  p.set({ busy: true, ending: () => 'refused' })
  p.set({ busy: false })
  expect(latest.held).toBe('failed')
  // it keeps its reason across a visit elsewhere
  p.set({ scope: 'c2' })
  expect(latest.held).toBeNull()
  p.set({ scope: 'c1' })
  expect(latest.held).toBe('failed')
})

it('holds an open queue as away when its chat is left and come back to', () => {
  const p = panel()
  p.set({ scope: 'c1' })
  p.queue('one')
  p.set({ scope: 'c2' })
  p.set({ scope: 'c1' })
  expect(latest.held).toBe('away')
})

it('holds the queue when a message typed past it was refused', () => {
  const p = panel()
  p.queue('one')
  p.set({ ending: () => 'refused' })
  p.set({ busy: false })
  // not a queued message's run: nothing to take back, and nothing goes into the same refusal
  expect(p.sent).toEqual([])
  expect(latest.held).toBe('failed')
})
