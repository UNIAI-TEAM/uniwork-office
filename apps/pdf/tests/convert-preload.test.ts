import { beforeAll, describe, expect, it, vi } from 'vitest'
import { PDF_CHANNELS, type PdfApi } from '../src/shared/ipc'

const bridge = vi.hoisted(() => ({
  exposed: new Map<string, unknown>(),
  listeners: new Map<string, (...args: unknown[]) => void>(),
  invoke: vi.fn(async () => undefined),
}))
vi.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld: (key: string, api: unknown) => bridge.exposed.set(key, api),
  },
  ipcRenderer: {
    invoke: bridge.invoke,
    on: (key: string, listener: (...args: unknown[]) => void) =>
      bridge.listeners.set(key, listener),
    removeListener: (key: string) => bridge.listeners.delete(key),
  },
}))
vi.mock('@genoffice/electron-utils/drop-open', () => ({ installDropOpenBridge: () => {} }))

beforeAll(async () => {
  await import('../src/preload/index')
})

describe('ordinary PDF text conversion preload events', () => {
  it.each(['md', 'html'] as const)(
    'forwards the %s command, progress and completion',
    async (format) => {
      const api = bridge.exposed.get('pdfApi') as PdfApi
      await api.convertOffice(format)
      expect(bridge.invoke).toHaveBeenLastCalledWith(PDF_CHANNELS.convertOffice, format)
      const received = vi.fn()
      const off = api.onConvertProgress(received)
      const receive = bridge.listeners.get(PDF_CHANNELS.convertProgress)!
      receive({}, { format, page: 1, total: 2 })
      receive({}, { format, page: 2, total: 2, done: true })
      expect(received.mock.calls).toEqual([
        [{ format, page: 1, total: 2 }],
        [{ format, page: 2, total: 2, done: true }],
      ])
      off()
      expect(bridge.listeners.has(PDF_CHANNELS.convertProgress)).toBe(false)
    },
  )
})
