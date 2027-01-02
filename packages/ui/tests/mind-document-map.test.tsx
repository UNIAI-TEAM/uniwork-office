/** @vitest-environment jsdom */
// A tool of the editor may hand over a mind map: the panel draws the editor's card under the answer
// of that turn, and keeps it while the panel is open (UNI-3062).
import { createElement } from 'react'
import type { MindMapTreeNode, ToolExecution } from '@genoffice/agent-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  answer,
  clientTools,
  editor,
  fakeHost,
  gate,
  mountPanel,
  msg,
  type Mounted,
} from './mind-document-kit'

let panel: Mounted

beforeEach(() => vi.useFakeTimers())
afterEach(async () => {
  await panel.unmount()
  vi.useRealTimers()
})

const card = (tree: MindMapTreeNode) => createElement('div', { 'data-map': '' }, tree.label)
const cards = () => [...panel.el.querySelectorAll('[data-map]')].map((node) => node.textContent)

/** an editor whose tool draws a map named by its call, once `held` lets it go */
function drawing(extra: Partial<ToolExecution> = {}, held?: Promise<void>) {
  const port = editor()
  port.skill.executeTool = async (call) => {
    await held
    return {
      output: 'drawn',
      summary: 'Mind map',
      display: { kind: 'mindmap', tree: { label: String(call.input.name) } },
      ...extra,
    }
  }
  return port
}

const map = (id: string, name: string) => ({ id, name: 'add_column', input: { name } })

/** one turn that calls the tool for each name and then answers */
async function turn(port = drawing(), names = ['Plan']) {
  const { host } = fakeHost({}, [
    {
      frames: [
        clientTools(
          1,
          1,
          names.map((name, i) => map(`c${i}`, name)),
        ),
      ],
    },
  ])
  host.routes.segments[1] = [answer('Here is the map.')]
  panel = await mountPanel({ host, editor: port }, { mindMapCard: card })
  await panel.say('Draw a mind map')
  return host
}

describe('a mind map in the panel', () => {
  it('stands under the answer of its turn', async () => {
    await turn()
    expect(cards()).toEqual(['Plan'])
    const text = panel.el.querySelector('.askuni-v2-thread')!.textContent!
    expect(text.indexOf('Here is the map.')).toBeLessThan(text.indexOf('Plan'))
  })

  it('draws each map of the turn', async () => {
    await turn(drawing(), ['Plan', 'Risks'])
    expect(cards()).toEqual(['Plan', 'Risks'])
  })

  it('stays under its answer once the history holds it, after the next question too', async () => {
    const { host } = fakeHost({}, [{ frames: [clientTools(1, 1, [map('c0', 'Plan')])] }])
    host.routes.segments[1] = [answer('Here is the map.')]
    panel = await mountPanel({ host, editor: drawing() }, { mindMapCard: card })
    // what the server has stored once the answer is in
    host.open.mockResolvedValue({
      conversation: { id: 'C1', title: 'Plan' },
      messages: [msg('U1', 'user', 'Draw a mind map'), msg('M1', 'assistant', 'Here is the map.')],
    })
    await panel.say('Draw a mind map')
    await panel.settle(100)
    expect(cards()).toEqual(['Plan'])

    host.routes.segments[0] = [answer('Yes.')]
    await panel.say('And now?')
    expect(cards()).toEqual(['Plan'])
    const under = panel.el.querySelector('.askuni-v2-under')!
    expect(under.previousElementSibling!.textContent).toContain('Here is the map.')
  })

  it('draws none for a tool that failed', async () => {
    await turn(drawing({ isError: true }))
    expect(cards()).toEqual([])
  })

  it('leaves no half card for a turn stopped while the tool ran', async () => {
    const held = gate()
    const { host } = fakeHost({}, [{ frames: [clientTools(1, 1, [map('c0', 'Plan')])] }])
    panel = await mountPanel({ host, editor: drawing({}, held.promise) }, { mindMapCard: card })
    await panel.say('Draw a mind map')
    // Stop takes no press in its first moments
    await panel.settle(500)
    await panel.press('Dừng')
    held.open()
    await panel.settle(100)
    expect(cards()).toEqual([])
  })

  it('draws nothing where the editor has no card', async () => {
    const { host } = fakeHost({}, [{ frames: [clientTools(1, 1, [map('c0', 'Plan')])] }])
    host.routes.segments[1] = [answer('Here is the map.')]
    panel = await mountPanel({ host, editor: drawing() })
    await panel.say('Draw a mind map')
    expect(panel.el.querySelector('.askuni-v2-under')).toBeNull()
  })
})
