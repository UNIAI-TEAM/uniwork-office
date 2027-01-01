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
    take(): MindBoxContents | null {
      const taken = held.now
      if (!taken) return null
      held.now = null
      return { apply: () => void used.push(taken), restore: () => void back.push(taken) }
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
