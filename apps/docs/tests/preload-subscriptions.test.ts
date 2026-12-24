import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import type { DesktopApi } from '../src/shared/ipc'

const exposed = vi.hoisted(() => new Map<string, unknown>())
const events = new EventEmitter()
vi.mock('electron', () => ({
  ipcRenderer: Object.assign(events, { invoke: vi.fn(), send: vi.fn(), sendSync: vi.fn() }),
  contextBridge: { exposeInMainWorld: (key: string, value: unknown) => exposed.set(key, value) },
  webUtils: { getPathForFile: () => '' },
}))

it('forwards only public arguments and removes only the subscription that was returned', async () => {
  await import('../src/preload/index')
  const desktop = exposed.get('desktop') as DesktopApi
  const first = vi.fn(),
    second = vi.fn(),
    closing = vi.fn(),
    state = vi.fn()
  const off1 = desktop.onRenamedDocx(first)
  const off2 = desktop.onRenamedDocx(second)
  const stopClose = desktop.onCloseCheck(closing)
  const stopState = desktop.onUniworkStateChanged!(state)
  const event = { sender: 'main' }
  const paths = { oldPath: 'first.docx', newPath: 'next.docx' }
  events.emit('docs:renamed', event, paths, 'unused')
  off1()
  events.emit('docs:renamed', event, paths, 'unused')
  events.emit('docs:close-check', event, 'unused')
  events.emit('uniwork:doc-state-changed', event, null)
  events.emit('uniwork:doc-state-changed', event, { path: paths.newPath })
  expect(first.mock.calls).toEqual([[paths]])
  expect(second.mock.calls).toEqual([[paths], [paths]])
  expect(closing.mock.calls).toEqual([[]])
  expect(state.mock.calls).toEqual([[paths.newPath]])
  off2()
  stopClose()
  stopState()
  expect(events.listenerCount('docs:renamed')).toBe(0)
  expect(events.listenerCount('docs:close-check')).toBe(0)
  expect(events.listenerCount('uniwork:doc-state-changed')).toBe(0)
})
