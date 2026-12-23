import { afterEach, describe, expect, it, vi } from 'vitest'
import { openUniNote } from './helpers/uninote-renderer'

const header = {
  icon: null,
  updatedBy: 'member1',
  updatedAt: '2026-01-01T09:00:00Z',
  visibility: 'restricted' as const,
  viaGrant: false,
  shelved: false,
}
const note = {
  id: 'page1',
  workspaceId: 'w1',
  revision: '4',
  title: 'Old',
  content: { type: 'doc', content: [] },
  header,
  actions: { title: 'Old', revision: '4', level: 'edit', share: true },
}

let open: Awaited<ReturnType<typeof openUniNote>> | undefined
afterEach(() => open?.close())

async function start(extra: Record<string, unknown> = {}) {
  let revision = 4
  const bridge = {
    load: vi.fn(async () => ({ ok: true, note, editable: true, language: 'vi', dark: false })),
    save: vi.fn(async (input: { title: string }) => ({
      ok: true,
      note: { ...note, title: input.title, revision: String(++revision) },
    })),
    headerDetails: vi.fn(async () => ({
      documentId: 'page1',
      updatedBy: 'member1',
      author: 'Mai',
      access: 'private',
    })),
    dirty: vi.fn(),
    onLock: () => () => {},
    actions: {},
    ...extra,
  }
  open = await openUniNote(bridge)
  await vi.waitFor(() => expect(open!.doc.querySelector('[data-title]')).toBeTruthy())
  return { ui: open, bridge }
}

describe('UniNote window', () => {
  it('saves under the untitled name while the title is empty', async () => {
    const { ui, bridge } = await start()
    ui.type('[data-title]', '')
    await vi.waitFor(() => expect(bridge.save).toHaveBeenCalled(), { timeout: 3000 })
    expect(bridge.save.mock.calls[0]![0].title).toBe('documents.detail.untitled')
  })

  it('turns pasted line breaks in the title into spaces', async () => {
    const { ui, bridge } = await start()
    ui.type('[data-title]', 'First line\r\n\nSecond line')
    await vi.waitFor(() => expect(bridge.save).toHaveBeenCalled(), { timeout: 3000 })
    expect(bridge.save.mock.calls[0]![0].title).toBe('First line Second line')
  })

  it('keeps the author under the title across an autosave made offline', async () => {
    const headerDetails = vi
      .fn()
      .mockResolvedValueOnce({
        documentId: 'page1',
        updatedBy: 'member1',
        author: 'Mai',
        access: 'private',
      })
      // Main answers with unknowns when its member and share reads fail.
      .mockResolvedValue({ documentId: 'page1', updatedBy: 'member1', author: null, access: null })
    const { ui, bridge } = await start({ headerDetails })
    await vi.waitFor(() => expect(ui.doc.querySelector('[data-author]')).toBeTruthy())
    ui.type('[data-title]', 'New')
    ui.saveShortcut()
    await vi.waitFor(() => expect(bridge.save).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 100))
    expect(ui.doc.querySelector('[data-author]')?.textContent).toBe('Mai')
  })
})
