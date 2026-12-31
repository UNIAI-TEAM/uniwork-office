// What the committed page really says about its lock: the web's own strip, not a stand-in.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { openShippedPage } from './helpers/uninote-bundle'

const note = {
  id: 'page1',
  workspaceId: 'w1',
  revision: '4',
  title: 'Old',
  content: { type: 'doc', content: [] },
  header: {
    icon: null,
    updatedBy: 'member1',
    updatedAt: '2026-01-01T09:00:00Z',
    visibility: 'restricted',
    viaGrant: false,
    shelved: false,
  },
  actions: { title: 'Old', revision: '4', level: 'edit', share: true },
}
const taken = { reason: 'taken_over', byName: 'Lan' }
const takenSentence = 'Lan đã lấy quyền sửa. Thay đổi chưa lưu của bạn vẫn ở đây.'
const nobody = 'Không còn ai sửa tài liệu này.'

let page: Awaited<ReturnType<typeof openShippedPage>> | undefined
afterEach(() => page?.close())

async function pageWith(
  holder: unknown,
  sentence = takenSentence,
  extra: Record<string, unknown> = {},
) {
  const bridge = {
    load: vi.fn(async () => ({
      ok: true,
      note,
      editable: false,
      holder,
      language: 'vi',
      dark: false,
    })),
    headerDetails: vi.fn(async () => ({
      documentId: 'page1',
      updatedBy: 'member1',
      author: 'Mai',
      access: 'private',
    })),
    dirty: vi.fn(),
    onLock: () => () => {},
    star: vi.fn(async () => false),
    actions: { details: async () => note.actions },
    membership: async () => [],
    ...extra,
  }
  page = await openShippedPage(bridge)
  const doc = page.doc
  await vi.waitFor(() => expect(doc.body.textContent).toContain(sentence), { timeout: 20_000 })
  return {
    text: doc.body.textContent!,
    buttons: [...doc.querySelectorAll('button')].map((b) => b.textContent?.trim()),
  }
}

describe('the lock strip of the shipped page', () => {
  it('does not call a page free while nobody could be asked who has it', async () => {
    const shown = await pageWith({ kind: 'unknown', lost: taken })
    expect(shown.text).not.toContain(nobody)
    expect(shown.text).not.toContain('đang sửa từ')
    expect(shown.buttons).not.toContain('Sửa ngay')
  }, 60_000)

  it('says it is free, and offers to edit, once a read found no lock', async () => {
    const shown = await pageWith({ kind: 'free', lost: taken })
    expect(shown.text).toContain(nobody)
    expect(shown.buttons).toContain('Sửa ngay')
  }, 60_000)

  // the chain main sends: nobody, then a read that failed, then a good one
  it('takes "free" back while who has it cannot be read, and gives it again', async () => {
    let lock: (held: boolean, holder?: unknown) => void = () => {}
    const onLock = (fn: typeof lock) => ((lock = fn), () => {})
    const shown = await pageWith({ kind: 'free', lost: taken }, takenSentence, { onLock })
    expect(shown.buttons).toContain('Sửa ngay')
    const doc = page!.doc
    const offered = () =>
      [...doc.querySelectorAll('button')].some((b) => b.textContent?.trim() === 'Sửa ngay')
    lock(false, { kind: 'unknown', lost: taken })
    await vi.waitFor(() => expect(offered()).toBe(false))
    expect(doc.body.textContent).not.toContain(nobody)
    lock(false, { kind: 'free', lost: taken })
    await vi.waitFor(() => expect(offered()).toBe(true))
  }, 60_000)

  it('offers no edit after the access to the page was lost', async () => {
    const shown = await pageWith(
      { kind: 'unknown', lost: { reason: 'access_lost', byName: null } },
      'Bạn không còn quyền sửa tài liệu này.',
    )
    expect(shown.text).not.toContain(nobody)
    expect(shown.buttons).not.toContain('Sửa ngay')
  }, 60_000)
})
