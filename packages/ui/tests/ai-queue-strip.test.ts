/** @vitest-environment jsdom */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AiQueueStrip } from '../src/AiQueueStrip'
import { useChatRunQueue, type ChatRunQueue } from '../src/chat-run-queue'
import { AI_QUEUE_LABELS } from '../src/strings-ai-queue'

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

const labels = AI_QUEUE_LABELS.en

it('renders nothing for an empty queue', () => {
  act(() =>
    root.render(
      createElement(AiQueueStrip, {
        items: [],
        labels,
        onUpdate: () => {},
        onRemove: () => {},
        onClear: () => {},
      }),
    ),
  )
  expect(host.querySelector('.ai-queue-strip')).toBeNull()
})

const click = (el: Element) => act(() => (el as HTMLButtonElement).click())
const row = (i: number) => host.querySelectorAll<HTMLLIElement>('.ai-queue-item')[i]!
const button = (i: number, name: string) =>
  row(i).querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!
const press = (el: Element, key: string) =>
  act(() => void el.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true })))
// React tracks the value through its own setter: route the change through it
const type = (el: HTMLTextAreaElement, value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')!.set!.call(
      el,
      value,
    )
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })

it('shows every message under a head that folds, and wires every action', () => {
  const onUpdate = vi.fn()
  const onRemove = vi.fn()
  const onClear = vi.fn()
  const onSendNow = vi.fn()
  const items = [
    { id: 'q1', text: 'first message' },
    { id: 'q2', text: 'second message' },
  ]
  act(() =>
    root.render(
      createElement(AiQueueStrip, { items, labels, onUpdate, onRemove, onClear, onSendNow }),
    ),
  )
  const toggle = host.querySelector('.ai-queue-toggle')!
  expect(toggle.textContent).toContain('Queued (2)')
  expect(host.querySelectorAll('.ai-queue-item')).toHaveLength(2)
  click(toggle)
  expect(host.querySelectorAll('.ai-queue-item')).toHaveLength(0)
  click(toggle)

  // the chevron opens the whole text; Enter saves the trimmed edit
  click(button(1, labels.editTitle))
  const box = row(1).querySelector('textarea')!
  expect(box.value).toBe('second message')
  type(box, '  second, edited ')
  press(box, 'Enter')
  expect(onUpdate).toHaveBeenCalledWith('q2', 'second, edited')

  // Esc closes the edit, and the key goes no further: the host's Escape stops its run
  const outer = vi.fn()
  host.addEventListener('keydown', outer)
  click(button(1, labels.editTitle))
  press(row(1).querySelector('textarea')!, 'Escape')
  expect(row(1).querySelector('textarea')).toBeNull()

  expect(row(1).querySelector('.ai-queue-send-now')!.textContent).toBe(labels.sendNow)
  click(row(1).querySelector('.ai-queue-send-now')!)
  expect(onSendNow).toHaveBeenCalledWith('q2')
  click(button(1, labels.removeTitle))
  expect(onRemove).toHaveBeenCalledWith('q2')
  click(host.querySelector('.ai-queue-clear')!)
  expect(onClear).toHaveBeenCalledTimes(1)
})

it('one message that is not held needs no pause or clear, and no Send now where none is offered', () => {
  act(() =>
    root.render(
      createElement(AiQueueStrip, {
        items: [{ id: 'q1', text: 'only' }],
        labels,
        onTogglePause: () => {},
        onUpdate: () => {},
        onRemove: () => {},
        onClear: () => {},
      }),
    ),
  )
  expect(host.querySelector('.ai-queue-toggle')!.textContent).toBe(labels.queuedTitle)
  expect(host.querySelector('.ai-queue-pause')).toBeNull()
  expect(host.querySelector('.ai-queue-clear')).toBeNull()
  expect(host.querySelector('.ai-queue-send-now')).toBeNull()
})

it('gives a held queue a resume button and says it is held', () => {
  const onTogglePause = vi.fn()
  const renderAt = (held: 'stopped' | 'paused' | null) =>
    act(() =>
      root.render(
        createElement(AiQueueStrip, {
          items: [
            { id: 'q1', text: 'first' },
            { id: 'q2', text: 'second' },
          ],
          labels,
          held,
          onTogglePause,
          onUpdate: () => {},
          onRemove: () => {},
          onClear: () => {},
        }),
      ),
    )
  renderAt(null)
  const pause = host.querySelector<HTMLButtonElement>('.ai-queue-pause')!
  expect(pause.getAttribute('aria-pressed')).toBe('false')
  expect(pause.getAttribute('aria-label')).toBe(labels.pauseTitle)
  expect(host.querySelector('.ai-queue-hint')!.textContent).toBe('')
  click(pause)
  expect(onTogglePause).toHaveBeenCalledTimes(1)

  renderAt('paused')
  const resume = host.querySelector<HTMLButtonElement>('.ai-queue-pause')!
  expect(resume.getAttribute('aria-pressed')).toBe('true')
  expect(resume.getAttribute('aria-label')).toBe(labels.resumeTitle)
  expect(host.querySelector('.ai-queue-hint')!.textContent).toBe(labels.held.paused)
  expect(host.querySelector('.ai-queue-strip')!.getAttribute('data-paused')).toBe('true')
  // the head says why it is held, in the web's words
  renderAt('stopped')
  expect(host.querySelector('.ai-queue-hint')!.textContent).toBe('Stopped, on hold')
  // both messages are still there: pausing holds them, it does not drop them
  expect(host.querySelectorAll('.ai-queue-item')).toHaveLength(2)
})

/** jsdom lays everything out at 0: give the rows the heights the drag maths reads */
function stubRowRects(rows: ArrayLike<Element>) {
  Array.from(rows).forEach((el, i) => {
    el.getBoundingClientRect = () =>
      ({
        top: i * 20,
        bottom: i * 20 + 20,
        height: 20,
        left: 0,
        right: 100,
        width: 100,
        x: 0,
        y: i * 20,
      }) as DOMRect
  })
}

function renderStrip(props: Partial<Parameters<typeof AiQueueStrip>[0]> = {}) {
  const onMove = vi.fn()
  const items = [
    { id: 'q1', text: 'first' },
    { id: 'q2', text: 'second' },
    { id: 'q3', text: 'third' },
  ]
  act(() =>
    root.render(
      createElement(AiQueueStrip, {
        items,
        labels,
        onUpdate: () => {},
        onMove,
        onRemove: () => {},
        onClear: () => {},
        ...props,
      }),
    ),
  )
  stubRowRects(host.querySelectorAll('li.ai-queue-item'))
  return { onMove }
}

it('picks a row up on a long press and drops it where the pointer is', () => {
  vi.useFakeTimers()
  try {
    const { onMove } = renderStrip()
    const rows = host.querySelectorAll<HTMLLIElement>('li.ai-queue-item')
    act(() => {
      rows[2]!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientY: 50 }))
    })
    // still held: the press has not become a drag yet
    act(() => {
      vi.advanceTimersByTime(120)
    })
    expect(host.querySelector('li[data-dragging]')).toBeNull()
    act(() => {
      vi.advanceTimersByTime(150)
    })
    expect(host.querySelector('li[data-dragging]')!.textContent).toContain('third')
    // dragged over the first row
    act(() => {
      window.dispatchEvent(new MouseEvent('pointermove', { clientY: 5 }))
    })
    act(() => {
      window.dispatchEvent(new MouseEvent('pointerup'))
    })
    expect(onMove).toHaveBeenCalledWith('q3', 0)
    expect(host.querySelector('li[data-dragging]')).toBeNull()
  } finally {
    vi.useRealTimers()
  }
})

it('does not start a drag for a click or a scroll', () => {
  vi.useFakeTimers()
  try {
    const { onMove } = renderStrip()
    const rows = host.querySelectorAll<HTMLLIElement>('li.ai-queue-item')
    // a short press: released before the hold completes
    act(() => {
      rows[0]!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientY: 10 }))
    })
    act(() => {
      window.dispatchEvent(new MouseEvent('pointerup'))
    })
    act(() => {
      vi.advanceTimersByTime(500)
    })
    expect(onMove).not.toHaveBeenCalled()

    // a press that moves before the hold completes is a scroll, not a drag
    act(() => {
      rows[1]!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientY: 30 }))
    })
    act(() => {
      window.dispatchEvent(new MouseEvent('pointermove', { clientY: 60 }))
    })
    act(() => {
      vi.advanceTimersByTime(500)
    })
    expect(host.querySelector('li[data-dragging]')).toBeNull()
    expect(onMove).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

it('moves a row with the arrow keys of its handle, for keyboards that cannot drag', () => {
  const { onMove } = renderStrip()
  const handle = (i: number) => host.querySelectorAll('button.ai-queue-handle')[i]!
  press(handle(2), 'ArrowUp')
  expect(onMove).toHaveBeenCalledWith('q3', 1)
  press(handle(0), 'ArrowDown')
  expect(onMove).toHaveBeenLastCalledWith('q1', 1)
})

it('localizes the strip labels', () => {
  act(() =>
    root.render(
      createElement(AiQueueStrip, {
        items: [{ id: 'q1', text: 'x' }],
        labels: AI_QUEUE_LABELS.zh,
        onUpdate: () => {},
        onRemove: () => {},
        onClear: () => {},
      }),
    ),
  )
  expect(host.querySelector('.ai-queue-toggle')!.textContent).toContain('排队中')
})

/**
 * A cascade guard, asserted on the text because jsdom cannot see it: this
 * stylesheet used to write `.ai-queue-head`, `.ai-queue-hint` and
 * `.ai-queue-text` unqualified, and the Docs, HTML, Markdown and Slides
 * `styles.css` files already style those three names for the queued *edits*
 * panel. The cascade then ran both ways — our rules restyled their panel, and
 * their sheet (loaded last by every renderer entry) overrode ours, so the same
 * strip rendered differently per app. No render test can observe that, since
 * none of them load an app stylesheet.
 */
const STRIP_CSS = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../src/ai-queue-strip.css'),
  'utf8',
)

const selectorsIn = (css: string) =>
  css
    .replace(/\/\*[\s\S]*?\*\//g, '') // a comment above a rule is not part of it
    .split('{')
    .slice(0, -1)
    .flatMap((block) => block.split(',').map((s) => s.trim().split('\n').pop()!.trim()))
    // an at-rule opens a block and is no selector
    .filter((s) => !s.startsWith('@media') && !s.startsWith('@container'))

it('scopes every rule to the strip, so it cannot reach another component', () => {
  const selectors = selectorsIn(STRIP_CSS)
  // vacuous-pass guard: the parse has to see the rules that are there
  expect(selectors.length).toBeGreaterThanOrEqual(22)
  const escaped = selectors.filter((s) => !s.startsWith('.ai-queue-strip'))
  expect(escaped).toEqual([])
})

it('does not redefine a class the editors already style', () => {
  // the three names that collided; scoped, they can only match inside the strip
  for (const contested of ['.ai-queue-head', '.ai-queue-hint', '.ai-queue-text']) {
    const bare = selectorsIn(STRIP_CSS).filter((s) => s === contested)
    expect(bare, `${contested} must not be selectable outside .ai-queue-strip`).toEqual([])
  }
})

it('tells which message is open, and saves it when another one is opened', () => {
  const onUpdate = vi.fn()
  const onEditing = vi.fn()
  const items = [
    { id: 'q1', text: 'first' },
    { id: 'q2', text: 'second' },
  ]
  act(() =>
    root.render(
      createElement(AiQueueStrip, {
        items,
        labels,
        onUpdate,
        onEditing,
        onRemove: () => {},
        onClear: () => {},
      }),
    ),
  )
  click(button(0, labels.editTitle))
  expect(onEditing).toHaveBeenLastCalledWith('q1')
  type(row(0).querySelector('textarea')!, 'first, edited')
  click(button(1, labels.editTitle))
  expect(onUpdate).toHaveBeenCalledWith('q1', 'first, edited')
  expect(onEditing).toHaveBeenLastCalledWith('q2')
  press(row(1).querySelector('textarea')!, 'Escape')
  expect(onEditing).toHaveBeenLastCalledWith(null)
})

it('a row shows the queue mark alone, the grip waits for the pointer', () => {
  const style = document.createElement('style')
  style.textContent = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '../src/ai-queue-strip.css'),
    'utf8',
  )
  document.head.append(style)
  act(() =>
    root.render(
      createElement(AiQueueStrip, {
        items: [
          { id: 'q1', text: 'first' },
          { id: 'q2', text: 'second' },
        ],
        labels,
        onMove: () => {},
        onUpdate: () => {},
        onRemove: () => {},
        onClear: () => {},
      }),
    ),
  )
  const shown = (name: string) => getComputedStyle(host.querySelector(name)!).display
  expect(shown('.ai-queue-mark')).toBe('inline-flex')
  expect(shown('.ai-queue-grip')).toBe('none')
  style.remove()
})

it('says in Vietnamese what the web says', () => {
  const vi = AI_QUEUE_LABELS.vi
  expect(vi.queuedCount(3)).toBe('Đang chờ (3)')
  expect(vi.held).toEqual({
    paused: 'Đã tạm dừng',
    stopped: 'Đã dừng, đang giữ',
    failed: 'Gửi lỗi, đang giữ',
    card: 'Chờ bạn quyết định',
    question: 'Mind đang hỏi bạn',
    away: 'Đang giữ',
  })
})

it('opens a row as the web does: the line stays, the whole text stands under it', () => {
  renderStrip({ onSendNow: () => {} })
  click(button(0, labels.editTitle))
  const line = row(0).querySelector('.ai-queue-line')!
  expect(line.querySelector('textarea')).toBeNull()
  expect(line.querySelector('.ai-queue-text')!.textContent).toBe('first')
  expect(line.querySelector('.ai-queue-send-now')).not.toBeNull()
  expect(line.querySelector(`button[aria-label="${labels.removeTitle}"]`)).not.toBeNull()
  expect(line.nextElementSibling!.classList.contains('ai-queue-edit')).toBe(true)
})

it('orders a line as the web does: words, open, remove, send now', () => {
  renderStrip({ onSendNow: () => {} })
  const line = row(0).querySelector('.ai-queue-line')!
  expect(Array.from(line.children, (el) => el.classList[el.classList.length - 1])).toEqual([
    'ai-queue-handle',
    'ai-queue-text',
    'ai-queue-open',
    'ai-queue-quiet',
    'ai-queue-send-now',
  ])
})

it("wears the web's icons at the web's size", () => {
  renderStrip({ onSendNow: () => {}, onTogglePause: () => {} })
  const size = (selector: string) => host.querySelector(`${selector} svg`)!.getAttribute('width')
  for (const selector of [
    '.ai-queue-toggle',
    '.ai-queue-pause',
    '.ai-queue-clear',
    '.ai-queue-open',
    '.ai-queue-quiet',
    '.ai-queue-send-now',
    '.ai-queue-handle',
  ]) {
    expect(size(selector), selector).toBe('12')
    expect(host.querySelector(`${selector} svg`)!.getAttribute('viewBox')).toBe('0 0 24 24')
  }
})

it("sets the web's text and button sizes", () => {
  const rule = (selector: string) => {
    const at = STRIP_CSS.indexOf(`\n${selector} {`)
    expect(at, selector).toBeGreaterThanOrEqual(0)
    return STRIP_CSS.slice(at, STRIP_CSS.indexOf('}', at))
  }
  expect(rule('.ai-queue-strip .ai-queue-text')).toContain('font-size: 14px')
  expect(rule('.ai-queue-strip .ai-queue-toggle')).toContain('height: 24px')
  expect(rule('.ai-queue-strip .ai-queue-toggle')).toContain('font-size: var(--text-caption)')
  expect(rule('.ai-queue-strip .ai-queue-send-now')).toContain('height: 24px')
  for (const name of ['pause', 'clear', 'action']) {
    expect(rule(`.ai-queue-strip .ai-queue-${name}`)).toContain('width: 24px')
  }
})

const down = (el: Element) => {
  const e = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
  act(() => void el.dispatchEvent(e))
  return e.defaultPrevented
}

it('lets a press beside an open row land: the box must not close under the pointer', () => {
  const calls: string[] = []
  renderStrip({
    onSendNow: (id) => calls.push(`send ${id}`),
    onUpdate: (id, text) => calls.push(`save ${id} ${text}`),
    onRemove: (id) => calls.push(`remove ${id}`),
    onTogglePause: () => calls.push('pause'),
    onClear: () => calls.push('clear'),
  })
  click(button(0, labels.editTitle))
  for (const selector of [
    '.ai-queue-toggle',
    '.ai-queue-pause',
    '.ai-queue-clear',
    '.ai-queue-quiet',
    '.ai-queue-send-now',
  ]) {
    expect(down(host.querySelector(selector)!), selector).toBe(true)
  }
  // the press saves what was written and does its own job
  type(row(0).querySelector('textarea')!, 'first, edited')
  click(row(0).querySelector('.ai-queue-send-now')!)
  expect(calls).toEqual(['save q1 first, edited', 'send q1'])
  expect(host.querySelector('textarea')).toBeNull()

  for (const selector of ['.ai-queue-pause', '.ai-queue-clear', '.ai-queue-quiet']) {
    click(button(0, labels.editTitle))
    click(host.querySelector(selector)!)
    expect(host.querySelector('textarea'), selector).toBeNull()
  }
  click(button(0, labels.editTitle))
  click(host.querySelector('.ai-queue-toggle')!)
  click(host.querySelector('.ai-queue-toggle')!)
  expect(host.querySelector('textarea')).toBeNull()
})

it('wraps its head and rings no edit box, as on the web', () => {
  const rule = (selector: string) => {
    const at = STRIP_CSS.indexOf(`\n${selector} {`)
    expect(at, selector).toBeGreaterThanOrEqual(0)
    return STRIP_CSS.slice(at, STRIP_CSS.indexOf('}', at))
  }
  expect(rule('.ai-queue-strip .ai-queue-head')).toContain('flex-wrap: wrap')
  // an app's own textarea:focus-visible draws a box-shadow (Sheets)
  expect(rule('.ai-queue-strip .ai-queue-edit:focus')).toContain('box-shadow: none')
})

/** the strip with one open row over the spies a test reads */
function openRow(at = 0) {
  const spies = { onUpdate: vi.fn(), onSendNow: vi.fn(), onEditing: vi.fn(), onRemove: vi.fn() }
  const items = [
    { id: 'q1', text: 'first' },
    { id: 'q2', text: 'second' },
  ]
  const draw = (shown: typeof items) =>
    act(() =>
      root.render(
        createElement(AiQueueStrip, { items: shown, labels, onClear: () => {}, ...spies }),
      ),
    )
  draw(items)
  click(button(at, labels.editTitle))
  return { ...spies, items, draw }
}

it('an erased edit releases nothing: not by blur, Enter or Send now, only by Escape or new words', () => {
  const s = openRow()
  const box = row(0).querySelector('textarea')!
  type(box, '   ')
  act(() => box.blur())
  press(box, 'Enter')
  click(row(0).querySelector('.ai-queue-send-now')!)
  click(button(1, labels.editTitle))
  expect(s.onSendNow).not.toHaveBeenCalled()
  expect(s.onUpdate).not.toHaveBeenCalled()
  expect(s.onEditing).toHaveBeenLastCalledWith('q1')
  expect(row(0).querySelector('textarea')).not.toBeNull()
  expect(row(1).querySelector('textarea')).toBeNull()
  // Escape gives the words back and lets the row go
  press(box, 'Escape')
  expect(s.onEditing).toHaveBeenLastCalledWith(null)
})

it('lets go of an edit whose row leaves the list', () => {
  const s = openRow()
  type(row(0).querySelector('textarea')!, '')
  s.draw([s.items[1]!])
  expect(s.onEditing).toHaveBeenLastCalledWith(null)
  // and another row opens as usual
  click(button(0, labels.editTitle))
  expect(row(0).querySelector('textarea')).not.toBeNull()
})

it('a held press that does not move, or a cancelled drag, moves nothing', () => {
  vi.useFakeTimers()
  try {
    const { onMove } = renderStrip()
    const rows = host.querySelectorAll<HTMLLIElement>('li.ai-queue-item')
    const hold = (i: number, clientY: number) => {
      act(() => {
        rows[i]!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientY }))
      })
      act(() => {
        vi.advanceTimersByTime(300)
      })
    }
    const pointer = (type: string, clientY = 0) =>
      act(() => {
        window.dispatchEvent(new MouseEvent(type, { clientY }))
      })
    // the lower half of the first row, held and let go where it is
    hold(0, 15)
    pointer('pointerup', 15)
    expect(onMove).not.toHaveBeenCalled()
    // the same half, a nudge that reaches no other row
    hold(0, 15)
    pointer('pointermove', 18)
    pointer('pointerup', 18)
    expect(onMove).not.toHaveBeenCalled()
    // a drag the system takes away
    hold(2, 50)
    pointer('pointermove', 5)
    pointer('pointercancel')
    expect(onMove).not.toHaveBeenCalled()
    expect(host.querySelector('li[data-dragging]')).toBeNull()
  } finally {
    vi.useRealTimers()
  }
})

it.each([
  ['an erased edit', '   ', [], 'paused'],
  ['a changed edit', 'fir', [], 'paused'],
  ['an edit left as it was', 'first', ['first'], null],
] as const)('a panel collapsed over %s, its queue living on', (_, words, sends, held) => {
  const sent: string[] = []
  let queue!: ChatRunQueue<undefined>
  function Panel({ busy, open }: { busy: boolean; open: boolean }) {
    queue = useChatRunQueue<undefined>({
      busy,
      submit: (text) => {
        sent.push(text)
        return true
      },
    })
    if (!open) return null
    return createElement(AiQueueStrip, {
      items: queue.queued,
      labels,
      held: queue.held,
      onTogglePause: queue.togglePaused,
      onUpdate: queue.update,
      onRemove: queue.remove,
      onClear: queue.clear,
      onEditing: queue.setEditing,
    })
  }
  const draw = (busy: boolean, open: boolean) =>
    act(() => root.render(createElement(Panel, { busy, open })))
  draw(true, true)
  act(() => queue.enqueue('first', undefined))
  click(button(0, labels.editTitle))
  type(row(0).querySelector('textarea')!, words)
  // the answer finishes, then the sidebar is collapsed
  draw(false, true)
  draw(false, false)
  expect(sent).toEqual(sends)
  expect(queue.held).toBe(held)
})
