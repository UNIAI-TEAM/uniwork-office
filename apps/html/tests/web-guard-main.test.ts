/**
 * The desktop side of a blocked file (UNI-3062): WebRTC of the views that show it, and the
 * session its PDF, Word and print windows load in, which refuses at the network what a policy in
 * the markup does not reach (a navigation).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Details = { url: string; resourceType: string; webContentsId?: number }
type Filter = (details: Details, respond: (r: { cancel: boolean }) => void) => void

const electron = vi.hoisted(() => {
  const state: { filter?: unknown; handled: string[] } = { handled: [] }
  const session = {
    protocol: { handle: (scheme: string) => state.handled.push(scheme) },
    webRequest: {
      onBeforeRequest: (filter: unknown) => {
        state.filter = filter
      },
    },
    setPermissionRequestHandler: () => {},
  }
  return { state, session }
})
vi.mock('electron', () => ({ session: { fromPartition: () => electron.session } }))

import {
  exportSession,
  guardExportContents,
  setPreviewGuard,
  previewGuardOf,
} from '../src/main/web-guard'

function contents(id: number) {
  const listeners = new Map<string, (event: { preventDefault(): void }) => void>()
  return {
    id,
    setWebRTCIPHandlingPolicy: vi.fn(),
    setWindowOpenHandler: vi.fn(),
    on: (name: string, fn: (event: { preventDefault(): void }) => void) => listeners.set(name, fn),
    once: (name: string, fn: () => void) => listeners.set(name, fn),
    emit(name: string) {
      const preventDefault = vi.fn()
      listeners.get(name)?.({ preventDefault })
      return preventDefault
    },
  }
}
type Contents = Parameters<typeof guardExportContents>[0]

describe('the guard of a pushed copy', () => {
  it('keeps WebRTC off unproxied paths while the copy is guarded, in every view of it', () => {
    const owner = contents(1)
    const present = contents(2)
    const views = () => [present as unknown as Contents]
    setPreviewGuard(owner as unknown as Contents, undefined, views)
    expect(owner.setWebRTCIPHandlingPolicy).not.toHaveBeenCalled()
    setPreviewGuard(owner as unknown as Contents, { sites: ['https://a.example.com'] }, views)
    setPreviewGuard(owner as unknown as Contents, { sites: ['https://a.example.com'] }, views)
    for (const view of [owner, present])
      expect(view.setWebRTCIPHandlingPolicy.mock.calls).toEqual([['disable_non_proxied_udp']])
    expect(previewGuardOf(1)).toEqual({ sites: ['https://a.example.com'] })
    setPreviewGuard(owner as unknown as Contents, undefined, views)
    expect(owner.setWebRTCIPHandlingPolicy).toHaveBeenLastCalledWith('default')
    expect(previewGuardOf(1)).toBeUndefined()
  })
})

describe('the export session', () => {
  let filter: Filter
  const allowed = (url: string, resourceType = 'image', webContentsId: number | undefined = 7) => {
    let cancel: boolean | undefined
    filter({ url, resourceType, webContentsId }, (r) => (cancel = r.cancel))
    return cancel === false
  }

  beforeEach(() => {
    exportSession(async () => new Response())
    filter = electron.state.filter as Filter
  })

  it('serves the document files and loads the allowed sites alone', () => {
    const wc = contents(7)
    guardExportContents(wc as unknown as Contents, { sites: ['https://a.example.com'] })
    expect(electron.state.handled).toEqual(['html-asset'])
    expect(allowed('file:///tmp/x/export.html', 'mainFrame')).toBe(true)
    // the same file again (a wider page is loaded twice), no other file, no file as a part of it
    expect(allowed('file:///tmp/x/export.html', 'mainFrame')).toBe(true)
    expect(allowed('file:///tmp/x/other.html', 'mainFrame')).toBe(false)
    expect(allowed('file://server/share/a.png')).toBe(false)
    expect(allowed('html-asset://local/docs/a.png')).toBe(true)
    expect(allowed('data:image/png;base64,AA')).toBe(true)
    expect(allowed('https://a.example.com/a.png')).toBe(true)
    expect(allowed('https://b.example.com/a.png')).toBe(false)
    expect(allowed('http://a.example.com/a.png')).toBe(false)
    expect(allowed('wss://a.example.com/s', 'webSocket')).toBe(false)
    expect(allowed('https://b.example.com/?d=1', 'mainFrame')).toBe(false)
    expect(allowed('https://a.example.com/a.png', 'image', 99)).toBe(false)
    expect(wc.setWebRTCIPHandlingPolicy).toHaveBeenCalledWith('disable_non_proxied_udp')
    expect(wc.emit('will-navigate')).toHaveBeenCalled()
    const handler = wc.setWindowOpenHandler.mock.calls[0]![0] as () => unknown
    expect(handler()).toEqual({ action: 'deny' })
    wc.emit('destroyed')
    expect(allowed('data:text/plain,x')).toBe(false)
  })
})
