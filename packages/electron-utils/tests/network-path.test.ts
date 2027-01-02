import { describe, expect, it, vi } from 'vitest'

const realpathed = vi.hoisted(() => [] as string[])

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return {
    ...actual,
    realpathSync: vi.fn((path: string) => {
      realpathed.push(path)
      return actual.realpathSync(path)
    }),
  }
})

import { isNetworkPath, mayTouchPath } from '../src/network-path'
import { canReadAttachment, viewHasFile } from '../src/path-grants'

const NETWORK = [
  '//nethost/share/a.png',
  '\\\\nethost\\share\\a.png',
  '\\/nethost/share/a.png',
  '/\\nethost\\share\\a.png',
  '///nethost/share/a.png',
  '\\\\?\\UNC\\nethost\\share\\a.png',
  '//?/UNC/nethost/share/a.png',
]

describe('a path that names another computer', () => {
  it('is known by its words alone', () => {
    for (const path of NETWORK) {
      expect(isNetworkPath(path), path).toBe(true)
      expect(mayTouchPath(path, []), path).toBe(false)
      expect(mayTouchPath(path, ['C:\\work', '/home/me']), path).toBe(false)
    }
    for (const path of ['C:\\work\\a.png', '/home/me/a.png', 'a.png', '../a.png']) {
      expect(mayTouchPath(path, []), path).toBe(true)
    }
  })

  it('may be read inside the folder of a document from that share, and nowhere else', () => {
    const folder = ['\\\\nethost\\share\\docs']
    expect(mayTouchPath('//nethost/share/docs/a.png', folder)).toBe(true)
    expect(mayTouchPath('\\\\nethost\\share\\docs\\pics\\a.png', folder)).toBe(true)
    expect(mayTouchPath('//nethost/share/docs/../other/a.png', folder)).toBe(false)
    expect(mayTouchPath('//nethost/share/docs-old/a.png', folder)).toBe(false)
    expect(mayTouchPath('//nethost/other/docs/a.png', folder)).toBe(false)
    expect(mayTouchPath('//elsewhere/share/docs/a.png', folder)).toBe(false)
    expect(mayTouchPath('//NetHost/Share/Docs/a.png', folder)).toBe(true)
    // a document at the root of the share
    expect(mayTouchPath('//nethost/share/a.png', ['\\\\nethost\\share\\'])).toBe(true)
  })

  it('is not looked up as an attachment nobody gave', () => {
    const view = {}
    for (const path of NETWORK) {
      expect(viewHasFile(view, path), path).toBe(false)
      expect(
        canReadAttachment(view, path, '/home/me/note.md', () => false),
        path,
      ).toBe(false)
    }
    expect(realpathed.filter((path) => path.includes('nethost'))).toEqual([])
  })
})
