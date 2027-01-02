/** @vitest-environment jsdom */
import type { MindChange, MindEditorPort } from '@genoffice/agent-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import type { AiSettings } from '@genoffice/ai-provider/browser'
import { askUniText } from '../src/strings-ask-uni'
import {
  answer,
  clientTools,
  editor,
  fakeHost,
  mountPanel,
  msg,
  runFrame,
  vt,
  type Mounted,
} from './mind-document-kit'
import type { Follow } from '../../agent-core/tests/mind-fake-server'

// The cards that wait for a press and the mode button (plan section 1.11).

const BOUND = {
  conversation: { id: 'c1', title: 'Tổng hợp quý 4' },
  messages: [msg('m1', 'user', 'câu đầu'), msg('m2', 'assistant', 'Đã tạo tệp.')],
  mode: { mode: 'ask' as const, ceiling: 'auto' as const },
}

const step = (calls: Parameters<typeof clientTools>[2]): Follow => ({
  frames: [runFrame(1), clientTools(2, 1, calls)],
})
const editStep = step([{ id: 'a', name: 'add_column', needs_person: true }])

function previewing(): MindEditorPort<string> & { ran: number } {
  const port = editor(true)
  const counted = {
    ...port,
    ran: 0,
    preview: (): MindChange[] => [{ where: 'Trang Doanh số, cột E', before: '', after: 'T12' }],
    revision: (): string => String(counted.ran),
  }
  const run = port.skill.executeTool
  counted.skill = {
    ...port.skill,
    executeTool: (call, signal) => {
      counted.ran++
      return run(call, signal)
    },
  }
  return counted
}

let panel: Mounted

beforeEach(() => vi.useFakeTimers())
afterEach(async () => {
  await panel.unmount()
  vi.useRealTimers()
})

const card = () => panel.el.querySelector('.mind-doc-review')

describe('mind document review', () => {
  it('draws where, before and after, and edits only once pressed', async () => {
    const port = previewing()
    const { host, server } = fakeHost(BOUND, [editStep])
    server.segments[1] = [answer('Đã thêm.')]
    panel = await mountPanel({ host, editor: port })
    await panel.say('Thêm cột tháng 12')

    expect(card()?.textContent).toContain(vt('reviewTitle'))
    expect(card()?.textContent).toContain('Trang Doanh số, cột E')
    expect(card()?.querySelector('ins')?.textContent).toContain('T12')
    expect(port.ran).toBe(0)
    await panel.press(vt('apply'))
    expect(port.ran).toBe(1)
    expect(card()).toBeNull()
  })

  it('says which edits of the card were made and which were not', async () => {
    const port = previewing()
    const { host, server } = fakeHost(BOUND, [
      step([
        { id: 'a', name: 'add_column', needs_person: true },
        { id: 'b', name: 'add_column', needs_person: true },
      ]),
    ])
    server.segments[1] = [answer('Mới thêm được một cột.')]
    vi.spyOn(server, 'stillWaiting').mockImplementation(async () => port.ran === 0)
    panel = await mountPanel({ host, editor: port })
    await panel.say('Thêm hai cột')
    await panel.press(vt('apply'))

    expect(port.ran).toBe(1)
    const work = panel.el.querySelector('.mind-doc-work')!
    const [made, left] = work.querySelectorAll('ul')
    expect(made?.textContent).toBe('Đã thêm cột T12')
    expect(left?.textContent).toBe('Trang Doanh số, cột E')
    expect(work.textContent).toContain(vt('notChanged'))
  })

  it('a typed message waits while a card waits', async () => {
    const { host, server } = fakeHost(BOUND, [editStep])
    server.segments[1] = [answer('Đã thêm.')]
    server.segments[0]!.push(answer('Vâng.'))
    panel = await mountPanel({ host, editor: previewing() })
    await panel.say('Thêm cột tháng 12')
    await panel.say('Rồi vẽ biểu đồ')
    await panel.settle(30_000)

    expect(server.starts).toHaveLength(1)
    await panel.press(vt('apply'))
    await panel.settle(5_000)
    expect(server.starts.map((s) => s.question)).toEqual(['Thêm cột tháng 12', 'Rồi vẽ biểu đồ'])
  })

  it('locks the card when the chat moves', async () => {
    const port = previewing()
    const { host, server } = fakeHost(BOUND, [editStep])
    panel = await mountPanel({ host, editor: port })
    await panel.say('Thêm cột')
    server.refuse.beat = 'mind_moved'
    await panel.settle(20_000)

    expect(panel.text()).toContain(vt('moved'))
    expect(panel.button(vt('apply'))?.disabled).toBe(true)
    expect(port.ran).toBe(0)
  })

  it('shows a plan once and follows it on one press', async () => {
    const plan = { steps: [{ where: 'Cột E', what: 'Thêm tháng 12' }] }
    const { host, server } = fakeHost(BOUND, [
      step([{ id: 'p', name: 'present_plan', input: plan, needs_person: true }]),
    ])
    server.segments[1] = [answer('Xong.')]
    panel = await mountPanel({ host, editor: previewing() })
    await panel.say('Thêm cột tháng 12')

    expect(card()?.textContent).toContain(vt('planTitle'))
    expect(card()?.textContent).toContain('Cột E')
    expect(card()?.textContent).toContain('Thêm tháng 12')
    // it waits for the person: nothing says Mind is thinking
    expect(panel.text()).not.toContain(askUniText('vi', 'askUniThinking'))
    await panel.press(vt('follow'))
    expect(server.sent[0]!.results[0]!.content).toMatch(/^The person approved this plan/)
    expect(card()).toBeNull()
  })

  const modelBridge = {
    getSettings: async () =>
      ({
        uniworkModel: 'openai/served',
        uniworkModels: ['anthropic/claude-x', 'openai/gpt-y'],
        uniworkEfforts: ['low', 'high'],
      }) as AiSettings,
  }
  const pick = async (selector: string) => {
    await act(async () => panel.el.querySelector<HTMLElement>(selector)!.click())
  }

  it('stands the model picker beside the mode button, and asks with the chosen model', async () => {
    const { host, server } = fakeHost(BOUND, [answer('x')])
    server.segments[0]!.push(answer('y'), answer('z'))
    panel = await mountPanel({ host, editor: previewing() }, { modelBridge })
    const row = panel.el.querySelector('.mind-box-end')!
    const mode = row.querySelector('.askuni-mode-trigger')!
    const chip = row.querySelector('.ai-model-chip')!

    expect(mode.compareDocumentPosition(chip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await panel.say('một')
    expect(server.starts[0]).toMatchObject({ model: '', effort: 'low' })

    await pick('.ai-model-chip')
    await pick('[data-uniwork-model="anthropic/claude-x"]')
    await pick('[data-uniwork-effort="high"]')
    await panel.say('hai')
    expect(server.starts[1]).toMatchObject({ model: 'anthropic/claude-x', effort: 'high' })

    // an editor's own question stands where the box was: the chip goes, and its pick stays
    await panel.render({ asking: createElement('p', null, '?') })
    expect(panel.el.querySelector('.ai-model-chip')).toBeNull()
    await panel.render({ asking: undefined })
    await panel.say('ba')
    expect(server.starts[2]).toMatchObject({ model: 'anthropic/claude-x', effort: 'high' })
    expect(panel.el.querySelector('.ai-model-chip')?.textContent).toContain('claude')
  })

  it('saves the mode the person picks', async () => {
    const { host } = fakeHost(BOUND)
    panel = await mountPanel({ host, editor: previewing() })
    const trigger = panel.el.querySelector<HTMLButtonElement>('.askuni-mode-trigger')!
    expect(trigger.textContent).toContain('Hỏi trước khi sửa')
    await panel.press(trigger.getAttribute('aria-label')!)
    // the menu says what the modes do to the document, not to the person's data
    const menu = panel.el.querySelector('[role="menu"]')!.textContent
    expect(menu).toContain(vt('modeTitle'))
    expect(menu).toContain(vt('modeAuto'))
    const auto = [...panel.el.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].at(-1)!
    auto.click()
    await panel.settle()

    expect(host.saveMode).toHaveBeenCalledWith('auto')
    expect(panel.el.querySelector('.askuni-mode-trigger')?.textContent).toContain('Tự động')
  })

  it.each([
    [
      'no mode button on a file one can only view',
      { ...BOUND, canEdit: false },
      () => editor(true),
    ],
    ['no mode button before the server tells the mode', { ...BOUND, mode: undefined }, previewing],
  ])('%s', async (_, view, port) => {
    const { host } = fakeHost(view)
    panel = await mountPanel({ host, editor: port() })

    expect(panel.el.querySelector('.askuni-mode-trigger')).toBeNull()
  })

  it('asks with the short card in an editor without a preview, and "no" changes nothing', async () => {
    const { host, server } = fakeHost(BOUND, [editStep])
    server.segments[1] = [answer('Chưa sửa.')]
    const port = editor(true)
    const ran = vi.spyOn(port.skill, 'executeTool')
    panel = await mountPanel({ host, editor: port })
    expect(panel.el.querySelector('.askuni-mode-trigger')).not.toBeNull()
    await panel.say('Thêm cột tháng 12')

    expect(card()?.textContent).toContain(vt('reviewTitle'))
    expect(card()?.textContent).toContain('Thêm cột')
    expect(card()?.querySelector('del, ins')).toBeNull()
    await panel.press(vt('refuse'))
    expect(ran).not.toHaveBeenCalled()
    expect(server.sent[0]!.results[0]!.content).toMatch(/did not agree/)
  })

  it('shows the mode chosen in another window once the person is back', async () => {
    const { host, view } = fakeHost(BOUND)
    panel = await mountPanel({ host, editor: editor(true) })
    const trigger = () => panel.el.querySelector('.askuni-mode-trigger')?.textContent
    expect(trigger()).toContain('Hỏi trước khi sửa')

    view.mode = { mode: 'auto', ceiling: 'auto' }
    await act(async () => void window.dispatchEvent(new Event('focus')))
    await panel.settle()
    expect(trigger()).toContain('Tự động')
  })

  it('says why when the organization lets Mind only read', async () => {
    const { host } = fakeHost({ ...BOUND, mode: { mode: 'ask', ceiling: 'off' } })
    panel = await mountPanel({ host, editor: previewing() })

    expect(panel.el.querySelector('.askuni-mode-trigger')).toBeNull()
    expect(panel.text()).toContain(vt('readOnly'))
  })
})
