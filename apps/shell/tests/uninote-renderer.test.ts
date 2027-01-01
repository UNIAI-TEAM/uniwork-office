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
    askMind: vi.fn(),
    star: vi.fn(async () => false),
    setStar: vi.fn(async () => true),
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

  it('stops showing Private after a grant when the new share list cannot be read', async () => {
    const headerDetails = vi
      .fn()
      .mockResolvedValueOnce({
        documentId: 'page1',
        updatedBy: 'member1',
        author: 'Mai',
        access: 'private',
      })
      .mockResolvedValue({ documentId: 'page1', updatedBy: 'member1', author: null, access: null })
    const details = { ...note.actions, invite: true }
    const actions = {
      details: async () => details,
      access: async () => ({ details, level: 'manage', grants: [] }),
      people: async () => [{ id: 'person', name: 'Lan' }],
      invite: vi.fn(async () => 'granted'),
    }
    const { ui } = await start({ actions, headerDetails })
    const chip = () => ui.doc.querySelector('[data-access]')?.textContent
    await vi.waitFor(() => expect(chip()).toBe('private'))

    ui.press('Chia sẻ')
    await vi.waitFor(() => expect(ui.doc.querySelector('dialog input')).toBeTruthy())
    ui.type('dialog input', 'Lan')
    await vi.waitFor(() => ui.press('Tìm người'))
    await vi.waitFor(() => expect(ui.doc.querySelector('dialog select')).toBeTruthy())
    ui.type('dialog select', 'person')
    await new Promise((r) => setTimeout(r, 50))
    ui.press('Cấp quyền xem')
    await vi.waitFor(() => expect(headerDetails).toHaveBeenCalledTimes(2))
    await new Promise((r) => setTimeout(r, 50))

    expect(actions.invite).toHaveBeenCalledWith('Lan', 'person')
    expect(chip()).toBeUndefined()
    expect(ui.doc.querySelector('[data-author]')?.textContent).toBe('Mai')
  })

  it('shows visibility as a label and dates in the reader language', async () => {
    const created = '2026-03-05T08:30:00.000Z'
    const actions = {
      details: async () => ({ ...note.actions, visibility: 'restricted', created }),
      history: async () => ({ items: [{ number: 1, label: null, created }], next: null }),
    }
    const { ui } = await start({ actions })
    const shown = () => ui.doc.querySelector('dialog')?.textContent ?? ''
    const local = new Date(created).toLocaleString('vi')

    ui.press('Chi tiết')
    // "Private" would be wrong once somebody has been given access
    await vi.waitFor(() => expect(shown()).toContain('Hạn chế'))
    expect(shown()).toContain(local)
    expect(shown()).not.toContain(created)

    ui.press('Đóng')
    ui.doc.querySelector('dialog')!.dispatchEvent(new ui.doc.defaultView!.Event('close'))
    await vi.waitFor(() => expect(shown()).toBe(''))
    ui.press('Lịch sử phiên bản')
    await vi.waitFor(() => expect(shown()).toContain(local))
    expect(shown()).not.toContain(created)
  })
})

describe('UniNote in a tab', () => {
  it('asks the shell for Documents when the back arrow is pressed, and stays open', async () => {
    const back = vi.fn()
    const { ui } = await start({ back })
    ui.navigation().back()
    ui.navigation().push('/documents')
    expect(back).toHaveBeenCalledTimes(2)
    expect(ui.doc.querySelector('[data-title]')).toBeTruthy()
  })

  it('follows a change of the app language', async () => {
    let change: (language: string) => void = () => {}
    const { ui } = await start({
      onLanguage: (fn: (language: string) => void) => {
        change = fn
        return () => {}
      },
    })
    expect(ui.doc.documentElement.lang).toBe('vi')
    ui.type('[data-title]', 'Unsaved')
    change('en')
    await vi.waitFor(() => expect(ui.doc.documentElement.lang).toBe('en'))
    expect((ui.doc.querySelector('[data-title]') as HTMLTextAreaElement).value).toBe('Unsaved')
  })
})

describe('UniNote saving as the web does', () => {
  it('waits two seconds after typing stops', async () => {
    const { ui, bridge } = await start()
    ui.type('[data-title]', 'New')
    await new Promise((r) => setTimeout(r, 1500))
    expect(bridge.save).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(bridge.save).toHaveBeenCalledTimes(1), { timeout: 2000 })
  })

  it('writes at once when the shell saves before closing, and says whether it worked', async () => {
    let flush: () => Promise<boolean> = async () => false
    const save = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, error: 'server_error' })
      .mockResolvedValue({ ok: true, note: { ...note, title: 'New', revision: '5' } })
    const { ui, bridge } = await start({
      save,
      onFlush: (fn: () => Promise<boolean>) => {
        flush = fn
        return () => {}
      },
    })
    ui.type('[data-title]', 'New')
    expect(await flush()).toBe(false)
    expect(await flush()).toBe(true)
    expect(bridge.save).toHaveBeenCalledTimes(2)
  })
})

describe("UniNote's header, as the web's", () => {
  const loaded = (mind: boolean) =>
    vi.fn(async () => ({ ok: true, note, mind, editable: true, language: 'vi', dark: false }))
  const button = (ui: Awaited<ReturnType<typeof start>>['ui'], label: string) =>
    [...ui.doc.querySelectorAll('button')].find(
      (b) => b.getAttribute('aria-label') === label || b.textContent === label,
    )

  it('asks Mind about the page where Mind can take a document', async () => {
    const { ui, bridge } = await start({ load: loaded(true) })
    ui.press('documents.quickView.askMind.button')
    expect(bridge.askMind).toHaveBeenCalled()
  })

  it('leaves "Hỏi Mind" out where it cannot', async () => {
    const { ui } = await start({ load: loaded(false) })
    expect(button(ui, 'documents.quickView.askMind.button')).toBeUndefined()
  })

  it('stars the page once the server says it did', async () => {
    const { ui, bridge } = await start()
    const add = 'documents.comments.favorite_add'
    await vi.waitFor(() => expect(button(ui, add)?.disabled).toBe(false))
    ui.press(add)
    expect(bridge.setStar).toHaveBeenCalledWith(true)
    await vi.waitFor(() => expect(button(ui, 'documents.comments.favorite_remove')).toBeDefined())
  })

  it('claims no star when the list cannot be read', async () => {
    const star = vi.fn(async () => null)
    const { ui, bridge } = await start({ star })
    const unavailable = 'documents.comments.favorite_unavailable'
    await vi.waitFor(() => expect(button(ui, unavailable)).toBeDefined())
    ui.press(unavailable)
    expect(star).toHaveBeenCalledTimes(2)
    expect(bridge.setStar).not.toHaveBeenCalled()
  })

  it('opens the discussion from the bar', async () => {
    const discussion = vi.fn(async () => ({ items: [], details: note.actions }))
    const { ui } = await start({ actions: { discussion } })
    ui.press('Thảo luận')
    await vi.waitFor(() => expect(discussion).toHaveBeenCalled())
  })
})

describe("why a page is read only, in the web's strips", () => {
  const readOnly = (extra: Record<string, unknown>) =>
    vi.fn(async () => ({ ok: true, note, editable: false, language: 'vi', dark: false, ...extra }))

  it.each([
    ['view', 'documents.detail.readonly_description'],
    ['comment', 'documents.detail.readonly_comment_description'],
  ])('says so to somebody who may only %s', async (level, key) => {
    const limited = { ...note, editable: false, actions: { ...note.actions, level } }
    const { ui } = await start({ load: readOnly({ note: limited }) })
    expect(ui.doc.querySelector('[data-notice]')?.textContent).toBe(key)
    expect(ui.doc.querySelector('[data-lock]')).toBeNull()
  })

  it('says who is editing', async () => {
    const holder = { kind: 'other', name: 'Bảo', since: '2026-01-01T09:00:00Z' }
    const { ui } = await start({ load: readOnly({ holder }) })
    expect(ui.doc.querySelector('[data-lock="other"]')?.textContent).toBe('Bảo')
    expect(ui.doc.querySelector('[data-notice]')).toBeNull()
  })

  it('takes the page back from my own other window, then reads it again', async () => {
    const load = readOnly({ holder: { kind: 'self' } })
    const editHere = vi.fn(async () => true)
    const { ui } = await start({ load, editHere })
    ui.press('editHere')
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2))
    expect(editHere).toHaveBeenCalledTimes(1)
  })

  // what arrives replaces the editor, so nothing may be taken in until it has
  it.each([
    ['arrives', true],
    ['fails', false],
  ])('stays read only while the page is read again, until the read %s', async (_, ok) => {
    let lock: (held: boolean, holder?: unknown) => void = () => {}
    const onLock = (fn: typeof lock) => ((lock = fn), () => {})
    let answer: (value: unknown) => void = () => {}
    const load = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        note,
        editable: false,
        holder: { kind: 'self' },
        language: 'vi',
        dark: false,
      })
      .mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    const { ui, bridge } = await start({ load, onLock, editHere: vi.fn(async () => true) })
    ui.press('editHere')
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2))
    lock(true, null)
    await new Promise((r) => setTimeout(r, 50))
    ui.type('[data-title]', 'Typed')
    await new Promise((r) => setTimeout(r, 50))
    expect(ui.editor().editable).toBe(false)
    expect(bridge.dirty).not.toHaveBeenCalledWith(true, expect.anything())
    answer(
      ok
        ? { ok: true, note, editable: true, language: 'vi', dark: false }
        : { ok: false, error: 'server_error' },
    )
    await vi.waitFor(() => expect(ui.editor().editable).toBe(true))
  })

  // taking the page back must not put the server's text over work nobody saved
  it('keeps a restored draft when the page is taken back, and saves it', async () => {
    const load = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        note,
        draft: { title: 'Typed', icon: null, content: note.content, revision: '4' },
        editable: false,
        holder: { kind: 'self' },
        language: 'vi',
        dark: false,
      })
      .mockResolvedValue({ ok: true, note, editable: true, language: 'vi', dark: false })
    const { ui, bridge } = await start({ load, editHere: vi.fn(async () => true) })
    ui.press('editHere')
    await vi.waitFor(() => expect(bridge.save).toHaveBeenCalledTimes(1), { timeout: 3000 })
    expect(bridge.save.mock.calls[0]![0]).toMatchObject({ title: 'Typed', revision: '4' })
    expect(load).toHaveBeenCalledTimes(1)
    expect(ui.doc.querySelector('[data-title]')).toHaveProperty('value', 'Typed')
  })

  it('keeps what was typed when the lock was lost and taken back', async () => {
    let lock: (held: boolean, holder?: unknown) => void = () => {}
    const onLock = (fn: typeof lock) => ((lock = fn), () => {})
    // the page moved while somebody else held it
    const save = vi.fn(async () => ({ ok: false, error: 'conflict', currentRevision: '7' }))
    const { ui, bridge } = await start({ onLock, save, editHere: vi.fn(async () => true) })
    ui.type('[data-title]', 'Typed')
    lock(false, { kind: 'self' })
    await vi.waitFor(() => expect(ui.doc.querySelector('[data-lock]')).toBeTruthy())
    ui.press('editHere')
    await vi.waitFor(() => expect(save).toHaveBeenCalled(), { timeout: 3000 })
    expect(bridge.load).toHaveBeenCalledTimes(1)
    expect(ui.doc.querySelector('[data-title]')).toHaveProperty('value', 'Typed')
    // after the first read the page was never called saved
    expect(bridge.dirty.mock.calls.slice(1).map((c) => c[0])).not.toContain(false)
    expect(bridge.dirty).toHaveBeenLastCalledWith(true, expect.objectContaining({ title: 'Typed' }))
  })

  it('writes the words waiting on the page when the right comes back by itself', async () => {
    let lock: (held: boolean, holder?: unknown) => void = () => {}
    const onLock = (fn: typeof lock) => ((lock = fn), () => {})
    const { ui, bridge } = await start({ onLock })
    ui.type('[data-title]', 'Typed')
    // a sign-out that was refused: the right goes and comes back with nothing to press
    lock(false, null)
    // the pause after typing passes while there is no right
    await new Promise((r) => setTimeout(r, 2300))
    expect(bridge.save).not.toHaveBeenCalled()
    lock(true, null)
    await vi.waitFor(() => expect(bridge.save).toHaveBeenCalledTimes(1), { timeout: 3000 })
  }, 10_000)

  it('saves after a refusal for a lost lock once the lock is back', async () => {
    let lock: (held: boolean, holder?: unknown) => void = () => {}
    const onLock = (fn: typeof lock) => ((lock = fn), () => {})
    const save = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, error: 'edit_lock_lost' })
      .mockResolvedValue({ ok: true, note: { ...note, revision: '5' } })
    const { ui } = await start({ onLock, save })
    ui.type('[data-title]', 'Typed')
    ui.saveShortcut()
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    await new Promise((r) => setTimeout(r, 50))
    expect(ui.editor().editable).toBe(false)
    lock(true, null)
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2), { timeout: 3000 })
  })

  it('says why the lock was lost, and offers to edit again', async () => {
    let lock: (held: boolean, holder?: unknown) => void = () => {}
    const onLock = (fn: typeof lock) => ((lock = fn), () => {})
    const { ui } = await start({ onLock })
    lock(false, { kind: 'free', lost: { reason: 'expired', byName: '' } })
    await vi.waitFor(() =>
      expect(ui.doc.querySelector('[data-lock="unheld"]')?.getAttribute('data-lost')).toBe(
        'expired',
      ),
    )
  })

  it('offers to edit once nobody holds the page any more', async () => {
    let lock: (held: boolean, holder?: unknown) => void = () => {}
    const onLock = (fn: typeof lock) => ((lock = fn), () => {})
    const { ui } = await start({ load: readOnly({ holder: { kind: 'other' } }), onLock })
    lock(false, { kind: 'free' })
    await vi.waitFor(() => expect(ui.doc.querySelector('[data-lock="unheld"]')).toBeTruthy())
  })
})

describe('a picture that is not in yet', () => {
  const selfElsewhere = () =>
    vi.fn(async () => ({
      ok: true,
      note,
      editable: false,
      holder: { kind: 'self' },
      language: 'vi',
      dark: false,
    }))

  it.each([
    ['on its way', { uploading: 1, failed: 0 }],
    ['failed', { uploading: 0, failed: 1 }],
  ])('keeps the editor when the page is taken back with a picture %s', async (_, pending) => {
    const load = selfElsewhere()
    const editHere = vi.fn(async () => true)
    const { ui } = await start({ load, editHere })
    ui.editor().onPendingUploadsChange(pending)
    ui.press('editHere')
    await vi.waitFor(() => expect(ui.editor().editable).toBe(true))
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('is waited for before the page is left', async () => {
    let leave: () => Promise<boolean> = async () => false
    const onFlush = (fn: typeof leave) => ((leave = fn), () => {})
    const { ui, bridge } = await start({ onFlush })
    ui.editor().onPendingUploadsChange({ uploading: 1, failed: 0 })
    let left: boolean | undefined
    const leaving = leave().then((value) => (left = value))
    await new Promise((r) => setTimeout(r, 300))
    expect(left).toBeUndefined()
    ui.editor().onChange({ type: 'doc', content: [{ type: 'paragraph' }] })
    ui.editor().onPendingUploadsChange({ uploading: 0, failed: 0 })
    await leaving
    expect(left).toBe(true)
    expect(bridge.save).toHaveBeenCalledTimes(1)
  })
})

describe('the flags of a page, when things overlap', () => {
  const RELOAD = 'Tải bản trên máy chủ'
  const wait = (ms = 50) => new Promise((r) => setTimeout(r, ms))
  const opened = { ok: true, note, editable: true, language: 'vi', dark: false }

  /** a page whose right is gone with words on it, so it offers to load the server's copy */
  async function lostWithWords(extra: Record<string, unknown> = {}) {
    let lock: (held: boolean, holder?: unknown) => void = () => {}
    const onLock = (fn: typeof lock) => ((lock = fn), () => {})
    let answer: (value: unknown) => void = () => {}
    const load = vi
      .fn()
      .mockResolvedValueOnce(opened)
      .mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    const page = await start({ load, onLock, ...extra })
    page.ui.type('[data-title]', 'Given up')
    lock(false, null)
    await vi.waitFor(() => expect(page.ui.doc.querySelector('[role="alert"]')).toBeTruthy())
    return {
      ...page,
      load,
      lock: (held: boolean) => lock(held, null),
      answer: (value: unknown) => answer(value),
    }
  }

  it('reads the server copy once, however often it is asked for', async () => {
    const { ui, load, answer } = await lostWithWords()
    ui.press(RELOAD)
    ui.press(RELOAD)
    await wait()
    expect(load).toHaveBeenCalledTimes(2)
    answer(opened)
    await wait()
    ui.type('[data-title]', 'Written after')
    await wait()
    expect(ui.doc.querySelector('[data-title]')).toHaveProperty('value', 'Written after')
  })

  it('writes nothing of dropped words when the lock is back before the read is', async () => {
    const { ui, bridge, lock, answer } = await lostWithWords()
    ui.press(RELOAD)
    await wait()
    lock(true)
    await wait(2300)
    expect(bridge.save).not.toHaveBeenCalled()
    answer(opened)
    await wait(2300)
    expect(bridge.save).not.toHaveBeenCalled()
  }, 10_000)

  it('gives the editor its right to save back only when the read failed', async () => {
    const { ui, bridge, lock, answer } = await lostWithWords()
    ui.press(RELOAD)
    await wait()
    lock(true)
    answer({ ok: false, error: 'server_error' })
    await vi.waitFor(() => expect(bridge.save).toHaveBeenCalledTimes(1), { timeout: 3000 })
  })

  /** a page whose save met a newer version, its dialog put aside */
  async function conflicted() {
    let lock: (held: boolean, holder?: unknown) => void = () => {}
    const onLock = (fn: typeof lock) => ((lock = fn), () => {})
    const save = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, error: 'conflict', currentRevision: '7' })
      .mockResolvedValue({ ok: true, note: { ...note, revision: '8' } })
    const latest = async () => ({ ...note, revision: '7', editable: true })
    const page = await start({ onLock, save, latest })
    page.ui.type('[data-title]', 'Mine')
    page.ui.saveShortcut()
    await vi.waitFor(() => expect(page.ui.doc.querySelector('[data-conflict]')).toBeTruthy())
    return { ...page, save, lock: (held: boolean) => lock(held, null) }
  }
  const phase = (ui: { doc: Document }) =>
    ui.doc.querySelector('[data-save]')?.getAttribute('data-save')

  it('keeps a conflict put aside solvable when the lock goes and comes back', async () => {
    const { ui, lock } = await conflicted()
    ui.press('putAside')
    lock(false)
    await wait()
    expect(phase(ui)).toBe('conflict')
    // and says that the page may not be written meanwhile
    expect(ui.doc.querySelector('[role="alert"]')).toBeTruthy()
    lock(true)
    await wait()
    expect(phase(ui)).toBe('conflict')
    ui.press('resolve')
    await vi.waitFor(() => expect(ui.doc.querySelector('[data-conflict]')).toBeTruthy())
  })

  it('writes "keep mine", chosen without the lock, once the lock is back', async () => {
    const { ui, save, lock } = await conflicted()
    lock(false)
    await wait()
    ui.press('readBase')
    await wait()
    ui.press('keepMine')
    await wait(2300)
    expect(save).toHaveBeenCalledTimes(1)
    lock(true)
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2), { timeout: 3000 })
    expect(save.mock.calls[1]![0]).toMatchObject({ title: 'Mine', revision: '7' })
  }, 10_000)
})

describe('words given up while the window is still closing', () => {
  const body = { type: 'doc', content: [{ type: 'paragraph' }] }
  const later = () => new Promise((r) => setTimeout(r, 2300))
  async function givenUp() {
    let hold: (on: boolean) => void = () => {}
    const onHold = (fn: typeof hold) => ((hold = fn), () => {})
    const opened = await start({ onHold })
    opened.ui.type('[data-title]', 'Given up')
    hold(true)
    return { ...opened, hold: (on: boolean) => hold(on) }
  }

  it('are not written by the page, until the close is called off', async () => {
    const { bridge, hold } = await givenUp()
    await later()
    expect(bridge.save).not.toHaveBeenCalled()
    hold(false)
    await vi.waitFor(() => expect(bridge.save).toHaveBeenCalledTimes(1), { timeout: 3000 })
  }, 10_000)

  it('stay unwritten when a picture lands, until the person goes on', async () => {
    const { ui, bridge } = await givenUp()
    ui.editor().onPendingUploadsChange({ uploading: 1, failed: 0 })
    ui.editor().onChange(body)
    ui.editor().onPendingUploadsChange({ uploading: 0, failed: 0 })
    await later()
    expect(bridge.save).not.toHaveBeenCalled()
    ui.keyDown('[data-title]')
    ui.type('[data-title]', 'Went on')
    await vi.waitFor(() => expect(bridge.save).toHaveBeenCalledTimes(1), { timeout: 3000 })
  }, 10_000)

  it('are written when asked to save after all', async () => {
    let leave: () => Promise<boolean> = async () => false
    let hold: (on: boolean) => void = () => {}
    const onFlush = (fn: typeof leave) => ((leave = fn), () => {})
    const onHold = (fn: typeof hold) => ((hold = fn), () => {})
    const { ui, bridge } = await start({ onFlush, onHold })
    ui.type('[data-title]', 'Given up')
    hold(true)
    expect(await leave()).toBe(true)
    expect(bridge.save).toHaveBeenCalledTimes(1)
  })
})

describe('pictures on their way', () => {
  const body = { type: 'doc', content: [{ type: 'paragraph' }] }

  it('saves once the picture has landed, not before', async () => {
    const { ui, bridge } = await start()
    ui.editor().onPendingUploadsChange({ uploading: 1, failed: 0 })
    ui.editor().onChange(body)
    ui.saveShortcut()
    expect(bridge.save).not.toHaveBeenCalled()
    ui.editor().onPendingUploadsChange({ uploading: 0, failed: 0 })
    await vi.waitFor(() => expect(bridge.save).toHaveBeenCalledTimes(1), { timeout: 3000 })
  })

  it('saves the words but does not let the page be left while a picture has failed', async () => {
    let leave: () => Promise<boolean> = async () => true
    const onFlush = (fn: typeof leave) => ((leave = fn), () => {})
    const { ui, bridge } = await start({ onFlush })
    ui.editor().onPendingUploadsChange({ uploading: 0, failed: 1 })
    ui.editor().onChange(body)
    expect(await leave()).toBe(false)
    expect(bridge.save).toHaveBeenCalledTimes(1)
    // the person drops the picture on the page: nothing is held back any more
    ui.editor().onPendingUploadsChange({ uploading: 0, failed: 0 })
    expect(await leave()).toBe(true)
  })

  it('saves the text around a picture that failed and still calls the page unsaved', async () => {
    const { ui, bridge } = await start()
    ui.editor().onPendingUploadsChange({ uploading: 0, failed: 1 })
    ui.editor().onChange(body)
    ui.saveShortcut()
    await vi.waitFor(() => expect(bridge.save).toHaveBeenCalledTimes(1))
    // with the revision those words are now saved on: what a sign-out keeps
    await vi.waitFor(() =>
      expect(bridge.dirty).toHaveBeenLastCalledWith(
        true,
        expect.objectContaining({ content: body, revision: '5' }),
      ),
    )
  })
})

describe('a choice made in the conflict box while the server page is on its way', () => {
  const wait = (ms = 50) => new Promise((r) => setTimeout(r, ms))
  const opened = { ok: true, note, editable: true, language: 'vi', dark: false }

  async function loading() {
    let answer: (value: unknown) => void = () => {}
    const load = vi
      .fn()
      .mockResolvedValueOnce(opened)
      .mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    const save = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, error: 'conflict', currentRevision: '7' })
      .mockResolvedValue({ ok: true, note: { ...note, revision: '8' } })
    const latest = async () => ({ ...note, revision: '7', editable: true })
    const page = await start({ load, save, latest })
    page.ui.type('[data-title]', 'Mine')
    page.ui.saveShortcut()
    await vi.waitFor(() => expect(page.ui.doc.querySelector('[data-conflict]')).toBeTruthy())
    page.ui.press('readBase')
    await wait()
    page.ui.press('loadServer')
    await wait()
    return { ...page, save, load, answer: (value: unknown) => answer(value) }
  }
  const box = (ui: { doc: Document }) => ui.doc.querySelector('[data-conflict]')

  it('is held off: the box waits, and keeping does nothing', async () => {
    const { ui, save, bridge } = await loading()
    expect(box(ui)?.getAttribute('data-pending')).toBe('true')
    bridge.dirty.mockClear()
    ui.press('keepMine')
    await wait()
    expect(box(ui)).toBeTruthy()
    expect(bridge.dirty).not.toHaveBeenCalled()
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('can be made again once the read has failed', async () => {
    const { ui, save, answer } = await loading()
    ui.press('keepMine')
    answer({ ok: false, error: 'server_error' })
    await vi.waitFor(() => expect(box(ui)?.getAttribute('data-pending')).toBe('false'))
    ui.press('keepMine')
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2))
    expect(save.mock.calls[1]![0]).toMatchObject({ title: 'Mine', revision: '7' })
  })

  it('is over once the read has brought the server page', async () => {
    const { ui, save, answer } = await loading()
    ui.press('keepMine')
    answer({ ...opened, note: { ...note, title: 'Theirs', revision: '7' } })
    await vi.waitFor(() =>
      expect(ui.doc.querySelector('[data-title]')).toHaveProperty('value', 'Theirs'),
    )
    await wait(2300)
    expect(box(ui)).toBeNull()
    expect(save).toHaveBeenCalledTimes(1)
  }, 10_000)
})

describe('a draft put back when the page opens', () => {
  it('is written without waiting for another key', async () => {
    const draft = { title: 'Typed', icon: null, content: note.content, revision: '4' }
    const load = vi.fn(async () => ({
      ok: true,
      note,
      draft,
      editable: true,
      language: 'vi',
      dark: false,
    }))
    const { bridge } = await start({ load })
    await vi.waitFor(() => expect(bridge.save).toHaveBeenCalledTimes(1), { timeout: 3000 })
    expect(bridge.save.mock.calls[0]![0]).toMatchObject({ title: 'Typed', revision: '4' })
  }, 10_000)
})

describe('a page renamed in Documents while it is open', () => {
  const wait = (ms = 50) => new Promise((r) => setTimeout(r, ms))
  const fresh = { ...note, title: 'Renamed', revision: '5' }

  async function open5(extra: Record<string, unknown> = {}) {
    let rename: (note: unknown) => void = () => {}
    const onRenamed = (fn: typeof rename) => ((rename = fn), () => {})
    const page = await start({ onRenamed, ...extra })
    return { ...page, rename: (next: unknown) => rename(next) }
  }
  const title = (ui: { doc: Document }) =>
    (ui.doc.querySelector('[data-title]') as HTMLTextAreaElement).value

  it('reads itself again when nothing here is unsaved', async () => {
    const load = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, note, editable: true, language: 'vi', dark: false })
      .mockResolvedValue({ ok: true, note: fresh, editable: true, language: 'vi', dark: false })
    const { ui, rename } = await open5({ load })
    rename(fresh)
    await vi.waitFor(() => expect(title(ui)).toBe('Renamed'))
  })

  it('takes the new name and revision under words not saved yet', async () => {
    const { ui, bridge, rename } = await open5()
    ui.editor().onChange({ type: 'doc', content: [{ type: 'paragraph' }] })
    rename(fresh)
    await wait()
    expect(title(ui)).toBe('Renamed')
    ui.saveShortcut()
    await vi.waitFor(() => expect(bridge.save).toHaveBeenCalledTimes(1))
    expect(bridge.save.mock.calls[0]![0]).toMatchObject({ title: 'Renamed', revision: '5' })
  })

  it('keeps a title typed here and asks, as for any newer version', async () => {
    const { ui, bridge, rename } = await open5()
    ui.type('[data-title]', 'Typed here')
    rename(fresh)
    await vi.waitFor(() => expect(ui.doc.querySelector('[data-conflict]')).toBeTruthy())
    expect(title(ui)).toBe('Typed here')
    await wait(2300)
    expect(bridge.save).not.toHaveBeenCalled()
  }, 10_000)

  const starred = { ...fresh, header: { ...header, icon: '🌟' } }
  const sent = async (bridge: { save: ReturnType<typeof vi.fn> }, ui: { saveShortcut(): void }) => {
    ui.saveShortcut()
    await vi.waitFor(() => expect(bridge.save).toHaveBeenCalledTimes(1))
    return bridge.save.mock.calls[0]![0]
  }

  it('takes the new icon too when the icon was not touched here', async () => {
    const { ui, bridge, rename } = await open5()
    ui.editor().onChange({ type: 'doc', content: [{ type: 'paragraph' }] })
    rename(starred)
    await wait()
    expect(await sent(bridge, ui)).toMatchObject({ icon: '🌟', title: 'Renamed', revision: '5' })
  })

  it('asks when the icon was changed here and there', async () => {
    const { ui, bridge, rename } = await open5()
    ui.press('pickIcon')
    rename(starred)
    await vi.waitFor(() => expect(ui.doc.querySelector('[data-conflict]')).toBeTruthy())
    await wait(2300)
    expect(bridge.save).not.toHaveBeenCalled()
  }, 10_000)

  it('keeps an icon chosen here when the one on the server did not move', async () => {
    const { ui, bridge, rename } = await open5()
    ui.press('pickIcon')
    rename(fresh)
    await wait()
    expect(ui.doc.querySelector('[data-conflict]')).toBeNull()
    expect(await sent(bridge, ui)).toMatchObject({ icon: '🔥', title: 'Renamed', revision: '5' })
  })

  it('asks too when the words on the server moved with the name', async () => {
    const { ui, bridge, rename } = await open5()
    ui.editor().onChange({ type: 'doc', content: [{ type: 'paragraph' }] })
    rename({ ...fresh, content: { type: 'doc', content: [{ type: 'heading' }] } })
    await vi.waitFor(() => expect(ui.doc.querySelector('[data-conflict]')).toBeTruthy())
    expect(bridge.save).not.toHaveBeenCalled()
  })
})

describe('an answer about a lock the page no longer uses', () => {
  it('gives nothing up, and the words are written again', async () => {
    const save = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, error: 'edit_lock_stale' })
      .mockResolvedValue({ ok: true, note: { ...note, revision: '5' } })
    const { ui } = await start({ save })
    ui.type('[data-title]', 'Typed')
    ui.saveShortcut()
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    await new Promise((r) => setTimeout(r, 50))
    expect(ui.editor().editable).toBe(true)
    expect(ui.doc.querySelector('[data-save]')?.getAttribute('data-save')).toBe('debouncing')
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2), { timeout: 3000 })
  }, 10_000)
})
