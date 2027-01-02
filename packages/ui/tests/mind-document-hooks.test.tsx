/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  answer,
  clientTools,
  done,
  editor,
  fakeHost,
  gate,
  mountPanel,
  msg,
  runFrame,
  vt,
  type Mounted,
} from './mind-document-kit'

// What an editor hooks into the panel (task 1.10a): presets, starters, its own question and cards,
// dropped files, refused questions and the undo of earlier turns.

const BOUND = {
  conversation: { id: 'c1', title: 'Tổng hợp quý 4' },
  messages: [msg('m1', 'user', 'câu đầu'), msg('m2', 'assistant', 'Đã tạo tệp.')],
}

let panel: Mounted

beforeEach(() => vi.useFakeTimers())
afterEach(async () => {
  await panel.unmount()
  vi.useRealTimers()
})

const request = async (text: string): Promise<string> => {
  let went = ''
  await act(async () => void (went = panel.session().request(text)))
  await panel.settle()
  return went
}

describe('presets of the editor', () => {
  it('asks one at once and leaves the box for the next message', async () => {
    const box = {
      empty: () => false,
      take: vi.fn(() => null),
    }
    const { host, server } = fakeHost(BOUND, [answer('một')])
    panel = await mountPanel({ host, editor: editor(), box })
    await panel.type('đang gõ dở')

    expect(await request('Tóm tắt')).toBe('sent')
    expect(server.starts[0]!.question).toBe('Tóm tắt')
    expect(box.take).not.toHaveBeenCalled()
    expect(panel.box()!.value).toBe('đang gõ dở')
  })

  it('puts one in the box and takes the keyboard there while an answer runs', async () => {
    const first = gate()
    const { host, server } = fakeHost(BOUND, [answer('một', first.promise)])
    panel = await mountPanel({ host, editor: editor() })
    await panel.say('câu một')

    expect(await request('Tóm tắt')).toBe('composer')
    expect(server.starts.map((s) => s.question)).toEqual(['câu một'])
    expect(panel.box()!.value).toBe('Tóm tắt')
    expect(document.activeElement).toBe(panel.box())
    first.open()
  })

  it('asks only the first of two pressed at once', async () => {
    const { host, server } = fakeHost(BOUND, [answer('một')])
    panel = await mountPanel({ host, editor: editor() })
    const went: string[] = []
    await act(async () => {
      went.push(panel.session().request('Tóm tắt'), panel.session().request('Dịch'))
    })
    await panel.settle()

    expect(went).toEqual(['sent', 'composer'])
    expect(server.starts.map((s) => s.question)).toEqual(['Tóm tắt'])
  })

  it('holds one beside the person’s own words, and ignores a blank one', async () => {
    const first = gate()
    const { host, server } = fakeHost(BOUND, [answer('một', first.promise)])
    panel = await mountPanel({ host, editor: editor() })
    expect(await request('   ')).toBe('composer')
    await panel.say('câu một')
    await panel.type('đang gõ dở')

    expect(await request('Tóm tắt')).toBe('queued')
    expect(panel.box()!.value).toBe('đang gõ dở')
    expect(panel.el.querySelector('.ai-queue-text')?.textContent).toBe('Tóm tắt')
    first.open()
    await panel.settle(2_000)
    expect(server.starts.map((s) => s.question)).toEqual(['câu một'])
  })

  it.each(['waiting', 'queued'])(
    'fixes what a %s preset takes of the box as it is asked for',
    async (how) => {
      const opened = gate()
      const first = gate()
      const used: string[] = []
      let chosen = 'vùng A'
      const box = {
        empty: () => true,
        take: () => null,
        preset: () => {
          const taken = chosen
          return { apply: () => void used.push(taken), restore: () => {} }
        },
      }
      const { host, server } = fakeHost(
        BOUND,
        how === 'queued' ? [answer('một', first.promise), answer('hai')] : [answer('hai')],
      )
      if (how === 'waiting') {
        const open = host.open.getMockImplementation()!
        host.open.mockImplementationOnce(async () => {
          await opened.promise
          return open()
        })
      }
      panel = await mountPanel({ host, editor: editor(), box })
      if (how === 'queued') {
        await panel.say('câu một')
        await panel.type('đang gõ dở')
      }

      expect(await request('Dịch')).toBe(how)
      chosen = 'vùng B'
      opened.open()
      first.open()
      await panel.settle(2_000)
      if (how === 'queued') {
        const { queue } = panel.session()
        await act(async () => queue.sendNow(queue.queued[0]!.id))
        await panel.settle(2_000)
      }

      expect(server.starts.at(-1)!.question).toBe('Dịch')
      expect(used.at(-1)).toBe('vùng A')
    },
  )

  it('asks one that came before the chat was there, once it is', async () => {
    const opened = gate()
    const { host, server } = fakeHost(BOUND, [answer('một')])
    const open = host.open.getMockImplementation()!
    host.open.mockImplementationOnce(async () => {
      await opened.promise
      return open()
    })
    panel = await mountPanel({ host, editor: editor() })

    expect(await request('Tóm tắt')).toBe('waiting')
    expect(server.starts).toEqual([])
    opened.open()
    await panel.settle(100)
    expect(server.starts.map((s) => s.question)).toEqual(['Tóm tắt'])
  })
})

describe('a question the server will not have', () => {
  it('gives its words back and leaves no turn of it', async () => {
    const { host, server } = fakeHost(BOUND)
    server.refuse.start = 'invalid_request'
    panel = await mountPanel({ host, editor: editor() })
    await panel.say('câu quá dài')

    expect(panel.box()!.value).toBe('câu quá dài')
    expect(panel.text()).toContain(vt('questionRefused'))
    expect(panel.el.querySelector('.askuni-v2-thread')?.textContent).not.toContain('câu quá dài')
  })
})

describe('a blank question from the editor', () => {
  it('asks and queues nothing, and takes nothing from the box', async () => {
    const box = { empty: () => false, take: vi.fn(() => null) }
    const { host, server } = fakeHost(BOUND, [answer('một')])
    panel = await mountPanel({ host, editor: editor(), box })

    for (const names of [undefined, []]) {
      let took = true
      await act(async () => void (took = panel.session().ask('   ', names)))
      await panel.settle()
      expect(took).toBe(false)
      expect(panel.session().stream.state.status).not.toBe('streaming')
    }
    expect(server.starts).toEqual([])

    await act(async () => panel.session().enqueue('   '))
    expect(panel.session().queue.queued).toEqual([])
    expect(box.take).not.toHaveBeenCalled()
  })
})

describe('what the editor draws in the panel', () => {
  it('offers its starters in an empty chat', async () => {
    const { host } = fakeHost({ conversation: null, messages: [] })
    const starters = createElement('button', { type: 'button' }, 'Soạn công văn')
    panel = await mountPanel({ host, editor: editor() }, { starters })

    expect(panel.button('Soạn công văn')).not.toBeNull()
    await act(async () => panel.session().compose('Soạn công văn'))
    expect(panel.box()!.value).toBe('Soạn công văn')
    expect(document.activeElement).toBe(panel.box())
  })

  it('stands its own question where the box was, and its cards under the answer', async () => {
    const { host } = fakeHost(BOUND)
    panel = await mountPanel(
      { host, editor: editor() },
      { below: createElement('p', { className: 'draft' }, 'Đang viết 12 đoạn') },
    )
    expect(panel.el.querySelector('.askuni-v2-thread .draft')).not.toBeNull()

    await panel.render({ asking: createElement('p', { className: 'clarify' }, 'Gửi cho ai?') })
    expect(panel.el.querySelector('.clarify')).not.toBeNull()
    expect(panel.box()).toBeNull()
  })

  it('takes files dropped on the panel', async () => {
    const onDropFiles = vi.fn()
    const { host } = fakeHost(BOUND)
    panel = await mountPanel({ host, editor: editor() }, { onDropFiles })
    const file = new File(['x'], 'a.docx')
    await act(async () => {
      const drop = new Event('drop', { bubbles: true, cancelable: true })
      Object.defineProperty(drop, 'dataTransfer', { value: { types: ['Files'], files: [file] } })
      panel.box()!.dispatchEvent(drop)
    })

    expect(onDropFiles).toHaveBeenCalledWith([file])
  })
})

describe('what two things in one tick may not lose', () => {
  it('keeps words a button just put in the box from a preset pressed with it', async () => {
    const first = gate()
    const { host, server } = fakeHost(BOUND, [answer('một', first.promise)])
    panel = await mountPanel({ host, editor: editor() })
    await panel.say('câu một')
    let went = ''
    await act(async () => {
      panel.session().compose('Viết thêm:')
      went = panel.session().request('Tóm tắt')
    })

    expect(went).toBe('queued')
    expect(panel.box()!.value).toBe('Viết thêm:')
    first.open()
    await panel.settle(2_000)
    expect(server.starts).toHaveLength(1)
  })

  it('keeps the words when Enter follows a preset before the panel is drawn again', async () => {
    const { host, server } = fakeHost(BOUND, [answer('một')])
    panel = await mountPanel({ host, editor: editor() })
    await panel.type('câu đang gõ')
    await act(async () => {
      panel.session().request('Tóm tắt')
      panel.box()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    await panel.settle()

    expect(panel.box()!.value).toBe('câu đang gõ')
    expect(server.starts.map((s) => s.question)).toEqual(['Tóm tắt'])
  })
})

describe('the selection a question was asked about', () => {
  it('stands under the sent question while the panel remembers it', async () => {
    const answers = [...BOUND.messages]
    const first = gate()
    const { host, server } = fakeHost(BOUND, [answer('một', first.promise)])
    host.open.mockImplementation(async () => ({
      conversation: BOUND.conversation,
      messages: [...answers],
    }))
    const box = {
      empty: () => true,
      take: () => ({ label: 'B2:D9', apply: () => {}, restore: () => {} }),
    }
    panel = await mountPanel({ host, editor: editor(), box })
    await panel.say('cộng vùng này')
    expect(panel.el.querySelector('.askuni-v2-quote')?.textContent).toBe('B2:D9')
    // the history holds the pair by the time the answer ends, and takes the live turn's place
    answers.push(msg('u1', 'user', 'cộng vùng này'), msg('M1', 'assistant', 'một đã lưu'))
    first.open()
    await panel.settle(2_000)

    expect(panel.text()).toContain('một đã lưu')
    expect(panel.el.querySelectorAll('.askuni-v2-quote')).toHaveLength(1)
    expect(server.starts[0]).not.toHaveProperty('label')
  })

  it('is not given to the answer of a turn that was only joined', async () => {
    const view = { conversation: BOUND.conversation, messages: [...BOUND.messages] }
    const end = {
      frames: [
        runFrame(1),
        {
          ...done(2, 'Bản nháp xong.'),
          data: { message: { id: 'W2', role: 'assistant', content: 'x' }, usage: {} },
        },
      ],
    }
    const { host, server } = fakeHost(BOUND, [answer('một'), end])
    host.open.mockImplementation(async () => structuredClone(view))
    const box = {
      empty: () => true,
      take: () => ({ label: 'B2:D9', apply: () => {}, restore: () => {} }),
    }
    panel = await mountPanel({ host, editor: editor(), box })
    await panel.say('cộng vùng này')
    view.conversation = { id: 'c2', title: 'Việc tuần này' }
    view.messages = [msg('w1', 'user', 'soạn nháp')]
    // the chat picked still has a turn running, whose answer the history holds by its end
    host.open.mockImplementation(async () => ({
      conversation: view.conversation,
      messages: [...view.messages, msg('W2', 'assistant', 'Bản nháp xong.')],
      liveTurn: { id: 'T9', segment: 0, state: 'running' },
    }))
    await act(async () => panel.session().reopen())
    await panel.settle(2_000)

    expect(server.follows).toHaveLength(2)
    expect(panel.text()).toContain('Bản nháp xong.')
    expect(panel.el.querySelector('.askuni-v2-quote')).toBeNull()
  })
})

describe('while the file is being put back', () => {
  it('asks nothing and undoes nothing twice until the undo is done', async () => {
    const undo = gate()
    const port = editor(true)
    port.undo = vi.fn(() => undo.promise)
    const { host, server } = fakeHost(BOUND, [
      { frames: [clientTools(1, 1, [{ id: 'a', name: 'add_column' }])] },
    ])
    server.segments[1] = [answer('Đã thêm.'), answer('Xong câu sau.')]
    panel = await mountPanel({ host, editor: port })
    await panel.say('thêm cột')
    const button = panel.button(vt('undo'))!
    await act(async () => button.click())
    await act(async () => button.click())
    expect(await request('Tóm tắt')).toBe('composer')
    await act(async () => {
      panel.box()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    await panel.settle(1_000)
    expect(server.starts).toHaveLength(1)
    expect(port.undo).toHaveBeenCalledTimes(1)

    // the words are still in the box, and go once the file is back
    expect(panel.box()!.value).toBe('Tóm tắt')
    undo.open()
    await panel.settle(2_000)
    await act(async () => {
      panel.box()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    await panel.settle(2_000)
    expect(server.starts.map((s) => s.question)).toEqual(['thêm cột', 'Tóm tắt'])
  })
})

describe('the page around a web frame', () => {
  function linked() {
    const heard: unknown[] = []
    let place: (chat: { conversationId: string | null; queued: string[] }) => void = () => {}
    const link = {
      opened: (chat: unknown) => heard.push(['opened', chat]),
      busy: (busy: boolean) => busy && heard.push(['busy']),
      moved: (id: string) => heard.push(['moved', id]),
      onPlace: (listener: typeof place) => {
        place = listener
        return () => {}
      },
    }
    return {
      heard,
      link,
      place: (chat: Parameters<typeof place>[0]) => act(async () => place(chat)),
    }
  }

  it('hears which chat shows, and its words for it arrive held', async () => {
    const page = linked()
    const { host, server } = fakeHost(BOUND)
    panel = await mountPanel({ host: { ...host, link: page.link }, editor: editor() })
    expect(page.heard).toContainEqual(['opened', { conversationId: 'c1', queued: [] }])

    await page.place({ conversationId: 'other', queued: ['không phải của đây'] })
    await page.place({ conversationId: 'c1', queued: ['gửi sau'] })
    await panel.settle(2_000)

    expect(panel.el.querySelector('.ai-queue-text')?.textContent).toBe('gửi sau')
    // what their boxes held in the other panel did not come with them
    expect(panel.text()).toContain(vt('leftBehind'))
    expect(page.heard.at(-1)).toEqual(['opened', { conversationId: 'c1', queued: ['gửi sau'] }])
    expect(server.starts).toEqual([])
  })

  it('never gets one chat with the words of another, across a switch or a new chat', async () => {
    const page = linked()
    const { host, view } = fakeHost(BOUND, [{ frames: [runFrame(1)], then: 'hang' }])
    panel = await mountPanel({ host: { ...host, link: page.link }, editor: editor() })
    await panel.say('câu một')
    await panel.say('chờ của c1')
    await panel.press(vt('recent'))
    view.conversation = { id: 'c2', title: 'Việc tuần này' }
    view.messages = [msg('w1', 'assistant', 'Tuần này có 3 việc.')]
    await panel.press('Việc tuần này')
    await panel.settle(2_000)
    await panel.press(vt('newChat'))
    await panel.settle(2_000)

    const opened = page.heard.filter(
      (h): h is ['opened', { conversationId: string | null; queued: string[] }] =>
        (h as unknown[])[0] === 'opened',
    )
    expect(opened).toContainEqual(['opened', { conversationId: 'c1', queued: ['chờ của c1'] }])
    for (const [, chat] of opened) {
      if (chat.conversationId !== 'c1') expect(chat.queued).toEqual([])
    }
    expect(opened.map(([, chat]) => chat.conversationId)).toEqual(
      expect.arrayContaining(['c2', null]),
    )
  })

  it('does not hear of a change for a turn that only asks', async () => {
    const page = linked()
    const done = gate()
    const { host, server } = fakeHost(BOUND, [
      { frames: [clientTools(1, 1, [{ id: 'a', name: 'add_column' }])] },
    ])
    server.segments[1] = [answer('Xong.', done.promise)]
    panel = await mountPanel({ host: { ...host, link: page.link }, editor: editor(false) })
    await panel.say('hỏi lại mình')

    expect(page.heard).not.toContainEqual(['busy'])
    done.open()
    await panel.settle(2_000)
  })

  it('hears that Mind is changing the file once a tool has', async () => {
    const page = linked()
    const done = gate()
    const { host, server } = fakeHost(BOUND, [
      { frames: [clientTools(1, 1, [{ id: 'a', name: 'add_column' }])] },
    ])
    server.segments[1] = [answer('Xong.', done.promise)]
    panel = await mountPanel({ host: { ...host, link: page.link }, editor: editor(true) })
    await panel.say('thêm cột')

    expect(page.heard).toContainEqual(['busy'])
    done.open()
    await panel.settle(2_000)
  })

  it('leaves a turn of the main panel running: no take, no job, until brought here', async () => {
    const page = linked()
    const { host, server } = fakeHost(
      { ...BOUND, busyElsewhere: true, pending: { title: 'Báo cáo' } },
      [],
    )
    panel = await mountPanel({ host: { ...host, link: page.link }, editor: editor() })
    await panel.settle(2_000)

    expect(host.take).not.toHaveBeenCalled()
    expect(server.starts).toEqual([])
    expect(server.stops).toEqual([])
    expect(panel.button(vt('bringBack'))).not.toBeNull()
    expect(page.heard).toContainEqual(['moved', 'c1'])
  })
})

describe('tokens', () => {
  it('keeps the last answer’s and the panel’s total', async () => {
    const { host, server } = fakeHost(BOUND, [answer('một'), answer('hai')])
    panel = await mountPanel({ host, editor: editor() })
    expect(panel.session().usage).toBeNull()
    await panel.say('câu một')
    await panel.say('câu hai')

    expect(server.starts).toHaveLength(2)
    expect(panel.session().usage).toMatchObject({
      reply: { inputTokens: 12, outputTokens: 3 },
      total: { inputTokens: 24, outputTokens: 6 },
    })
  })
})

describe('undo of an earlier turn', () => {
  const edit = (id: string) => ({
    frames: [clientTools(1, 1, [{ id, name: 'add_column' }])],
  })
  const ended = (message: string, text: string) => ({
    frames: [
      runFrame(1),
      {
        ...done(2, text),
        data: { message: { id: message, role: 'assistant', content: text }, usage: {} },
      },
    ],
  })

  it('takes the file back to before that turn, and the turns after it with it', async () => {
    let turn = 0
    const port = editor(true)
    port.captureSnapshot = () => `before ${++turn}`
    port.undo = (snapshot) => {
      port.undone.push(snapshot)
      return 'Đầu trang không hoàn tác được.'
    }
    const { host, server } = fakeHost(BOUND, [edit('a'), edit('b')])
    server.segments[1] = [ended('M1', 'Xong lượt một.'), ended('M2', 'Xong lượt hai.')]
    const answers = [...BOUND.messages]
    host.open.mockImplementation(async () => ({
      conversation: BOUND.conversation,
      messages: [...answers],
    }))
    panel = await mountPanel({ host, editor: port })
    await panel.say('lượt một')
    answers.push(msg('u1', 'user', 'lượt một'), msg('M1', 'assistant', 'Xong lượt một.'))
    await panel.say('lượt hai')
    answers.push(msg('u2', 'user', 'lượt hai'), msg('M2', 'assistant', 'Xong lượt hai.'))
    await panel.settle(2_000)

    // the last turn has its undo in the work line, the earlier one on its answer
    await panel.press(vt('rollBack'))

    expect(port.undone).toEqual(['before 1'])
    expect(panel.text()).toContain(vt('undone'))
    expect(panel.text()).toContain('Đầu trang không hoàn tác được.')
    expect(panel.button(vt('rollBack'))).toBeNull()
    expect(panel.button(vt('undo'))).toBeNull()
  })

  /** two turns that changed the file, M1 and M2, and a port numbering its snapshots */
  async function twoEdits(third: { frames: ReturnType<typeof runFrame>[] }[] = []) {
    let turn = 0
    const port = editor(true)
    port.captureSnapshot = () => `before ${++turn}`
    const { host, server } = fakeHost(BOUND, [edit('a'), edit('b')])
    server.segments[1] = [ended('M1', 'Xong lượt một.'), ended('M2', 'Xong lượt hai.'), ...third]
    const answers = [...BOUND.messages]
    host.open.mockImplementation(async () => ({
      conversation: BOUND.conversation,
      messages: [...answers],
    }))
    const options = { host, editor: port }
    panel = await mountPanel(options)
    await panel.say('lượt một')
    answers.push(msg('u1', 'user', 'lượt một'), msg('M1', 'assistant', 'Xong lượt một.'))
    await panel.say('lượt hai')
    answers.push(msg('u2', 'user', 'lượt hai'), msg('M2', 'assistant', 'Xong lượt hai.'))
    await panel.settle(2_000)
    return { port, host, server, answers, options }
  }

  it('drops the button of an earlier turn once the editor cannot go back to it', async () => {
    const { port } = await twoEdits()
    expect(panel.button(vt('rollBack'))).not.toBeNull()
    // a later turn changed what the editor cannot take back
    port.undoable = (snapshot) => snapshot !== 'before 1'
    await panel.render()
    expect(panel.button(vt('rollBack'))).toBeNull()
    expect(panel.button(vt('undo'))).not.toBeNull()
  })

  it('leaves a button drawn before an earlier undo with nothing to put back', async () => {
    const { port } = await twoEdits()
    const second = panel.session().work.undo!
    await panel.press(vt('rollBack'))
    await act(async () => void (await second()))

    expect(port.undone).toEqual(['before 1'])
  })

  it('says only the failure when a later undo does not go', async () => {
    const { port } = await twoEdits()
    port.undo = () => 'Đầu trang không hoàn tác được.'
    await panel.press(vt('undo'))
    // the turn before was read from the same port, so its undo goes the same way
    port.undo = () => {
      throw new Error('gone')
    }
    await panel.press(vt('rollBack'))

    expect(panel.text()).toContain(vt('undoFailed'))
    expect(panel.text()).not.toContain(vt('undone'))
    expect(panel.text()).not.toContain('Đầu trang không hoàn tác được.')
  })

  it('goes back to the editor the turn ran on, whatever the host holds since', async () => {
    const { port, options } = await twoEdits()
    const other = editor(true)
    options.editor = other
    await panel.render()
    await panel.press(vt('undo'))

    expect(port.undone).toEqual(['before 2'])
    expect(other.undone).toEqual([])
  })

  it('asks a lost question again only once the file is back', async () => {
    const { port, host, server, answers } = await twoEdits([answer('Đã nghe.')])
    const back = gate()
    port.undo = () => back.promise
    const found = gate()
    // every try of this start goes unanswered
    server.lose.start = 99
    host.open.mockImplementation(async () => {
      await found.promise
      return {
        conversation: BOUND.conversation,
        messages: [...answers],
        liveTurn: { id: 'T3', segment: 1, state: 'running' },
      }
    })
    await panel.say('lượt ba')
    await panel.settle(5 * 60_000)
    server.lose.start = 0
    const tried = server.starts.length
    await panel.press(vt('rollBack'))
    found.open()
    await panel.settle(2_000)
    expect(server.starts).toHaveLength(tried)

    back.open()
    await panel.settle(2_000)
    expect(server.starts).toHaveLength(tried + 1)
    expect(server.starts[tried]!.request_key).toBe(server.starts[tried - 1]!.request_key)
  })
})
