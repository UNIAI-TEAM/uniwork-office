/**
 * Slides commands that need native files, windows or another program, so only the
 * desktop offers them (the web frame hides them): Reuse Slides, outline import,
 * Compress Pictures, embedded Office objects, screenshots, templates, file
 * properties, Rename / Move, and the links of a slide show that lead out of the deck.
 * The deck itself is still read and written by the session core.
 */
import { app, BrowserWindow, dialog, ipcMain, nativeImage, shell, webContents } from 'electron'
import type { IpcMainInvokeEvent, MessageBoxOptions, WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import { existsSync, watch } from 'node:fs'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  fetchRemoteImage,
  MAX_REMOTE_IMAGE_BYTES,
  readBodyCapped,
  rememberUserFiles,
  showOpenDialogWithMemory,
  showSaveDialogWithMemory,
} from '@genoffice/electron-utils'
import { atomicWriteVia } from '@genoffice/electron-utils/atomic-write'
import { captureScreenSource, listScreenSources } from '@genoffice/electron-utils/screen-capture'
import { docxToText } from '@genoffice/file-parse'
import {
  blankOlePackage,
  copySlide,
  findOleObject,
  getSlideNotes,
  getSlideNotesEquations,
  isOlePackageExt,
  listMasterParts,
  NEW_OLE_EXTS,
  OLE_PACKAGE_KINDS,
  openPptx,
  pageMasterPath,
  parseMasterPart,
  readCustomShows,
  readOlePackage,
  readPackageThumbnail,
  saveTemplateToFile,
  setPackageKind,
  type OpenedPptx,
  type SlideBundle,
} from '@genoffice/pptx-engine'
import { readDeckProperties, runTxn } from '@genoffice/pptx-ops'
import { buildRenderSlide, EMU_PER_PX_96, imageDpiFromBytes } from '@genoffice/pptx-render'
import {
  attachedIds,
  buildAllRenderSlides,
  buildSlideUpdate,
  deckDefaultFont,
  journaledTxn,
  linkedDecks,
  makeMediaResolver,
  markMetaDirty,
  pendingLinkedDecks,
  pushHistory,
  restoreSnapshot,
  sessionTxn,
  sessions,
  showDeck,
  rebuildSlide,
  scheduleHistoryNotify,
  type Session,
  type ShowDeck,
} from '../session'
import { performSlidePaste } from '../session/handlers/clipboard'
import { inkPartOp } from '../session/handlers/objects'
import { buildMasterRenderSlide } from '../session/masters'
import type {
  ActionFileLabels,
  ActionFilePick,
  AddInkToSlidesOp,
  CompressPicturesOp,
  DeckFileInfo,
  DeckPropertiesInfo,
  FileMoveResult,
  ImportOutlineOp,
  ImportOutlineResult,
  InsertObjectOp,
  LinkedDeck,
  LinkedDeckRef,
  LinkedInkKept,
  OpenResult,
  ReuseInsertOp,
  ReuseSource,
  TemplateEntry,
} from '../shared/ipc'
import {
  OUTLINE_EXTENSIONS,
  outlineKindFor,
  parseOutline,
  type OutlineSlide,
} from '../shared/outline-import'
import { actionFilePath, opensAsProgram } from './action-file'
import { writeDeckFile } from './deck-file'
import { moveFile, renamedDeckPath, sameFile } from './file-move'
import { tm } from './i18n-main'
import { tMenu } from './i18n/strings-menu'
import { insertOutlineSlides } from './outline-slides'
import { compressOps } from './picture-compress'
import { thumbSourceFits } from './picture-frame'
import { dialogParent, getFontMetrics, hostWindowFor } from './session-state'
import { shapedMetricsReady } from './shaped-metrics'
import {
  uniworkIsBound,
  uniworkIsLocked,
  uniworkIsReadOnly,
  uniworkRefusesOpen,
} from './uniwork-policy'

/** What these commands need from the main file: recovery copies, recents and the open windows. */
export interface DesktopFeatureHost {
  draftsDir(): string
  /** where the crash-recovery copy of a saved deck sits */
  recoveryPathFor(path: string): string
  /** asks about unsaved changes before the window's deck is replaced; false keeps it */
  mayReplace(wc: WebContents): Promise<boolean>
  dropUntitledRecovery(wcId: number): void
  adoptEmbeddedFonts(opened: OpenedPptx): void
  /** the deck's file was renamed or moved: recents, tab title and open windows follow */
  fileMoved(session: Session, from: string, to: string): Promise<void>
}

const MAX_OUTLINE_BYTES = 20 * 1024 * 1024
/** Long edge of a search result as a model is shown it: enough to tell what the picture is of */
const IMAGE_THUMB_PX = 512
const MAX_IMAGE_THUMBS = 8
/** presentations a slide show can play when a link leads to one */
const LINKED_DECK_EXTS = ['pptx', 'pptm', 'ppsx', 'ppsm', 'potx', 'potm']
const TEMPLATE_FILE = /\.(potx|pptx)$/i
const MAX_GALLERY_TEMPLATES = 60
const MAX_THUMBNAIL_BYTES = 2 * 1024 * 1024

const isPlayableDeck = (path: string): boolean =>
  LINKED_DECK_EXTS.includes(extname(path).slice(1).toLowerCase())

const parentOf = (wc: WebContents): BrowserWindow | undefined =>
  BrowserWindow.fromWebContents(wc) ?? dialogParent()

const ask = async (wc: WebContents, options: MessageBoxOptions) => {
  const parent = parentOf(wc)
  return parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options)
}

export function registerDesktopFeatureIpc(host: DesktopFeatureHost): void {
  // The URLs come from image search results: fetchRemoteImage refuses private targets, and a
  // body that does not decode as a picture is not passed on
  ipcMain.handle(
    'slides:image-thumbs',
    (_e, urls: unknown): Promise<({ base64: string; mime: string } | null)[]> =>
      Promise.all(
        (Array.isArray(urls) ? urls.slice(0, MAX_IMAGE_THUMBS) : []).map(async (url) => {
          try {
            const resp = await fetchRemoteImage(String(url))
            if (!resp || !resp.ok) return null
            const buf = await readBodyCapped(resp, MAX_REMOTE_IMAGE_BYTES)
            if (!thumbSourceFits(buf)) return null
            const image = nativeImage.createFromBuffer(Buffer.from(buf))
            const { width, height } = image.getSize()
            if (!width || !height) return null
            const scale = Math.min(1, IMAGE_THUMB_PX / Math.max(width, height))
            const thumb = image.resize({
              width: Math.max(1, Math.round(width * scale)),
              height: Math.max(1, Math.round(height * scale)),
              quality: 'good',
            })
            return { base64: thumb.toJPEG(75).toString('base64'), mime: 'image/jpeg' }
          } catch {
            return null
          }
        }),
      ),
  )

  registerSlideSourceIpc()
  registerCompressIpc()
  registerObjectIpc()
  registerTemplateIpc(host)
  registerFileIpc(host)
  registerLinkIpc(host)

  ipcMain.handle('slides:screen-sources', (e) =>
    listScreenSources(hostWindowFor(e.sender)?.getMediaSourceId()),
  )
  ipcMain.handle(
    'slides:capture-screen-source',
    async (e, op: { id: string; hideWindow?: boolean }) => {
      const win = op.hideWindow ? hostWindowFor(e.sender) : undefined
      if (!win) return captureScreenSource(op.id)
      // Screen Clipping shows what is behind this window, as PowerPoint steps aside for it
      win.hide()
      try {
        await new Promise((done) => setTimeout(done, 350))
        return await captureScreenSource(op.id)
      } finally {
        win.show()
      }
    },
  )

  // The spelling check follows the language of the text being edited. macOS picks the
  // language itself and offers no way to state one, so there this is left alone.
  let spellLanguagesBefore: string[] | null = null
  ipcMain.handle('slides:set-spell-languages', (e, langs: string[] | null) => {
    if (process.platform === 'darwin') return
    const ses = e.sender.session
    const known = ses.availableSpellCheckerLanguages
    const wanted = (langs ?? []).flatMap((tag) => {
      const exact = known.find((k) => k.toLowerCase() === String(tag).toLowerCase())
      const base = known.find((k) => k.toLowerCase() === String(tag).split('-')[0]!.toLowerCase())
      return exact ? [exact] : base ? [base] : []
    })
    try {
      if (wanted.length) {
        spellLanguagesBefore ??= ses.getSpellCheckerLanguages()
        ses.setSpellCheckerLanguages([...new Set(wanted)])
      } else if (spellLanguagesBefore) {
        ses.setSpellCheckerLanguages(spellLanguagesBefore)
        spellLanguagesBefore = null
      }
    } catch {
      /* a language the checker refuses leaves it as it was */
    }
  })

  ipcMain.handle('slides:show-character-viewer', () => {
    // a system panel cannot be driven by the e2e suite: it keeps the in-app dialog
    if (process.env.GENOFFICE_E2E === '1') return false
    if (process.platform !== 'darwin' || !app.isEmojiPanelSupported()) return false
    app.showEmojiPanel()
    return true
  })
}

/** Reuse Slides and Outline: slides brought in from another file */
function registerSlideSourceIpc(): void {
  // a second deck opened only to be copied from, one per window
  const reuseSources = new Map<number, OpenedPptx>()
  const reuseCleanup = new WeakSet<WebContents>()

  ipcMain.handle(
    'slides:reuse-pick',
    async (e, fitWidthPx: number): Promise<ReuseSource | null> => {
      const r = await showOpenDialogWithMemory(dialog, dialogParent(), {
        properties: ['openFile' as const],
        filters: [{ name: 'PowerPoint', extensions: ['pptx'] }],
      })
      const path = r.filePaths[0]
      if (r.canceled || !path || uniworkRefusesOpen(path)) return null
      try {
        const opened = await openPptx(new Uint8Array(await readFile(path)))
        // closed while the file loaded: nothing is left to drop the source later
        if (e.sender.isDestroyed()) return null
        // a deck without slides is nothing to reuse: the source a pane already shows stays loaded
        if (opened.deck.slides.length === 0) return { path, slides: [] }
        if (!reuseCleanup.has(e.sender)) {
          reuseCleanup.add(e.sender)
          const id = e.sender.id
          e.sender.once('destroyed', () => reuseSources.delete(id))
        }
        reuseSources.set(e.sender.id, opened)
        await shapedMetricsReady()
        return { path, slides: buildAllRenderSlides(opened, fitWidthPx) }
      } catch {
        return { path, slides: [] }
      }
    },
  )

  ipcMain.handle('slides:reuse-close', (e) => {
    reuseSources.delete(e.sender.id)
  })

  ipcMain.handle('slides:reuse-insert', (e, op: ReuseInsertOp) => {
    const session = sessions.get(e.sender.id)
    const source = reuseSources.get(e.sender.id)
    if (!session || !source) return null
    const bundles: SlideBundle[] = []
    for (const i of op.slideIndexes) {
      const bundle = copySlide(source, i)
      if (!bundle) return null
      bundles.push(bundle)
    }
    if (bundles.length === 0) return null
    pushHistory(session)
    const r = performSlidePaste(
      session,
      {
        afterIndex: op.afterIndex,
        fitWidthPx: op.fitWidthPx,
        mode: op.keepSource ? 'source' : 'theme',
      },
      undefined,
      undefined,
      { bundles },
    )
    if (!r) session.undoStack.pop()
    return r
  })

  // Slides from an outline file: one title-and-content slide per top-level line
  ipcMain.handle(
    'slides:import-outline',
    async (e, op: ImportOutlineOp): Promise<ImportOutlineResult | null> => {
      const session = sessions.get(e.sender.id)
      if (!session) return null
      const r = await showOpenDialogWithMemory(dialog, dialogParent(), {
        properties: ['openFile' as const],
        filters: [{ name: tm('filterSupported'), extensions: [...OUTLINE_EXTENSIONS] }],
      })
      const path = r.filePaths[0]
      if (r.canceled || !path) return null
      const ext = extname(path).slice(1).toLowerCase()
      // the picker's "all files" lets anything through: only what has a reader is read
      if (!(OUTLINE_EXTENSIONS as readonly string[]).includes(ext) || uniworkRefusesOpen(path))
        return { error: 'unreadable' }
      let outline: OutlineSlide[]
      try {
        if ((await stat(path)).size > MAX_OUTLINE_BYTES) return { error: 'unreadable' }
        const raw = await readFile(path)
        const text =
          ext === 'docx'
            ? await docxToText(new Uint8Array(raw))
            : raw.toString(ext === 'rtf' ? 'latin1' : 'utf8')
        outline = parseOutline(text, outlineKindFor(ext))
      } catch {
        return { error: 'unreadable' }
      }
      // the window may have closed, or opened another deck, while the file was picked and read
      if (e.sender.isDestroyed() || sessions.get(e.sender.id) !== session) return null
      if (outline.length === 0) return { error: 'empty' }
      const before = session.opened.deck.slides.map((s) => s.path)
      const first = Math.min(Math.max(op.afterIndex, 0), before.length - 1) + 1
      pushHistory(session)
      const done = insertOutlineSlides(
        session.opened,
        first,
        outline,
        (ops) => journaledTxn(session, 'edit', { ops }).applied,
      )
      if (done !== 'ok') {
        const snap = session.undoStack.pop()
        if (snap) restoreSnapshot(session, snap)
        return { error: 'unreadable' }
      }
      session.fitWidthPx = op.fitWidthPx
      markMetaDirty(session)
      return {
        ...buildSlideUpdate(
          session,
          before,
          outline.map((_, j) => first + j),
        ),
        index: first,
        count: outline.length,
      }
    },
  )
}

/** Picture Format > Compress Pictures: Electron reads and resamples the images */
function registerCompressIpc(): void {
  ipcMain.handle('slides:compress-pictures', (e, op: CompressPicturesOp) => {
    const session = sessions.get(e.sender.id)
    const me = session?.masterEdit
    if (!session) return null
    const { opened } = session
    // the open master is a live model: the swaps land on it, so its ids stay
    const partOf = (partPath: string, page: boolean) => {
      const slide = me?.partPath === partPath ? me.slide : parseMasterPart(opened.archive, partPath)
      if (!slide) return []
      const { elements, bodyPrefix, background } = slide
      return [{ part: partPath, slide, elements, ...(page ? { bodyPrefix, background } : {}) }]
    }
    const handout = pageMasterPath(opened.archive, 'handout')
    // the whole file takes its layouts, slide masters and handout master too; never the notes master
    const parts = op.sourceIds
      ? me
        ? partOf(me.partPath, !me.page)
        : []
      : [
          ...listMasterParts(opened.archive).flatMap((p) => partOf(p.partPath, true)),
          ...(handout ? partOf(handout, false) : []),
        ]
    const { ops, before, after } = compressOps(
      [...opened.deck.slides, ...parts],
      (path) => opened.archive.readBytes(path),
      {
        ...op,
        // in Slide Master view the selection is on the open layout or master
        ...(me ? { slideIndex: opened.deck.slides.length } : {}),
        pageSize: opened.deck.size,
      },
      {
        size: (bytes) => {
          const image = nativeImage.createFromBuffer(Buffer.from(bytes))
          return image.isEmpty() ? null : image.getSize()
        },
        dpi: (bytes) => imageDpiFromBytes(bytes),
        opaque: (bytes) => {
          const bgra = nativeImage.createFromBuffer(Buffer.from(bytes)).toBitmap()
          for (let i = 3; i < bgra.length; i += 4) if (bgra[i] !== 255) return false
          return bgra.length > 0
        },
        render: (bytes, plan, quality) => {
          let image = nativeImage.createFromBuffer(Buffer.from(bytes))
          if (plan.crop) image = image.crop(plan.crop)
          image = image.resize({ ...plan.size, quality: 'best' })
          return new Uint8Array(quality === null ? image.toPNG() : image.toJPEG(quality))
        },
      },
    )
    if (!ops.length) return { changed: 0, savedBytes: 0, slides: null }
    // the ops name elements by the ids of this parse, so the same models take them
    const touched = new Map(
      parts
        .filter((p) => ops.some((o) => 'part' in o.target && o.target.part === p.part))
        .map((p) => [p.part, p.slide] as const),
    )
    const r = sessionTxn(session, { ops, ...(touched.size ? { parts: touched } : {}) })
    if (!r) return null
    if (touched.size) markMetaDirty(session)
    const shown = me?.page && buildMasterRenderSlide(session)
    const master = shown
      ? [{ partPath: me.partPath, slide: shown }]
      : me
        ? listMasterParts(session.opened.archive).flatMap((p) => {
            const slide =
              p.partPath === me.partPath
                ? me.slide
                : parseMasterPart(session.opened.archive, p.partPath)
            if (!slide) return []
            const rendered = buildRenderSlide(slide, session.opened.deck.size, {
              fitWidthPx: session.fitWidthPx,
              media: makeMediaResolver(session.opened),
              metrics: getFontMetrics(),
              now: new Date(),
            })
            return [{ partPath: p.partPath, slide: rendered }]
          })
        : undefined
    return {
      changed: ops.length,
      savedBytes: Math.max(0, before - after),
      slides: buildAllRenderSlides(session.opened, session.fitWidthPx),
      ...(touched.size ? { reparsed: true } : {}),
      ...(master ? { master } : {}),
    }
  })
}

/** Insert > Object: an Office file embedded whole. Other file kinds are not embedded. */
function registerObjectIpc(): void {
  // the renderer never names a path; it gets a token for the file the user picked
  const picked = new Map<string, { senderId: number; path: string }>()

  ipcMain.handle('slides:pick-object-file', async (e) => {
    const r = await showOpenDialogWithMemory(dialog, dialogParent(), {
      title: tm('dlgInsertObject'),
      properties: ['openFile' as const],
      filters: [{ name: tm('filterOfficeFiles'), extensions: Object.keys(OLE_PACKAGE_KINDS) }],
    })
    const path = r.filePaths[0]
    if (r.canceled || !path || uniworkRefusesOpen(path)) return null
    if (opensAsProgram(path)) return { blocked: true as const }
    const ext = extname(path).slice(1).toLowerCase()
    if (!isOlePackageExt(ext)) return null
    for (const [token, file] of picked) {
      if (file.senderId === e.sender.id) picked.delete(token)
    }
    const token = randomUUID()
    picked.set(token, { senderId: e.sender.id, path })
    return { token, name: basename(path), ext }
  })

  ipcMain.handle('slides:insert-object', async (e, op: InsertObjectOp) => {
    const session = sessions.get(e.sender.id)
    const slidePath = session?.opened.deck.slides[op.slideIndex]?.path
    if (!session || !slidePath) return null
    let bytes: Uint8Array
    let ext: string
    if (op.create) {
      if (!NEW_OLE_EXTS.includes(op.create)) return null
      ext = op.create
      bytes = await blankOlePackage(op.create)
    } else {
      const file = op.token ? picked.get(op.token) : undefined
      if (!op.token || file?.senderId !== e.sender.id) return null
      picked.delete(op.token)
      ext = extname(file.path).slice(1).toLowerCase()
      try {
        bytes = new Uint8Array(await readFile(file.path))
      } catch {
        return null
      }
    }
    // the await let other edits in: the slide may have moved or gone
    const at = session.opened.deck.slides.findIndex((s) => s.path === slidePath)
    if (sessions.get(e.sender.id) !== session || at < 0) return null
    const deckSize = session.opened.deck.size
    const scale = op.fitWidthPx / (deckSize.cx / EMU_PER_PX_96)
    const toEmu = (px: number) => Math.round((px / scale) * EMU_PER_PX_96)
    const cx = Math.max(1, toEmu(op.wPx))
    const cy = Math.max(1, toEmu(op.hPx))
    const r = sessionTxn(session, {
      ops: [
        {
          op: 'addOleObject',
          target: { slide: at },
          bytes,
          ext,
          icon: new Uint8Array(Buffer.from(op.iconBase64, 'base64')),
          offset: {
            x: Math.round((deckSize.cx - cx) / 2),
            y: Math.round((deckSize.cy - cy) / 2),
            cx,
            cy,
          },
        },
      ],
    })
    if (!r) return null
    session.fitWidthPx = op.fitWidthPx
    const rebuilt = rebuildSlide(session, at)
    return rebuilt
      ? { slide: rebuilt, slideIndex: at, sourceId: r.records![0]!.created![0]!, asContent: false }
      : null
  })

  // Copies of embedded files out for editing, by the folder each sits in: what the
  // file's app saves there goes back into the object it came from.
  const openObjects = new Map<string, { wcId: number; close: () => void }>()
  const followed = new WeakSet<WebContents>()

  const followCopy = (
    wc: WebContents,
    session: Session,
    file: string,
    slidePath: string,
    ref: string,
    opened: Uint8Array,
  ) => {
    const dir = dirname(file)
    let last: Buffer = Buffer.from(opened)
    let timer: ReturnType<typeof setTimeout> | null = null
    // The copy belongs to the deck it came out of: another one taking the window can hold the
    // same slide and object ids.
    const takeBack = async () => {
      if (sessions.get(wc.id) !== session) return
      let bytes: Buffer
      try {
        bytes = await readFile(file)
      } catch {
        // between the app's delete and its rename of the new copy
        return
      }
      if (bytes.length === 0 || bytes.equals(last)) return
      // found again after the await: it may have been grouped, ungrouped or deleted meanwhile
      const at = session.opened.deck.slides.findIndex((s) => s.path === slidePath)
      if (sessions.get(wc.id) !== session || at < 0) return
      const now = findOleObject(session.opened.deck.slides[at]!, ref)
      if (!now) return
      const r = sessionTxn(session, {
        ops: [
          {
            op: 'setOleObjectData',
            target: { slide: at, el: ref },
            ...(now.group ? { group: now.group } : {}),
            bytes: new Uint8Array(bytes),
          },
        ],
      })
      if (!r) return
      last = bytes
      markMetaDirty(session)
    }
    // one at a time, so a later save never lands first
    let queue: Promise<void> = Promise.resolve()
    // the folder, not the file: an app that saves by rename leaves a watch on the file behind
    const watcher = watch(dir, () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        queue = queue.then(takeBack).catch(() => {})
      }, 600)
    })
    watcher.on('error', () => {})
    openObjects.set(dir, {
      wcId: wc.id,
      close: () => {
        if (timer) clearTimeout(timer)
        watcher.close()
      },
    })
    if (followed.has(wc)) return
    followed.add(wc)
    const wcId = wc.id
    wc.once('destroyed', () => {
      for (const [held, watched] of openObjects) {
        if (watched.wcId !== wcId) continue
        watched.close()
        openObjects.delete(held)
      }
    })
  }

  ipcMain.handle('slides:open-object', async (e, slideIndex: number, sourceId: string) => {
    const session = sessions.get(e.sender.id)
    const slide = session?.opened.deck.slides[slideIndex]
    const found = slide ? findOleObject(slide, sourceId) : null
    if (!session || !slide || !found || uniworkIsLocked(session.path)) return false
    try {
      const pkg = readOlePackage(session.opened, slide, found.el)
      // the engine reads back Office files only: a packaged file of another kind stays in the deck
      if (!pkg) return false
      const dir = join(app.getPath('temp'), 'uniwork-embedded-objects', randomUUID())
      await mkdir(dir, { recursive: true })
      const file = join(dir, `${OLE_PACKAGE_KINDS[pkg.ext].name}.${pkg.ext}`)
      await writeFile(file, pkg.bytes)
      if ((await shell.openPath(file)) !== '') return false
      if (!session.readOnly && !uniworkIsReadOnly(session.path)) {
        followCopy(e.sender, session, file, slide.path, found.ref, pkg.bytes)
      }
      return true
    } catch {
      return false
    }
  })
}

/** File > Save as Template… and New from Template…: one folder of the app's own */
function registerTemplateIpc(host: DesktopFeatureHost): void {
  const templatesDir = async (): Promise<string> => {
    const dir = join(app.getPath('userData'), 'Templates')
    await mkdir(dir, { recursive: true })
    return dir
  }

  // A template is a copy of the deck declared as one: the session keeps its own file.
  // `previewPng` is the first slide as the renderer drew it, for a deck with no preview picture.
  ipcMain.handle('slides:save-as-template', async (e, defaultName: string, previewPng?: string) => {
    const session = sessions.get(e.sender.id)
    if (!session) return { ok: false, error: 'no file open' }
    if (uniworkIsLocked(session.path || null)) return { ok: false }
    const options = {
      defaultPath: join(await templatesDir(), `${defaultName || tm('untitledDeck')}.potx`),
      filters: [{ name: 'PowerPoint Template', extensions: ['potx'] }],
    }
    const r = await showSaveDialogWithMemory(dialog, dialogParent(), options, host.draftsDir())
    if (r.canceled || !r.filePath) return { ok: false }
    let thumbnail: Uint8Array | undefined
    try {
      const image = previewPng
        ? nativeImage.createFromBuffer(Buffer.from(previewPng, 'base64'))
        : null
      if (image && !image.isEmpty()) thumbnail = image.resize({ width: 256 }).toJPEG(85)
    } catch {
      /* the template is saved without a preview picture */
    }
    try {
      await atomicWriteVia(r.filePath, (tmp) => saveTemplateToFile(session.opened, tmp, thumbnail))
      return { ok: true, path: r.filePath }
    } catch (err) {
      return { ok: false, error: String(err) }
    }
  })

  ipcMain.handle('slides:list-templates', async (): Promise<TemplateEntry[]> => {
    const dir = await templatesDir()
    const names = (await readdir(dir))
      .filter((name) => TEMPLATE_FILE.test(name) && !name.startsWith('.') && !name.startsWith('~$'))
      .sort((a, b) => a.localeCompare(b))
      .slice(0, MAX_GALLERY_TEMPLATES)
    const entries: TemplateEntry[] = []
    for (const name of names) {
      try {
        const picture = await readPackageThumbnail(await readFile(join(dir, name)))
        entries.push(
          picture && picture.data.length <= MAX_THUMBNAIL_BYTES
            ? {
                name,
                thumbnail: `data:${picture.mime};base64,${Buffer.from(picture.data).toString('base64')}`,
              }
            : { name },
        )
      } catch {
        entries.push({ name })
      }
    }
    return entries
  })

  // `fromGallery` names a file of the templates folder; without it the reader picks one
  ipcMain.handle(
    'slides:new-from-template',
    async (e, fitWidthPx: number, fromGallery?: string): Promise<OpenResult | null> => {
      let filePath: string
      if (fromGallery !== undefined) {
        const name = String(fromGallery)
        if (name !== basename(name) || !TEMPLATE_FILE.test(name)) return null
        filePath = join(await templatesDir(), name)
        if (!existsSync(filePath)) return null
      } else {
        const options = {
          defaultPath: await templatesDir(),
          properties: ['openFile' as const],
          filters: [{ name: 'PowerPoint Template', extensions: ['potx'] }],
        }
        const r = await showOpenDialogWithMemory(dialog, dialogParent(), options)
        if (r.canceled || !r.filePaths[0]) return null
        filePath = r.filePaths[0]
      }
      if (uniworkRefusesOpen(filePath)) return null
      const opened = await openPptx(await readFile(filePath))
      setPackageKind(opened.archive, 'presentation')
      // the new deck takes this window: unsaved work in it is asked about first
      if (!(await host.mayReplace(e.sender))) return null
      host.dropUntitledRecovery(e.sender.id)
      await shapedMetricsReady()
      host.adoptEmbeddedFonts(opened)
      const session: Session = { path: '', opened, fitWidthPx, undoStack: [], redoStack: [] }
      sessions.set(e.sender.id, session)
      scheduleHistoryNotify(session)
      return {
        path: '',
        slides: buildAllRenderSlides(opened, fitWidthPx),
        size: { cx: opened.deck.size.cx, cy: opened.deck.size.cy },
        defaultFont: deckDefaultFont(opened),
      }
    },
  )
}

/** File > Properties, Rename… and Move… */
function registerFileIpc(host: DesktopFeatureHost): void {
  // the docProps parts, and what the file system says about the file
  ipcMain.handle('slides:get-properties', async (e): Promise<DeckPropertiesInfo | null> => {
    const session = sessions.get(e.sender.id)
    if (!session) return null
    let file: DeckFileInfo | null = null
    // a UniWork working copy sits in a folder of the app's own: its path says nothing to the reader
    if (session.path && !uniworkIsBound(session.path)) {
      try {
        const info = await stat(session.path)
        file = {
          path: session.path,
          sizeBytes: info.size,
          createdMs: info.birthtimeMs,
          modifiedMs: info.mtimeMs,
        }
      } catch {
        /* a file that is gone has only its stored properties */
      }
    }
    return { ...readDeckProperties(session.opened), file }
  })

  // the deck's own file takes a new name or folder
  const moveOpenDeck = async (
    e: IpcMainInvokeEvent,
    target: (from: string) => string | null,
  ): Promise<FileMoveResult> => {
    const session = sessions.get(e.sender.id)
    const from = session?.path
    if (!session || !from || !existsSync(from)) return { ok: false, error: 'missing' }
    // UniWork owns the name and place of its working copies
    if (uniworkIsBound(from)) return { ok: false, error: 'failed' }
    const to = target(from)
    if (!to) return { ok: false, error: 'badName' }
    if (to === from) return { ok: true, path: from }
    // a case-only rename meets the file itself on a case-insensitive disk
    if (existsSync(to) && !sameFile(from, to)) return { ok: false, error: 'exists' }
    try {
      await moveFile(from, to)
    } catch {
      return { ok: false, error: 'failed' }
    }
    // the recovery copy is keyed on the path
    const recovery = host.recoveryPathFor(from)
    if (existsSync(recovery)) await moveFile(recovery, host.recoveryPathFor(to)).catch(() => {})
    session.path = to
    rememberUserFiles(e.sender, [to])
    await host.fileMoved(session, from, to)
    return { ok: true, path: to }
  }

  ipcMain.handle('slides:rename-file', (e, name: unknown) =>
    moveOpenDeck(e, (from) => (typeof name === 'string' ? renamedDeckPath(from, name) : null)),
  )
  ipcMain.handle('slides:move-file', async (e): Promise<FileMoveResult | null> => {
    const from = sessions.get(e.sender.id)?.path
    const options = {
      title: tMenu('menuMove').replace(/…$/, ''),
      defaultPath: from ? dirname(from) : undefined,
      properties: ['openDirectory' as const, 'createDirectory' as const],
    }
    const r = await showOpenDialogWithMemory(dialog, dialogParent(), options)
    if (r.canceled || !r.filePaths[0]) return null
    return moveOpenDeck(e, (path) => join(r.filePaths[0]!, basename(path)))
  })

  ipcMain.handle('slides:pick-sound-file', async (_e, title: string) => {
    const r = await showOpenDialogWithMemory(dialog, dialogParent(), {
      title,
      properties: ['openFile' as const],
      filters: [{ name: 'WAV', extensions: ['wav'] }],
    })
    if (r.canceled || !r.filePaths[0]) return null
    const bytes = await readFile(r.filePaths[0])
    return { name: basename(r.filePaths[0]), wavBase64: bytes.toString('base64') }
  })
}

/** Action Settings and hyperlinks of a slide show that lead to a file outside the deck */
function registerLinkIpc(host: DesktopFeatureHost): void {
  /** The session of a window that has the linked presentation open, when it was taken from one */
  const linkedDeckOwner = (linked: ShowDeck): Session | undefined => {
    const open = [...sessions.values()]
    const wanted = linked.path && resolve(linked.path)
    return (
      open.find((s) => s.opened === linked.opened) ??
      (wanted ? open.find((s) => s.path && resolve(s.path) === wanted) : undefined)
    )
  }

  /** The linked presentation as the show plays it: the open one when a window has it, else read from the file. */
  const readLinkedDeck = async (path: string, fitWidthPx: number): Promise<ShowDeck | null> => {
    if (!isPlayableDeck(path)) return null
    const wanted = resolve(path)
    for (const open of sessions.values()) {
      if (open.path && resolve(open.path) === wanted)
        return { path, opened: open.opened, fitWidthPx }
    }
    const bytes = new Uint8Array(await readFile(path))
    await shapedMetricsReady()
    const opened = await openPptx(bytes)
    host.adoptEmbeddedFonts(opened)
    return opened.deck.slides.length ? { path, opened, fitWidthPx } : null
  }

  const slideIds = (opened: OpenedPptx): number[] =>
    [
      ...(opened.archive.readText('ppt/presentation.xml') ?? '').matchAll(
        /<p:sldId\b[^>]*\bid="(\d+)"/g,
      ),
    ].map((m) => Number(m[1]))

  /** The slide a link names in the presentation it leads to: by its id, else its number, else the first. */
  const linkedDeckSlide = (opened: OpenedPptx, link: LinkedDeckRef): number => {
    const ids = slideIds(opened)
    const count = opened.deck.slides.length
    const byId = link.slideId && ids.length === count ? ids.indexOf(link.slideId) : -1
    if (byId >= 0) return byId
    return link.slide && link.slide >= 1 && link.slide <= count ? link.slide - 1 : 0
  }

  ipcMain.handle(
    'slides:pick-action-file',
    async (
      e,
      kind: 'file' | 'presentation',
      labels: { title: string; filter: string },
    ): Promise<ActionFilePick | null> => {
      const r = await showOpenDialogWithMemory(dialog, dialogParent(), {
        title: labels.title,
        properties: ['openFile' as const],
        ...(kind === 'presentation'
          ? { filters: [{ name: labels.filter, extensions: LINKED_DECK_EXTS }] }
          : {}),
      })
      const path = r.filePaths[0]
      if (r.canceled || !path || uniworkRefusesOpen(path)) return null
      const pick = { target: pathToFileURL(path).href, name: basename(path) }
      if (kind !== 'presentation') return pick
      try {
        const other = await openPptx(new Uint8Array(await readFile(path)))
        const ids = slideIds(other)
        const titles = readDeckProperties(other).contents.titles
        const previews = await (async () => {
          await shapedMetricsReady()
          host.adoptEmbeddedFonts(other)
          return buildAllRenderSlides(other, sessions.get(e.sender.id)?.fitWidthPx ?? 960)
        })().catch(() => null)
        return {
          ...pick,
          slides: titles,
          ...(ids.length === titles.length ? { slideIds: ids } : {}),
          ...(previews?.length === titles.length ? { previews } : {}),
        }
      } catch {
        // a deck this app cannot read still opens at its first slide
        return pick
      }
    },
  )

  /**
   * The file a link names, once it may be opened and the reader said yes: the
   * one gate for the system's app and for a presentation played in the show.
   */
  const approvedActionFile = async (
    e: IpcMainInvokeEvent,
    target: string,
    labels: ActionFileLabels,
  ): Promise<string | null> => {
    const session = showDeck(e.sender.id)
    if (!session || typeof target !== 'string') return null
    const path = actionFilePath(target, session.path ?? null)
    const isFile = path
      ? await stat(path).then(
          (st) => st.isFile(),
          () => false,
        )
      : false
    // a UniWork working copy is never handed to another program
    if (!path || !isFile || opensAsProgram(path) || uniworkIsBound(path)) {
      await ask(e.sender, {
        type: 'warning',
        message: path && isFile ? labels.blocked : labels.missing,
        detail: path ?? target,
      })
      return null
    }
    // the deck may come from anyone: nothing on this machine opens without a yes
    const r = await ask(e.sender, {
      type: 'question',
      buttons: [labels.open, labels.cancel],
      defaultId: 1,
      cancelId: 1,
      message: labels.ask.replace('{name}', basename(path)),
      detail: `${path}\n\n${labels.warn}`,
    })
    return r.response === 0 ? path : null
  }

  ipcMain.handle(
    'slides:open-action-file',
    async (e, target: string, labels: ActionFileLabels): Promise<boolean> => {
      const path = await approvedActionFile(e, target, labels)
      return !!path && (await shell.openPath(path)) === ''
    },
  )

  ipcMain.handle(
    'slides:open-linked-deck',
    async (e, link: LinkedDeckRef, labels: ActionFileLabels): Promise<LinkedDeck | null> => {
      const path = await approvedActionFile(e, link?.target, labels)
      const own = sessions.get(e.sender.id)
      if (!path || !own) return null
      const linked = await readLinkedDeck(path, own.fitWidthPx).catch(() => null)
      if (!linked) {
        // not a deck this app plays: the system's app for it, as before
        await shell.openPath(path)
        return null
      }
      try {
        const deck = {
          slides: buildAllRenderSlides(linked.opened, linked.fitWidthPx),
          startAt: linkedDeckSlide(linked.opened, link),
          customShows: readCustomShows(linked.opened),
          canKeepInk: !!linkedDeckOwner(linked) || extname(path).toLowerCase() === '.pptx',
          notes: linked.opened.deck.slides.map((s) => ({
            text: getSlideNotes(linked.opened.archive, s.path),
            equations: getSlideNotesEquations(linked.opened.archive, s.path),
          })),
        }
        pendingLinkedDecks.set(e.sender.id, linked)
        return deck
      } catch {
        // a deck that opened but cannot be laid out: the show carries on without it
        return null
      }
    },
  )

  /**
   * Keep on the ink question of a linked presentation's show. One a window has open takes
   * the ink as an edit of its own. One read from its file closes with the show, so it is
   * asked about as PowerPoint asks, and Save writes the file.
   */
  ipcMain.handle(
    'slides:keep-linked-deck-ink',
    async (e, op: AddInkToSlidesOp): Promise<LinkedInkKept> => {
      const linked = linkedDecks.get(e.sender.id)?.at(-1)
      if (!linked) return 'discarded'
      const opsOn = (deck: Pick<Session, 'opened'>) =>
        op.slides
          .filter((s) => deck.opened.deck.slides[s.slideIndex] && s.ink.strokes.length)
          .map((s) => inkPartOp(deck, s.slideIndex, op.fitWidthPx, s.ink))
      if (!opsOn(linked).length) return 'discarded'
      const keepInWindow = (owner: Session): LinkedInkKept => {
        const ops = opsOn(owner)
        if (!ops.length) return 'discarded'
        // not written: the show stays up with the ink, as on Cancel
        if (!sessionTxn(owner, { ops })) return 'cancel'
        const payload = {
          slides: buildAllRenderSlides(owner.opened, owner.fitWidthPx),
          size: { cx: owner.opened.deck.size.cx, cy: owner.opened.deck.size.cy },
        }
        for (const id of attachedIds(owner))
          webContents.fromId(id)?.send('slides:deck-changed', payload)
        return 'kept'
      }
      const owner = linkedDeckOwner(linked)
      if (owner) return keepInWindow(owner)
      const path = linked.path
      if (!path || extname(path).toLowerCase() !== '.pptx' || uniworkIsReadOnly(path))
        return 'discarded'
      const { response } = await ask(e.sender, {
        type: 'warning',
        message: tm('linkedSaveMsg', { path }),
        buttons: [tm('menuSave'), tm('btnDontSave'), tm('btnCancel')],
        defaultId: 0,
        cancelId: 2,
        noLink: true,
      })
      if (response === 2) return 'cancel'
      if (response === 1) return 'discarded'
      // the show went on without this presentation while the question was up
      if (linkedDecks.get(e.sender.id)?.at(-1) !== linked) return 'discarded'
      const shown = linked.opened
      try {
        // a window may have saved the file since the link read it: the ink goes onto what is there now
        const now = await readLinkedDeck(path, linked.fitWidthPx)
        // checked after the read too: a window opened while it ran holds the file
        const opened = linkedDeckOwner(linked) ?? (now && linkedDeckOwner(now))
        if (opened) return keepInWindow(opened)
        const ops = now ? opsOn(now) : []
        if (!now || !ops.length) throw new Error(`${path}: ${tm('errUnreadable')}`)
        if (!runTxn(now.opened, { ops }).applied) return 'cancel'
        linked.opened = now.opened
        await writeDeckFile(linked.opened, path)
        return 'kept'
      } catch (err) {
        // the ink went onto a copy: the show keeps the deck it plays, and stays up with its ink
        linked.opened = shown
        await ask(e.sender, { type: 'error', message: String(err) })
        return 'cancel'
      }
    },
  )

  ipcMain.handle('slides:linked-deck-slides', (e) => {
    const linked = linkedDecks.get(e.sender.id)?.at(-1)
    if (!linked) return null
    // a window that opened the file since holds the ink
    const deck = linkedDeckOwner(linked) ?? linked
    return buildAllRenderSlides(deck.opened, linked.fitWidthPx)
  })
}
