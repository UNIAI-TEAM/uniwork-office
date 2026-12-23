import * as nodeFs from 'node:fs'
import type * as nodeFsPromises from 'node:fs/promises'
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type FsMod = typeof nodeFs
type FsPromisesMod = typeof nodeFsPromises
type IpcHandler = (event: { sender: { id: number } }, ...args: unknown[]) => unknown

const handlers = new Map<string, IpcHandler>()
let failNextWriteStream = false
let chosenSavePath = ''
let saveDialogOptions: { properties?: string[] } = {}
/** another program acting right after the app read a file to its end / renamed a file into place */
let afterRead: ((path: string) => void) | null = null
let afterRename: ((path: string) => void) | null = null
/** ... right after the app found the file missing */
let afterMissing: ((path: string) => void) | null = null

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<FsMod>()
  const mocked = {
    ...actual,
    createReadStream: (path: string) =>
      actual.createReadStream(path).on('end', () => afterRead?.(path)),
    createWriteStream: vi.fn((path: string, options?: unknown) => {
      const stream = actual.createWriteStream(
        path,
        options as Parameters<FsMod['createWriteStream']>[1],
      )
      if (failNextWriteStream) {
        failNextWriteStream = false
        const origWrite = stream.write.bind(stream)
        let seen = false
        stream.write = (() => {
          if (!seen) {
            seen = true
            origWrite(Buffer.from('truncated-partial-bytes'))
            stream.destroy(Object.assign(new Error('EIO: writer died mid-stream'), { code: 'EIO' }))
            return false
          }
          return false
        }) as typeof stream.write
      }
      return stream
    }),
  }
  // named imports of a builtin are read from its default export here
  return { ...mocked, default: mocked }
})

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<FsPromisesMod>()
  const mocked = {
    ...actual,
    stat: async (path: string, options?: nodeFs.StatOptions) => {
      try {
        return await actual.stat(path, options)
      } catch (error) {
        // only the version check: elsewhere the writer looks the file mode up first
        if (options?.bigint && (error as NodeJS.ErrnoException).code === 'ENOENT')
          afterMissing?.(path)
        throw error
      }
    },
    rename: async (from: string, to: string) => {
      await actual.rename(from, to)
      afterRename?.(to)
    },
  }
  return { ...mocked, default: mocked }
})

vi.mock('electron', () => ({
  app: {
    getPath: () => tmpdir(),
    getName: () => 'slides-test',
    getVersion: () => '0',
    whenReady: () => Promise.resolve(),
  },
  dialog: {
    showSaveDialog: (options: typeof saveDialogOptions) => {
      saveDialogOptions = options
      return Promise.resolve({ canceled: false, filePath: chosenSavePath })
    },
  },
  clipboard: {
    writeBuffer: () => {},
    readBuffer: () => Buffer.alloc(0),
    readImage: () => ({ isEmpty: () => true }),
    readText: () => '',
    availableFormats: () => [],
  },
  ipcMain: {
    handle: (channel: string, fn: IpcHandler) => handlers.set(channel, fn),
    on: () => {},
    removeHandler: () => {},
  },
  BrowserWindow: class {
    static getFocusedWindow() {
      return null
    }
  },
  webContents: {
    getAllWebContents: () => [],
    fromId: () => ({ send: () => {}, isDestroyed: () => false }),
  },
  Menu: { buildFromTemplate: () => ({}), setApplicationMenu: () => {} },
  session: {
    defaultSession: {
      protocol: { handle: () => {} },
      setDisplayMediaRequestHandler: () => {},
    },
  },
  nativeImage: {},
  shell: {},
  desktopCapturer: { getSources: async () => [] },
  WebContentsView: class {},
}))

vi.mock('../src/main/shaped-metrics', () => ({
  shapedMetricsReady: async () => {},
  refineComplexWidths: async () => {},
  complexScriptOf: () => null,
  initShapedMetrics: () => {},
  gtMeasure: (t: string) => ({ width: t.length * 8 }),
  shapedFamily: () => null,
  shapedMeasure: () => ({ width: 0 }),
}))

import { addElement, createBlankPptx, openPptx, savePptx } from '@genoffice/pptx-engine'
import { publishSessionFile } from '../src/main/deck-file'
import {
  noteSlidesRewrite,
  registerSlidesIpc,
  saveSessionDeckTo,
  slidesFileRenamed,
} from '../src/main/slides-main'
import { sessions, type Session } from '../src/main/session-state'
import { sessionDirty } from '../src/session'
import { LANGS, setUiLang } from '@genoffice/i18n'
import { shortFileError } from '@genoffice/ui'

const WC = 1
let dir = ''
let session: Session

function call<T = unknown>(channel: string, ...args: unknown[]): T {
  const fn = handlers.get(channel)
  if (!fn) throw new Error(`Missing handler for ${channel}`)
  return fn({ sender: { id: WC } }, ...args) as T
}

beforeAll(() => registerSlidesIpc())

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'slides-save-atomic-'))
  failNextWriteStream = false
  afterRead = null
  afterRename = null
  afterMissing = null
  sessions.clear()
  session = {
    path: '',
    fitWidthPx: 1280,
    undoStack: [],
    redoStack: [],
    opened: await openPptx(await createBlankPptx()),
  }
  sessions.set(WC, session)
})

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true })
  dir = ''
  sessions.clear()
})

describe('deck saves through Session / HostIO writeDeck and saveSessionDeckTo (R1a-08)', () => {
  it('publishes at most one complete copy when two explicit non-overwriting saves choose the same path', async () => {
    const target = join(dir, 'first-copy.pptx')
    const other = { ...session, opened: await openPptx(await createBlankPptx()) }
    const attempts = await Promise.allSettled(
      [session, other].map((s) => saveSessionDeckTo(s, target, false)),
    )
    expect(attempts.filter((a) => a.status === 'fulfilled')).toHaveLength(1)
    expect([session, other].filter((s) => s.path === target)).toHaveLength(1)
    expect((await openPptx(readFileSync(target))).deck.slides).toHaveLength(1)
  })

  it('keeps an externally replaced ordinary save target and its unsaved edits', async () => {
    const target = join(dir, 'external.pptx')
    await saveSessionDeckTo(session, target)
    addElement(session.opened.deck.slides[0]!, {
      kind: 'textbox',
      offset: { x: 0, y: 0, cx: 914400, cy: 457200 },
      paragraphs: [{ runs: [{ text: 'local change' }] }],
    })
    const remote = await createBlankPptx()
    // Different size even on a filesystem with coarse timestamps.
    const external = Buffer.concat([remote, Buffer.from('external writer')])
    writeFileSync(target, external)
    expect(await call<Promise<{ ok: boolean }>>('slides:save')).toMatchObject({ ok: false })
    expect(readFileSync(target)).toEqual(external)
    expect(sessionDirty(session)).toBe(true)
    await saveSessionDeckTo(session, join(dir, 'local-copy.pptx'))
    expect(sessionDirty(session)).toBe(false)
  })

  it('replaces an outside change only after the user confirmed Save As onto that same file', async () => {
    const target = join(dir, 'synced.pptx')
    await saveSessionDeckTo(session, target)
    const overwriteOutside = () =>
      writeFileSync(target, Buffer.concat([readFileSync(target), Buffer.from('sync client')]))
    overwriteOutside()
    expect(await call<Promise<{ ok: boolean }>>('slides:save')).toMatchObject({ ok: false })

    chosenSavePath = target
    expect(await call<Promise<{ ok: boolean }>>('slides:save-as', 'synced.pptx')).toMatchObject({
      ok: true,
      path: target,
    })
    expect(readFileSync(target).includes('sync client')).toBe(false)

    // the confirmation covered that one write
    overwriteOutside()
    expect(await call<Promise<{ ok: boolean }>>('slides:save')).toMatchObject({ ok: false })
  })

  it('shows the whole advice of a refused save in every language', async () => {
    const target = join(dir, 'synced.pptx')
    await saveSessionDeckTo(session, target)
    writeFileSync(target, 'another program')
    const cut: string[] = []
    try {
      for (const lang of LANGS) {
        setUiLang(lang)
        const { error } = await call<Promise<{ error: string }>>('slides:save')
        if (shortFileError(error).endsWith('…')) cut.push(lang)
      }
    } finally {
      setUiLang('en')
    }
    expect(cut).toEqual([])
  })

  it('does not take an overlapping save of the same deck for an outside change', async () => {
    const target = join(dir, 'shared.pptx')
    await saveSessionDeckTo(session, target)
    const first = publishSessionFile(session, target, true, async (tmp) =>
      writeFileSync(tmp, 'the first save'),
    )
    // a slower save of another window (or an agent) that started before the first one landed
    const second = publishSessionFile(session, target, true, async (tmp) => {
      await first
      writeFileSync(tmp, 'the second save')
    })
    await first
    await second
    expect(readFileSync(target, 'utf8')).toBe('the second save')
  })

  it('lets a save through after an overlapping one failed', async () => {
    const target = join(dir, 'shared.pptx')
    await saveSessionDeckTo(session, target)
    const failing = publishSessionFile(session, target, true, async () => {
      throw new Error('disk full')
    })
    const next = publishSessionFile(session, target, true, async (tmp) =>
      writeFileSync(tmp, 'the next save'),
    )
    await expect(failing).rejects.toThrow('disk full')
    await next
    expect(readFileSync(target, 'utf8')).toBe('the next save')
  })

  it('refuses a file another program rewrote with the same size and modification time', async () => {
    const target = join(dir, 'same-stat.pptx')
    const time = new Date(2020, 0, 1)
    writeFileSync(target, await createBlankPptx())
    utimesSync(target, time, time)
    session.path = target
    await call('slides:open-path', target, 1280)
    const before = statSync(target)
    const outside = Buffer.alloc(before.size, 'x')
    writeFileSync(target, outside)
    utimesSync(target, time, time)
    expect(statSync(target)).toMatchObject({ size: before.size, mtimeMs: before.mtimeMs })

    expect(await call<Promise<{ ok: boolean }>>('slides:save')).toMatchObject({ ok: false })
    expect(readFileSync(target)).toEqual(outside)
  })

  it('refuses a file another program replaced while the save was comparing it', async () => {
    const target = join(dir, 'compared.pptx')
    await saveSessionDeckTo(session, target)
    // same bytes under a new time: only the content comparison can tell
    utimesSync(target, new Date(2020, 0, 1), new Date(2020, 0, 1))
    afterRead = (path) => {
      if (path === target) writeFileSync(target, 'another program')
    }
    expect(await call<Promise<{ ok: boolean }>>('slides:save')).toMatchObject({ ok: false })
    expect(readFileSync(target, 'utf8')).toBe('another program')
  })

  it('refuses the next save when another program replaced the file right after the last one', async () => {
    const target = join(dir, 'just-saved.pptx')
    afterRename = (path) => {
      if (path === target) writeFileSync(target, 'another program')
    }
    await saveSessionDeckTo(session, target)
    afterRename = null
    expect(await call<Promise<{ ok: boolean }>>('slides:save')).toMatchObject({ ok: false })
    expect(readFileSync(target, 'utf8')).toBe('another program')
  })

  it('writes the deck again when its file was renamed or deleted outside the app', async () => {
    const target = join(dir, 'gone.pptx')
    await saveSessionDeckTo(session, target)
    addElement(session.opened.deck.slides[0]!, {
      kind: 'textbox',
      offset: { x: 0, y: 0, cx: 914400, cy: 457200 },
      paragraphs: [{ runs: [{ text: 'local change' }] }],
    })
    rmSync(target)
    expect(await call<Promise<{ ok: boolean }>>('slides:save')).toMatchObject({
      ok: true,
      path: target,
    })
    expect((await openPptx(readFileSync(target))).deck.slides[0]!.elements).toHaveLength(
      session.opened.deck.slides[0]!.elements.length,
    )
    expect(sessionDirty(session)).toBe(false)
  })

  it('does not replace a missing file that another program puts back during the save', async () => {
    const target = join(dir, 'back-again.pptx')
    await saveSessionDeckTo(session, target)
    rmSync(target)
    afterMissing = (path) => {
      if (path === target) writeFileSync(target, 'another program')
    }
    expect(await call<Promise<{ ok: boolean }>>('slides:save')).toMatchObject({ ok: false })
    expect(readFileSync(target, 'utf8')).toBe('another program')
    expect(readdirSync(dir)).toEqual(['back-again.pptx'])
  })

  it('refuses saves of the old file that were waiting when Save As moved the deck', async () => {
    type SaveResult = Promise<{ ok: boolean }>
    const old = join(dir, 'old.pptx')
    const moved = join(dir, 'moved.pptx')
    await saveSessionDeckTo(session, old)
    writeFileSync(old, 'another program')
    chosenSavePath = moved
    const waiting: SaveResult[] = []
    afterRename = (path) => {
      if (path !== moved || waiting.length) return
      waiting.push(call<SaveResult>('slides:save'), call<SaveResult>('slides:save'))
    }
    expect(await call<SaveResult>('slides:save-as', 'moved.pptx')).toMatchObject({ ok: true })
    expect(await Promise.all(waiting)).toMatchObject([{ ok: false }, { ok: false }])
    expect(readFileSync(old, 'utf8')).toBe('another program')
    expect(session.path).toBe(moved)
    expect(await call<SaveResult>('slides:save')).toMatchObject({ ok: true, path: moved })
  })

  it('has the Save As dialog ask before it returns an existing file on Linux too', async () => {
    chosenSavePath = join(dir, 'chosen.pptx')
    expect(await call<Promise<{ ok: boolean }>>('slides:save-as', 'deck.pptx')).toMatchObject({
      ok: true,
    })
    expect(saveDialogOptions.properties).toContain('showOverwriteConfirmation')
  })

  it('leaves the previous target bytes intact and the session dirty when the writer fails part-way, then replaces them on a successful save', async () => {
    const target = join(dir, 'deck.pptx')
    const initialBytes = await savePptx(session.opened)
    writeFileSync(target, initialBytes)
    session.path = target

    // Dirty the session by adding a text box on slide 0
    addElement(session.opened.deck.slides[0]!, {
      kind: 'textbox',
      offset: { x: 0, y: 0, cx: 914400, cy: 457200 },
      paragraphs: [{ runs: [{ text: 'Updated slide content' }] }],
    })
    expect(call<boolean>('slides:is-dirty')).toBe(true)

    // 1. Mid-stream writer failure through slides:save (HostIO.writeDeck)
    failNextWriteStream = true
    const failedRes = await call<Promise<{ ok: boolean; error?: string }>>('slides:save')
    expect(failedRes.ok).toBe(false)
    expect(failedRes.error).toContain('EIO')
    expect(Buffer.compare(readFileSync(target), Buffer.from(initialBytes))).toBe(0)
    expect(readdirSync(dir)).toEqual(['deck.pptx'])
    expect(call<boolean>('slides:is-dirty')).toBe(true)
    expect(sessionDirty(session)).toBe(true)

    // 2. Successful save through slides:save replaces target bytes and clears dirty state
    const okRes = await call<Promise<{ ok: boolean; path?: string }>>('slides:save')
    expect(okRes.ok).toBe(true)
    expect(okRes.path).toBe(target)
    expect(readdirSync(dir)).toEqual(['deck.pptx'])
    expect(call<boolean>('slides:is-dirty')).toBe(false)
    const savedDisk = readFileSync(target)
    expect(Buffer.compare(savedDisk, Buffer.from(initialBytes))).not.toBe(0)
    const reopened = await openPptx(new Uint8Array(savedDisk))
    expect(reopened.deck.slides[0]!.elements).toHaveLength(
      session.opened.deck.slides[0]!.elements.length,
    )

    // 3. Mid-stream writer failure on saveSessionDeckTo (MCP/autosave writeDeckFile path) also preserves target
    addElement(session.opened.deck.slides[0]!, {
      kind: 'textbox',
      offset: { x: 0, y: 457200, cx: 914400, cy: 457200 },
      paragraphs: [{ runs: [{ text: 'Second edit' }] }],
    })
    expect(sessionDirty(session)).toBe(true)
    failNextWriteStream = true
    await expect(saveSessionDeckTo(session, target)).rejects.toThrow('EIO')
    expect(Buffer.compare(readFileSync(target), savedDisk)).toBe(0)
    expect(readdirSync(dir)).toEqual(['deck.pptx'])
    expect(sessionDirty(session)).toBe(true)
  })
})

describe('an open deck whose file the app itself moves or rewrites', () => {
  type SaveResult = Promise<{ ok: boolean; error?: string }>
  const elements = () => sessions.get(WC)!.opened.deck.slides[0]!.elements.length
  const edit = () =>
    addElement(sessions.get(WC)!.opened.deck.slides[0]!, {
      kind: 'textbox',
      offset: { x: 0, y: 0, cx: 914400, cy: 457200 },
      paragraphs: [{ runs: [{ text: 'my edit' }] }],
    })
  const openDeckAt = async (path: string) => {
    writeFileSync(path, await createBlankPptx())
    session.path = path
    await call('slides:open-path', path, 1280)
    expect(sessions.get(WC)).not.toBe(session)
  }
  /** the store copy of a first save, or a move across volumes: same bytes, a file of its own */
  const moveTo = (from: string, to: string) => {
    copyFileSync(from, to)
    utimesSync(to, new Date(2020, 0, 1), new Date(2020, 0, 1))
    slidesFileRenamed({ id: WC, send: () => {} } as never, from, to)
  }
  const overwriteOutside = (path: string) => {
    const bytes = Buffer.concat([readFileSync(path), Buffer.from('another program')])
    writeFileSync(path, bytes)
    return bytes
  }

  it('keeps saving after the file was copied to its new place, and still refuses a real outside change there', async () => {
    const local = join(dir, 'local.pptx')
    const stored = join(dir, 'stored.pptx')
    await openDeckAt(local)
    moveTo(local, stored)
    edit()
    expect(await call<SaveResult>('slides:save')).toMatchObject({ ok: true, path: stored })
    expect((await openPptx(readFileSync(stored))).deck.slides[0]!.elements).toHaveLength(elements())

    // the same after a save rather than an open recorded the file
    const again = join(dir, 'again.pptx')
    moveTo(stored, again)
    edit()
    expect(await call<SaveResult>('slides:save')).toMatchObject({ ok: true, path: again })

    const outside = overwriteOutside(again)
    edit()
    expect(await call<SaveResult>('slides:save')).toMatchObject({ ok: false })
    expect(readFileSync(again)).toEqual(outside)
  })

  it('refuses to overwrite an outside change that was made before the move', async () => {
    const local = join(dir, 'local.pptx')
    const stored = join(dir, 'stored.pptx')
    await openDeckAt(local)
    const outside = overwriteOutside(local)
    moveTo(local, stored)
    edit()
    expect(await call<SaveResult>('slides:save')).toMatchObject({ ok: false })
    expect(readFileSync(stored)).toEqual(outside)
  })

  it('saves over bytes the shell put back itself, then checks for outside changes again', async () => {
    const path = join(dir, 'bound.pptx')
    await openDeckAt(path)
    const base = readFileSync(path)
    edit()
    expect(await call<SaveResult>('slides:save')).toMatchObject({ ok: true })
    // a refused UniWork reload restores the copy from before that save
    writeFileSync(path, base)
    noteSlidesRewrite(path, base)
    expect(await call<SaveResult>('slides:save')).toMatchObject({ ok: true })
    expect((await openPptx(readFileSync(path))).deck.slides[0]!.elements).toHaveLength(elements())

    const outside = overwriteOutside(path)
    expect(await call<SaveResult>('slides:save')).toMatchObject({ ok: false })
    expect(readFileSync(path)).toEqual(outside)
  })

  it('refuses a change another program made after the shell put its bytes back', async () => {
    const path = join(dir, 'bound.pptx')
    await openDeckAt(path)
    const base = readFileSync(path)
    edit()
    expect(await call<SaveResult>('slides:save')).toMatchObject({ ok: true })
    writeFileSync(path, base)
    noteSlidesRewrite(path, base)
    const outside = overwriteOutside(path)
    expect(await call<SaveResult>('slides:save')).toMatchObject({ ok: false })
    expect(readFileSync(path)).toEqual(outside)
  })
})
