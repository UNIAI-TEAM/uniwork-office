/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AI_SKILLS_LABELS } from '../src/strings-ai-skills'
import { askUniText } from '../src/strings-ask-uni'
import type { MindBoxContents } from '../src/mind-document/types'
import {
  answer,
  editor,
  fakeHost,
  gate,
  mountPanel,
  msg,
  runFrame,
  vt,
  type Mounted,
} from './mind-document-kit'

// What stands in the box beside the words (task 1.9c): the "+" with its files and skills, the chips
// of what goes with the question, and the one control of the editor's own.

const BOUND = {
  conversation: { id: 'c1', title: 'Tổng hợp quý 4' },
  messages: [msg('m1', 'user', 'câu đầu'), msg('m2', 'assistant', 'Đã tạo tệp.')],
}
const SKILLS = AI_SKILLS_LABELS.vi

let panel: Mounted

beforeEach(() => vi.useFakeTimers())
afterEach(async () => {
  await panel.unmount()
  vi.useRealTimers()
})

function skillApi(texts: Record<string, string>) {
  return {
    skillsList: vi.fn(async () => Object.keys(texts).map((name) => ({ name, description: '' }))),
    skillText: vi.fn(async (name: string) => {
      const text = texts[name]
      if (text === undefined) throw new Error(`no installed skill named ${name}`)
      return text
    }),
  }
}

/** an editor's box: what is chosen now, and which of it went out, in order */
function editorBox() {
  const used: string[] = []
  const back: string[] = []
  const held = { now: 'Vùng A' as string | null }
  return {
    used,
    back,
    held,
    empty: () => held.now === null,
    take(): MindBoxContents | null {
      const taken = held.now
      if (!taken) return null
      held.now = null
      return {
        apply: () => void used.push(taken),
        restore: () => {
          held.now = taken
          back.push(taken)
        },
      }
    },
  }
}

async function choose(name: string): Promise<void> {
  // with no files to add, "+" opens on the skills
  await panel.press(SKILLS.addTitle)
  const row = [...document.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]')].find((el) =>
    el.textContent?.includes(name),
  )!
  await act(async () => row.click())
  await panel.press(SKILLS.addTitle)
}

describe('mind document box', () => {
  it('stands the plus and the editor’s control on the left, and the chips above the words', async () => {
    const { host } = fakeHost(BOUND)
    panel = await mountPanel(
      { host, editor: editor() },
      {
        onAddFile: () => {},
        control: createElement('button', { type: 'button', className: 'track' }, 'Theo dõi'),
        chips: createElement('span', { className: 'chip' }, 'Đoạn đang chọn'),
      },
    )
    const row = panel.el.querySelector('.mind-box-row')!
    const plus = row.querySelector(`[aria-label="${vt('attach')}"]`)!
    const control = row.querySelector('.track')!
    const send = row.querySelector('.mind-send')!

    expect(plus.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(control.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const chip = panel.el.querySelector('.chip')!
    const box = panel.box()!
    expect(chip.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('hands pasted files to the editor', async () => {
    const onPasteFiles = vi.fn()
    const { host } = fakeHost(BOUND)
    panel = await mountPanel({ host, editor: editor() }, { onPasteFiles })
    const file = new File(['x'], 'a.png', { type: 'image/png' })
    await act(async () => {
      const paste = new Event('paste', { bubbles: true, cancelable: true })
      Object.defineProperty(paste, 'clipboardData', {
        value: { files: [file], getData: () => '' },
      })
      panel.box()!.dispatchEvent(paste)
    })

    expect(onPasteFiles).toHaveBeenCalledWith([file])
  })

  it('sends the texts of the chosen skills with the question, once', async () => {
    const skills = skillApi({ 'mau-cong-van': 'Viết theo mẫu' })
    const { host, server } = fakeHost(BOUND, [answer('một'), answer('hai')])
    panel = await mountPanel({ host, editor: editor(), skills })
    await choose('mau-cong-van')
    expect(panel.text()).toContain('mau-cong-van')
    await panel.say('viết giúp')
    await panel.say('câu sau')

    expect(server.starts[0]!.skills).toEqual([{ name: 'mau-cong-van', text: 'Viết theo mẫu' }])
    expect(server.starts[1]!.skills).toBeUndefined()
  })

  it('says which chosen skill is gone, and asks with the rest', async () => {
    const skills = skillApi({ con: 'còn đây', mat: 'sắp gỡ' })
    const { host, server } = fakeHost(BOUND, [answer('một')])
    panel = await mountPanel({ host, editor: editor(), skills })
    await choose('con')
    await choose('mat')
    skills.skillText.mockImplementation(async (name) => {
      if (name === 'mat') throw new Error('no installed skill named mat')
      return 'còn đây'
    })
    await panel.say('viết giúp')

    expect(server.starts[0]!.skills).toEqual([{ name: 'con', text: 'còn đây' }])
    expect(panel.text()).toContain(vt('skillMissing', { names: 'mat' }))
  })

  it.each([
    ['skills too long to send', 'x'.repeat(17 * 1024), 'skillsTooLong' as const],
    ['a skill that cannot be read', null, 'skillUnreadable' as const],
  ])('keeps the words and the box for %s', async (_, text, key) => {
    const skills = skillApi({ dai: text ?? '' })
    if (text === null) skills.skillText.mockRejectedValue(new Error('denied'))
    const box = editorBox()
    const { host, server } = fakeHost(BOUND)
    panel = await mountPanel({ host, editor: editor(), skills, box })
    await choose('dai')
    await panel.say('viết giúp')

    expect(server.starts).toEqual([])
    expect(panel.text()).toContain(vt(key))
    // nothing was asked: no turn of it stands in the chat, and nothing offers to ask it again
    expect(panel.el.querySelector('.askuni-v2-thread')?.textContent).not.toContain('viết giúp')
    expect(panel.button(askUniText('vi', 'askUniV2AskAgain'))).toBeNull()
    expect(panel.box()!.value).toBe('viết giúp')
    expect(box.back).toEqual(['Vùng A'])
    expect(panel.el.querySelector('.ai-skill-chip')?.textContent).toContain('dai')
  })

  it('shows a stored question’s skills, and asks it again with their texts of today', async () => {
    const skills = skillApi({ mau: 'Bản mới' })
    const box = editorBox()
    const asked = msg('m1', 'user', 'viết giúp', { skillNames: ['mau'] })
    const { host, server } = fakeHost(
      { ...BOUND, messages: [asked, msg('m2', 'assistant', 'Xong.')] },
      [answer('một')],
    )
    panel = await mountPanel({ host, editor: editor(), skills, box })
    expect(panel.el.querySelector('.ai-skill-chips-sent')?.textContent).toContain('mau')
    await panel.press(askUniText('vi', 'askUniV2Regenerate'))

    expect(server.starts[0]).toMatchObject({
      question: 'viết giúp',
      skills: [{ name: 'mau', text: 'Bản mới' }],
    })
    // what stands in the box is the next message's
    expect(box.held.now).toBe('Vùng A')
  })

  it('a queued message takes what was in the box when it was typed', async () => {
    const first = gate()
    const box = editorBox()
    const { host, server } = fakeHost(BOUND, [answer('một', first.promise), answer('hai')])
    panel = await mountPanel({ host, editor: editor(), box })
    await panel.say('câu một')
    box.held.now = 'Vùng B'
    await panel.say('câu hai')
    box.held.now = 'Vùng C'
    first.open()
    await panel.settle(2_000)

    expect(server.starts.map((s) => s.question)).toEqual(['câu một', 'câu hai'])
    expect(box.used).toEqual(['Vùng A', 'Vùng B'])
    expect(box.held.now).toBe('Vùng C')
  })

  it('keeps a queued message whose skill cannot be read', async () => {
    const skills = skillApi({ mau: 'Viết theo mẫu' })
    const first = gate()
    const { host, server } = fakeHost(BOUND, [answer('một', first.promise)])
    panel = await mountPanel({ host, editor: editor(), skills })
    await panel.say('câu một')
    await choose('mau')
    await panel.say('câu hai')
    skills.skillText.mockRejectedValue(new Error('denied'))
    first.open()
    await panel.settle(5_000)

    expect(server.starts.map((s) => s.question)).toEqual(['câu một'])
    expect(panel.el.querySelector('.ai-queue-text')?.textContent).toBe('câu hai')
    expect(panel.text()).toContain(vt('skillUnreadable'))
  })

  it('asks a stored question with no skills without taking what stands in the box', async () => {
    const skills = skillApi({ mau: 'Viết theo mẫu' })
    const box = editorBox()
    const { host, server } = fakeHost(BOUND, [answer('một')])
    panel = await mountPanel({ host, editor: editor(), skills, box })
    await choose('mau')
    await panel.press(askUniText('vi', 'askUniV2Regenerate'))

    expect(server.starts[0]!.skills).toBeUndefined()
    expect(box.held.now).toBe('Vùng A')
    expect(panel.el.querySelector('.ai-skill-chip')?.textContent).toContain('mau')
  })

  /** a skill read that answers when the test says */
  function slowRead(skills: ReturnType<typeof skillApi>) {
    const read = { fail: () => {}, done: () => {} }
    skills.skillText.mockImplementationOnce(
      () =>
        new Promise<string>((resolve, reject) => {
          read.done = () => resolve('Viết theo mẫu')
          read.fail = () => reject(new Error('denied'))
        }),
    )
    return read
  }

  it('holds a question that cannot go first in line when the box has the next one', async () => {
    const skills = skillApi({ mau: 'Viết theo mẫu' })
    const box = editorBox()
    const { host, server } = fakeHost(BOUND, [answer('một')])
    panel = await mountPanel({ host, editor: editor(), skills, box })
    await choose('mau')
    const read = slowRead(skills)
    await panel.say('câu A')
    await panel.type('câu B')
    await act(async () => read.fail())
    await panel.settle(2_000)

    expect(server.starts).toEqual([])
    expect(panel.box()!.value).toBe('câu B')
    expect(box.back).toEqual([])
    expect(panel.el.querySelector('.ai-queue-text')?.textContent).toBe('câu A')
    expect(panel.el.querySelector('.ai-skill-chip-remove')).toBeNull()
  })

  it('leaves the box alone when a queued message fails after a refused one', async () => {
    const skills = skillApi({ mau: 'Viết theo mẫu' })
    const first = gate()
    const { host, server } = fakeHost(BOUND, [answer('một', first.promise)])
    server.refuse.start = 'ai_provider_error'
    panel = await mountPanel({ host, editor: editor(), skills })
    await choose('mau')
    await panel.say('câu đã bị từ chối')
    server.refuse.start = undefined
    await panel.say('câu chạy')
    await choose('mau')
    await panel.say('câu chờ')
    skills.skillText.mockRejectedValue(new Error('denied'))
    first.open()
    await panel.settle(5_000)

    expect(panel.box()!.value).toBe('')
    expect(panel.el.querySelector('.ai-queue-text')?.textContent).toBe('câu chờ')
  })

  it('says nothing and changes nothing when stopped while a skill is read', async () => {
    const skills = skillApi({ mau: 'Viết theo mẫu' })
    const box = editorBox()
    const { host, server } = fakeHost(BOUND)
    panel = await mountPanel({ host, editor: editor(), skills, box })
    await choose('mau')
    const read = slowRead(skills)
    await panel.say('câu A')
    // Stop ignores a press that comes right with the send
    await panel.settle(1_000)
    await panel.press(askUniText('vi', 'askUniStop'))
    await act(async () => read.done())
    await panel.settle(2_000)

    expect(server.starts).toEqual([])
    expect(box.used).toEqual([])
  })

  it('confirms a lost start with the texts it went with', async () => {
    const skills = skillApi({ mau: 'Viết theo mẫu' })
    const { host, server } = fakeHost({ conversation: null, messages: [] }, [answer('một')])
    server.lose.start = 100
    panel = await mountPanel({ host, editor: editor(), skills })
    await choose('mau')
    await panel.say('viết giúp')
    skills.skillText.mockRejectedValue(new Error('denied'))
    server.lose.start = 0
    await panel.settle(20_000)

    expect(skills.skillText).toHaveBeenCalledTimes(1)
    expect(server.starts.at(-1)!.skills).toEqual([{ name: 'mau', text: 'Viết theo mẫu' }])
    expect(panel.text()).not.toContain(vt('skillUnreadable'))
  })

  it('keeps the skills and the box with the chat they were chosen in', async () => {
    const skills = skillApi({ mau: 'Viết theo mẫu' })
    const box = editorBox()
    const { host, server } = fakeHost(BOUND, [answer('một')])
    panel = await mountPanel({ host, editor: editor(), skills, box })
    // what the editor had before the panel knew its chat is still the next message's
    expect(box.held.now).toBe('Vùng A')
    await choose('mau')
    await panel.press(vt('newChat'))
    await panel.say('câu mới')

    expect(panel.el.querySelector('.ai-skill-chip')).toBeNull()
    expect(server.starts[0]!.skills).toBeUndefined()
    expect(box.used).toEqual([])
  })

  it('keeps the draft of an unsent new chat out of the chat a retry opens', async () => {
    const skills = skillApi({ cu: 'Mẫu cũ', moi: 'Mẫu mới' })
    const box = editorBox()
    const { host } = fakeHost(BOUND)
    panel = await mountPanel({ host, editor: editor(), skills, box })
    await panel.type('nháp của cuộc đầu')
    await choose('cu')
    await panel.press(vt('newChat'))
    await panel.type('nháp của cuộc mới')
    await choose('moi')
    box.held.now = 'Vùng mới'
    const refuse = gate()
    host.take.mockImplementationOnce(async () => {
      await refuse.promise
      throw new TypeError('fetch failed')
    })
    await panel.press(vt('recent'))
    await panel.press('Việc tuần này')
    refuse.open()
    await panel.settle()
    await panel.press(vt('retry'))

    expect(panel.box()!.value).toBe('nháp của cuộc đầu')
    expect(box.held.now).toBe('Vùng A')
    const chips = [...panel.el.querySelectorAll('.ai-skill-chip')].map((c) => c.textContent)
    expect(chips).toEqual([expect.stringContaining('cu')])
  })

  it('keeps the draft of a document with no chat out of the chat a retry opens', async () => {
    const box = editorBox()
    const { host, view } = fakeHost()
    panel = await mountPanel({ host, editor: editor(), box })
    await panel.type('nháp chưa gửi')
    host.take.mockRejectedValueOnce(new TypeError('fetch failed'))
    await panel.press(vt('recent'))
    await panel.press('Việc tuần này')
    view.conversation = BOUND.conversation
    view.messages = BOUND.messages
    await panel.press(vt('retry'))

    expect(panel.box()!.value).toBe('')
    expect(box.held.now).toBeNull()
  })

  it('keeps what the editor had in the box when the first opening took two tries', async () => {
    const box = editorBox()
    const { host } = fakeHost(BOUND)
    host.open.mockRejectedValueOnce(new TypeError('fetch failed'))
    panel = await mountPanel({ host, editor: editor(), box })
    await panel.press(vt('retry'))

    expect(panel.box()).not.toBeNull()
    expect(box.held.now).toBe('Vùng A')
    expect(box.back).toEqual([])
  })

  it('reads the skills again for a question held back by a stop that got no answer', async () => {
    const skills = skillApi({ mau: 'Bản cũ' })
    const box = editorBox()
    const lost = { frames: [], then: 'lost' as const }
    const { host, server } = fakeHost(
      BOUND,
      Array.from({ length: 12 }, () => lost),
    )
    panel = await mountPanel({ host, editor: editor(), skills, box })
    await panel.say('câu một')
    await panel.settle(5 * 60_000)
    await choose('mau')
    box.held.now = 'Vùng B'
    server.lose.stop = 100
    await panel.say('câu hai')
    await panel.settle(5 * 60_000)
    expect(server.starts.map((s) => s.question)).toEqual(['câu một'])

    server.lose.stop = 0
    server.segments[0] = [answer('Xong.')]
    skills.skillText.mockResolvedValue('Bản mới')
    await panel.press(askUniText('vi', 'askUniV2AskAgain'))

    expect(server.starts).toHaveLength(2)
    expect(server.starts[1]).toMatchObject({
      question: 'câu hai',
      skills: [{ name: 'mau', text: 'Bản mới' }],
    })
    expect(box.used.at(-1)).toBe('Vùng B')
  })

  it('will not send more than three skills', async () => {
    const skills = skillApi({ a: '1', b: '2', c: '3', d: '4' })
    const asked = msg('m1', 'user', 'viết giúp', { skillNames: ['a', 'b', 'c', 'd'] })
    const { host, server } = fakeHost({ ...BOUND, messages: [asked, msg('m2', 'assistant', 'X')] })
    panel = await mountPanel({ host, editor: editor(), skills })
    await panel.press(askUniText('vi', 'askUniV2Regenerate'))

    expect(server.starts).toEqual([])
    expect(panel.text()).toContain(vt('skillsTooLong'))
  })

  it('asks the turn just answered again with its own skills', async () => {
    const skills = skillApi({ mau: 'Viết theo mẫu' })
    const { host, server } = fakeHost(BOUND, [answer('một'), answer('hai')])
    panel = await mountPanel({ host, editor: editor(), skills })
    await choose('mau')
    await panel.say('viết giúp')
    const regenerate = [...panel.el.querySelectorAll<HTMLButtonElement>('button')].filter(
      (b) => b.getAttribute('aria-label') === askUniText('vi', 'askUniV2Regenerate'),
    )
    await act(async () => regenerate.at(-1)!.click())
    await panel.settle()

    expect(server.starts[1]).toMatchObject({
      question: 'viết giúp',
      skills: [{ name: 'mau', text: 'Viết theo mẫu' }],
    })
  })

  it('shows the names of the files a question went with, sent and stored', async () => {
    const first = gate()
    const stored = msg('m1', 'user', 'câu cũ', { fileNames: ['cu.pdf'] })
    const { host, server } = fakeHost(
      { ...BOUND, messages: [stored, msg('m2', 'assistant', 'X')] },
      [answer('một', first.promise)],
    )
    const box = {
      empty: () => true,
      take: () => ({
        files: [`C:\\việc\\${'a'.repeat(300)}.docx`],
        apply: () => {},
        restore: () => {},
      }),
    }
    panel = await mountPanel({ host, editor: editor(), box })
    await panel.say('tóm tắt tệp')

    expect(server.starts[0]!.file_names).toEqual(['a'.repeat(255)])
    const sent = [...panel.el.querySelectorAll('.ai-file-chip')].map((c) => c.textContent)
    expect(sent).toEqual(['cu.pdf', 'a'.repeat(255)])
  })

  // the editor's control gives way first, the model picker next, the mode button last
  it.each([
    ['words', { words: 300, mark: 250, model: 250, mode: 250, wrap: 250 }],
    ['mark', { words: 360, mark: 300, model: 250, mode: 250, wrap: 250 }],
    ['model', { words: 360, mark: 340, model: 300, mode: 250, wrap: 250 }],
    ['mode', { words: 360, mark: 340, model: 320, mode: 300, wrap: 250 }],
    ['wrap', { words: 360, mark: 340, model: 320, mode: 310, wrap: 300 }],
  ])('fits the row of keys to its room: %s', async (fit, needed) => {
    const row = (el: HTMLElement): boolean => el.classList.contains('mind-box-row')
    const width = vi
      .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
      .mockImplementation(function (this: HTMLElement) {
        return row(this) ? 300 : 0
      })
    const content = vi
      .spyOn(HTMLElement.prototype, 'scrollWidth', 'get')
      .mockImplementation(function (this: HTMLElement) {
        return row(this) ? needed[this.dataset['fit'] as keyof typeof needed] : 0
      })
    const { host } = fakeHost(BOUND)
    panel = await mountPanel({ host, editor: editor() })

    expect(panel.el.querySelector<HTMLElement>('.mind-box-row')!.dataset['fit']).toBe(fit)
    width.mockRestore()
    content.mockRestore()
  })

  it('fits the row again when a key arrives on its own, as the model picker does', async () => {
    const row = (el: HTMLElement): boolean => el.classList.contains('mind-box-row')
    const width = vi
      .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
      .mockImplementation(function (this: HTMLElement) {
        return row(this) ? 300 : 0
      })
    const content = vi
      .spyOn(HTMLElement.prototype, 'scrollWidth', 'get')
      .mockImplementation(function (this: HTMLElement) {
        if (!row(this)) return 0
        return this.dataset['fit'] === 'words' && this.querySelector('.late') ? 360 : 300
      })
    const { host } = fakeHost(BOUND)
    panel = await mountPanel({ host, editor: editor() })
    const keys = panel.el.querySelector<HTMLElement>('.mind-box-row')!
    expect(keys.dataset['fit']).toBe('words')

    await act(async () => {
      const late = document.createElement('div')
      late.className = 'late'
      keys.querySelector('.mind-box-end')!.prepend(late)
    })

    expect(keys.dataset['fit']).toBe('mark')
    width.mockRestore()
    content.mockRestore()
  })

  it('asks the same question again with the same box and skills', async () => {
    const skills = skillApi({ mau: 'Viết theo mẫu' })
    const box = editorBox()
    const { host, server } = fakeHost(BOUND, [
      { frames: [runFrame(1)], then: 'close' },
      answer('xong'),
    ])
    server.refuse.start = 'ai_provider_error'
    panel = await mountPanel({ host, editor: editor(), skills, box })
    await choose('mau')
    await panel.say('viết giúp')
    server.refuse.start = undefined
    await panel.press(askUniText('vi', 'askUniV2AskAgain'))

    expect(server.starts.at(-1)!.skills).toEqual([{ name: 'mau', text: 'Viết theo mẫu' }])
    expect(box.used).toEqual(['Vùng A', 'Vùng A'])
  })
})
