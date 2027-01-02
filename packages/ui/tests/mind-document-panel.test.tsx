/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { MindRouteError } from '@genoffice/agent-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  answer,
  clientTools,
  delta,
  editor,
  fakeHost,
  gate,
  mountPanel,
  msg,
  runFrame,
  vt,
  type Mounted,
} from './mind-document-kit'

// The Mind panel of a document (UNI-3062 task 1.9): one case for each state, one Send, and what a
// keyboard and a screen reader get.

const BOUND = {
  conversation: { id: 'c1', title: 'Tổng hợp quý 4' },
  messages: [msg('m1', 'user', 'Tổng hợp quý 4 giúp mình'), msg('m2', 'assistant', 'Đã tạo tệp.')],
}

let panel: Mounted

beforeEach(() => vi.useFakeTimers())
afterEach(async () => {
  await panel.unmount()
  vi.useRealTimers()
})

describe('mind document panel', () => {
  it('is empty for a document nobody chatted in', async () => {
    const { host } = fakeHost()
    panel = await mountPanel({ host, editor: editor() })

    expect(panel.text()).toContain(vt('emptyTitle'))
    expect(panel.box()?.placeholder).toBe(vt('placeholder'))
    expect(host.take).not.toHaveBeenCalled()
  })

  it('opens the conversation the document holds and takes its place', async () => {
    const { host } = fakeHost(BOUND)
    panel = await mountPanel({ host, editor: editor() })

    expect(panel.text()).toContain('Đã tạo tệp.')
    expect(panel.text()).toContain('Tổng hợp quý 4')
    expect(panel.text()).toContain(vt('opened', { name: 'Doanh số quý 4.xlsx' }))
    expect(host.take).toHaveBeenCalledWith(expect.any(String), 'c1')
  })

  it('shows the answer as it runs, with Stop', async () => {
    const wait = gate()
    const { host } = fakeHost({}, [
      { frames: [runFrame(1), delta(2, 'Đang xem bảng')], then: 'hang' },
    ])
    panel = await mountPanel({ host, editor: editor() })
    await panel.say('Thiếu tháng 12')

    expect(panel.text()).toContain('Thiếu tháng 12')
    expect(panel.text()).toContain('Đang xem bảng')
    expect(panel.button('Dừng')).not.toBeNull()
    wait.open()
  })

  it('says what the editor changed, and takes the turn back', async () => {
    const port = editor(true)
    const { host } = fakeHost({}, [
      { frames: [clientTools(1, 1, [{ id: 'a', name: 'add_column' }])] },
    ])
    host.routes.segments[1] = [answer('Đã thêm cột T12.')]
    panel = await mountPanel({ host, editor: port })
    await panel.say('Thêm cột tháng 12')

    expect(panel.text()).toContain(vt('changed'))
    // part of the conversation, so the thread scrolls to it with the rest
    expect(panel.el.querySelector('.askuni-v2-thread')?.textContent).toContain(vt('changed'))
    await panel.press(vt('undo'))
    expect(port.undone).toEqual(['before'])
    expect(panel.text()).toContain(vt('undone'))
    expect(panel.button(vt('undo'))).toBeNull()
  })

  it('offers no undo for a turn the editor cannot take back whole', async () => {
    const { host } = fakeHost({}, [
      { frames: [clientTools(1, 1, [{ id: 'a', name: 'add_column' }])] },
    ])
    host.routes.segments[1] = [answer('Đã thêm cột T12.')]
    panel = await mountPanel({ host, editor: { ...editor(true), undoable: () => false } })
    await panel.say('Thêm cột tháng 12')

    expect(panel.text()).toContain(vt('changed'))
    expect(panel.text()).toContain(vt('noUndo'))
    expect(panel.button(vt('undo'))).toBeNull()
  })

  it('sends the person to the button for what the editor’s undo key would leave', async () => {
    const { host } = fakeHost({}, [
      { frames: [clientTools(1, 1, [{ id: 'a', name: 'add_column' }])] },
    ])
    host.routes.segments[1] = [answer('Đã thêm cột T12.')]
    panel = await mountPanel({ host, editor: { ...editor(true), keysMiss: () => true } })
    await panel.say('Thêm cột tháng 12')

    expect(panel.button(vt('undo'))).not.toBeNull()
    expect(panel.text()).toContain(vt('undoByButton', { keys: 'Ctrl+Z' }))
  })

  const AUTO = { ...BOUND, mode: { mode: 'auto' as const, ceiling: 'auto' as const } }

  it('says before anything is asked that an editor with no preview edits directly', async () => {
    const { host } = fakeHost(AUTO, [answer('Đã sửa.')])
    panel = await mountPanel({ host, editor: editor(true) }, { editsDirectly: true })
    const sentence = vt('directEdit', { keys: 'Ctrl+Z' })
    expect(panel.text()).toContain(sentence)

    await panel.say('Sửa tiêu đề')

    // the finished turn's own line says how it is taken back
    expect(panel.text()).not.toContain(sentence)
  })

  it.each([
    ['ask', 'auto'],
    ['plan', 'auto'],
    ['ask', 'ask'],
    ['ask', 'off'],
  ] as const)(
    'does not say it edits directly on "%s" under the ceiling "%s"',
    async (mode, ceiling) => {
      const { host } = fakeHost({ ...BOUND, mode: { mode, ceiling } })
      panel = await mountPanel({ host, editor: editor(true) }, { editsDirectly: true })

      expect(panel.text()).not.toContain(vt('directEdit', { keys: 'Ctrl+Z' }))
    },
  )

  it('sends a question asked while the mode is being saved only once it is saved', async () => {
    const { host, view } = fakeHost(AUTO, [answer('Đã sửa.')])
    const save = gate()
    host.saveMode.mockImplementation(async () => {
      await save.promise
      view.mode = { mode: 'ask', ceiling: 'auto' }
    })
    panel = await mountPanel({ host, editor: editor(true) })
    await act(async () => void panel.session().saveMode('ask'))

    await panel.say('Sửa tiêu đề')
    expect(host.routes.starts).toHaveLength(0)

    save.open()
    await panel.settle()
    expect(host.routes.starts).toHaveLength(1)
    expect(panel.session().actions?.mode).toBe('ask')
  })

  it('sends nothing when that save fails, and keeps the words', async () => {
    const { host } = fakeHost(AUTO, [answer('Đã sửa.')])
    let fail = (): void => {}
    host.saveMode.mockImplementation(
      () => new Promise<void>((_, reject) => (fail = () => reject(new Error('offline')))),
    )
    panel = await mountPanel({ host, editor: editor(true) })
    await act(async () => void panel.session().saveMode('ask'))
    await panel.say('Sửa tiêu đề')

    await act(async () => fail())
    await panel.settle()

    expect(host.routes.starts).toHaveLength(0)
    expect(panel.box()!.value).toBe('Sửa tiêu đề')
    expect(panel.session().actions?.mode).toBe('auto')
  })

  it('sends nothing before the mode has been read for the first time', async () => {
    const { host, view } = fakeHost(AUTO, [answer('Đã sửa.')])
    const read = gate()
    host.open.mockImplementation(async () => {
      await read.promise
      return structuredClone(view)
    })
    panel = await mountPanel({ host, editor: editor(true) })
    // there is no box to type into yet; a question from the editor's ribbon waits
    expect(panel.box()).toBeNull()
    await act(async () => void panel.session().request('Sửa tiêu đề'))
    await panel.settle()
    expect(host.routes.starts).toHaveLength(0)

    read.open()
    await panel.settle()
    expect(host.routes.starts).toHaveLength(1)
  })

  it('offers the undo only as long as the editor can take the turn back', async () => {
    const { host } = fakeHost({}, [
      { frames: [clientTools(1, 1, [{ id: 'a', name: 'add_column' }])] },
    ])
    host.routes.segments[1] = [answer('Đã thêm cột T12.')]
    let onTop = true
    panel = await mountPanel({ host, editor: { ...editor(true), undoable: () => onTop } })
    await panel.say('Thêm cột tháng 12')
    expect(panel.button(vt('undo'))).not.toBeNull()
    expect(panel.text()).not.toContain(vt('noUndo'))

    // the person edits the file, which draws the panel again
    onTop = false
    await panel.render()
    expect(panel.button(vt('undo'))).toBeNull()
    expect(panel.text()).toContain(vt('noUndo'))
  })

  it.each([
    ['one press takes it back', false, 1],
    ['they changed something after it', true, 1],
    ['it takes two presses', false, 2],
  ])('sends the person to the editor’s undo key, when %s', async (_, laterFirst, presses) => {
    const { host } = fakeHost({}, [
      { frames: [clientTools(1, 1, [{ id: 'a', name: 'add_column' }])] },
    ])
    host.routes.segments[1] = [answer('Đã thêm cột T12.')]
    const port = {
      ...editor(true),
      undoable: () => false,
      undoKeys: () => ({ place: 'sheet' as const, laterFirst, presses }),
    }
    panel = await mountPanel({ host, editor: port })
    await panel.say('Thêm cột tháng 12')

    const undo = vt(presses > 1 ? 'undoKeysSheetTimes' : 'undoKeysSheet', {
      keys: 'Ctrl+Z',
      count: String(presses),
    })
    expect(undo.includes('2 lần')).toBe(presses === 2)
    expect(panel.text()).toContain(laterFirst ? vt('undoKeysLater', { undo }) : undo)
    expect(panel.text().includes('Phần bạn sửa sau đó')).toBe(laterFirst)
    expect(panel.text()).not.toContain(vt('noUndo'))
    expect(panel.button(vt('undo'))).toBeNull()
  })

  it.each([
    ['before any words', []],
    ['after some words', [delta(2, 'Đang xem bảng')]],
  ])('says nothing is running while a card waits for the person, %s', async (_, words) => {
    const { host } = fakeHost({}, [
      {
        frames: [runFrame(1), ...words, clientTools(3, 1, [{ id: 'a', name: 'add_column' }])],
      },
    ])
    const port = editor(true)
    // the tool that asks the person does not return until they answer
    port.skill = { ...port.skill, executeTool: () => new Promise<never>(() => {}) }
    panel = await mountPanel({ host, editor: port })
    await panel.say('Thêm cột tháng 12')
    expect(panel.el.querySelectorAll('.askuni-v2-working')).not.toHaveLength(0)

    await panel.render({ asking: createElement('p', null, 'Gửi cho ai?') })
    expect(panel.el.querySelectorAll('.askuni-v2-working')).toHaveLength(0)
  })

  it.each([
    ['says no undo of a turn stopped before its tool told what it changed', false],
    ['says nothing of an undo when the tool that was stopped changed nothing', undefined],
  ])('%s', async (_, undoable) => {
    const { host } = fakeHost({}, [
      { frames: [clientTools(1, 1, [{ id: 'a', name: 'add_column' }])] },
    ])
    const port = { ...editor(true), undoable: () => undoable }
    port.skill = { ...port.skill, executeTool: () => new Promise<never>(() => {}) }
    panel = await mountPanel({ host, editor: port })
    await panel.say('Thêm cột tháng 12')
    // Stop takes no press in its first moments
    await panel.settle(500)
    await panel.press('Dừng')

    expect(panel.button(vt('undo'))).toBeNull()
    expect(panel.text().includes(vt('noUndo'))).toBe(undoable === false)
  })

  it('offers the chat the person is in elsewhere', async () => {
    const onGoBack = vi.fn()
    const { host } = fakeHost()
    panel = await mountPanel(
      { host, editor: editor() },
      { elsewhere: { id: 'c2', title: 'Việc tuần này', onGoBack } },
    )

    expect(panel.text()).toContain(vt('otherChat', { title: 'Việc tuần này' }))
    await panel.press(vt('goBack'))
    expect(onGoBack).toHaveBeenCalledOnce()
    await panel.press(vt('useHere'))
    expect(host.take).toHaveBeenCalledWith(expect.any(String), 'c2')
  })

  it('locks when the chat moved, and brings it back', async () => {
    const { host, server } = fakeHost(BOUND)
    panel = await mountPanel({ host, editor: editor() })
    server.refuse.beat = 'mind_moved'
    await panel.settle(20_000)

    expect(panel.text()).toContain(vt('moved'))
    expect(panel.box()).toBeNull()
    server.refuse.beat = undefined
    await panel.press(vt('bringBack'))
    expect(panel.text()).not.toContain(vt('moved'))
    expect(panel.box()).not.toBeNull()
    expect(host.take).toHaveBeenCalledTimes(2)
  })

  it('says a marked chat cannot search the web yet', async () => {
    const { host } = fakeHost({ ...BOUND, noWebSearch: true })
    panel = await mountPanel({ host, editor: editor() })

    expect(panel.text()).toContain(vt('noWeb'))
  })

  it.each([
    ['forbidden', 'gone'],
    ['not_found', 'gone'],
    ['mind_disabled', 'offTitle'],
  ] as const)('answers %s on opening with its own state', async (code, key) => {
    const { host } = fakeHost()
    host.open.mockRejectedValue(new MindRouteError(code))
    panel = await mountPanel({ host, editor: editor() })

    expect(panel.text()).toContain(vt(key))
    expect(panel.box()).toBeNull()
    // no chat is named over a panel that shows none
    expect(panel.text()).not.toContain(vt('untitled'))
  })

  it('turns off when the server refuses a question because Mind is off', async () => {
    const { host, server } = fakeHost()
    server.refuse.start = 'mind_disabled'
    panel = await mountPanel({ host, editor: editor() })
    await panel.say('hello')

    expect(panel.text()).toContain(vt('offTitle'))
    expect(panel.box()).toBeNull()
  })

  it('offers to try again when the document cannot be read', async () => {
    const { host } = fakeHost()
    host.open.mockRejectedValueOnce(new Error('network'))
    panel = await mountPanel({ host, editor: editor() })

    expect(panel.text()).toContain(vt('failed'))
    await panel.press(vt('retry'))
    expect(panel.text()).toContain(vt('emptyTitle'))
  })

  it('says to sign in, also to a screen reader, when nobody is signed in', async () => {
    const { host } = fakeHost()
    host.open.mockRejectedValueOnce(new MindRouteError('signed_out', 401))
    panel = await mountPanel({ host, editor: editor() })

    expect(panel.box()).toBeNull()
    expect(panel.text()).not.toContain('undefined')
    expect(panel.text()).not.toContain(vt('retry'))
  })

  it('says the server needs an update', async () => {
    panel = await mountPanel({ host: null, editor: editor() })

    expect(panel.text()).toContain(vt('updateTitle'))
    expect(panel.box()).toBeNull()
  })

  it('runs the job waiting on the file once', async () => {
    const { host, server } = fakeHost({ ...BOUND, pending: { title: 'Doanh số quý 4' } }, [
      answer('Đã soạn.'),
    ])
    panel = await mountPanel({ host, editor: editor() })

    expect(server.starts).toHaveLength(1)
    expect(server.starts[0]).toMatchObject({ run_pending: true, question: '' })
    expect(panel.text()).toContain(vt('pendingQuestion', { title: 'Doanh số quý 4' }))
  })

  it('stops a turn that was left waiting for an editor that is gone', async () => {
    const { host, server } = fakeHost({
      ...BOUND,
      liveTurn: { id: 'T0', segment: 1, state: 'waiting_client' },
    })
    panel = await mountPanel({ host, editor: editor() })

    expect(server.stops).toEqual(['T0'])
    expect(server.follows).toEqual([])
  })

  it('starts a new conversation and says so to the server', async () => {
    const { host, server } = fakeHost(BOUND, [answer('Chào bạn.')])
    panel = await mountPanel({ host, editor: editor() })
    await panel.press(vt('newChat'))

    expect(panel.text()).toContain(vt('emptyTitle'))
    expect(panel.text()).not.toContain('Đã tạo tệp.')
    await panel.say('hello')
    expect(server.starts[0]!.new_conversation).toBe(true)
  })

  it('brings a recent conversation into the document', async () => {
    const { host, view } = fakeHost(BOUND)
    panel = await mountPanel({ host, editor: editor() })
    await panel.press(vt('recent'))
    view.conversation = { id: 'c2', title: 'Việc tuần này' }
    view.messages = [msg('w1', 'assistant', 'Tuần này có 3 việc.')]
    await panel.press('Việc tuần này')

    expect(host.take).toHaveBeenLastCalledWith(expect.any(String), 'c2')
    expect(panel.text()).toContain('Tuần này có 3 việc.')
    expect(panel.text()).not.toContain('Đã tạo tệp.')
  })

  it('loads earlier turns above the latest', async () => {
    const { host } = fakeHost({ ...BOUND, older: 'cursor-1' })
    panel = await mountPanel({ host, editor: editor() })
    await panel.press(vt('older'))

    expect(host.older).toHaveBeenCalledWith('cursor-1')
    expect(panel.text().indexOf('câu cũ hơn')).toBeLessThan(panel.text().indexOf('Đã tạo tệp.'))
    expect(panel.button(vt('older'))).toBeNull()
  })

  it('has one send button and no choice between asking and editing', async () => {
    const { host } = fakeHost(BOUND)
    panel = await mountPanel({ host, editor: editor() })

    expect(panel.el.querySelectorAll('button.mind-send')).toHaveLength(1)
    expect(panel.el.querySelectorAll('[role="tab"], [role="radio"], select')).toHaveLength(0)
  })

  it('works from the keyboard and tells a screen reader', async () => {
    const { host, server } = fakeHost(BOUND)
    panel = await mountPanel({ host, editor: editor() })
    const recent = panel.button(vt('recent'))!
    expect(recent.getAttribute('aria-haspopup')).toBe('menu')
    await panel.press(vt('recent'))
    const menu = panel.el.querySelector('[role="menu"]')!
    expect(menu.contains(document.activeElement)).toBe(true)
    await act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      )
    })
    expect(panel.el.querySelector('[role="menu"]')).toBeNull()
    expect(document.activeElement).toBe(recent)
    for (const button of panel.el.querySelectorAll('button')) {
      expect(button.getAttribute('aria-label') || button.textContent?.trim()).toBeTruthy()
    }
    // one polite region for the turn, one for what happens to the chat
    server.refuse.beat = 'mind_moved'
    await panel.settle(20_000)
    const live = [...panel.el.querySelectorAll('[aria-live], [role="status"]')]
    expect(live.some((n) => n.textContent?.includes(vt('moved')))).toBe(true)
  })

  it('draws no rating buttons for a host that cannot take one', async () => {
    const { host } = fakeHost(BOUND)
    panel = await mountPanel({ host: { ...host, feedback: undefined }, editor: editor() })

    expect(panel.text()).toContain('Đã tạo tệp.')
    expect(panel.button('Hữu ích')).toBeNull()
  })

  it('gives the place back when it closes, and stops what runs', async () => {
    const { host, server } = fakeHost(BOUND, [{ frames: [runFrame(1)], then: 'hang' }])
    panel = await mountPanel({ host, editor: editor() })
    await panel.say('hello')
    await panel.unmount()
    await vi.advanceTimersByTimeAsync(0)

    expect(server.stops).toEqual(['T1'])
    // the place taken on opening, as the turn kept it
    expect(host.release).toHaveBeenCalledWith(expect.any(String), 3)
    panel = await mountPanel({ host: null, editor: editor() })
  })
})
