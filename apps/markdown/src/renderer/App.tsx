import {
  captureMarkdownSource,
  roundTripMarkdownEnabled,
  serializeMarkdown,
  type MarkdownSourceSnapshot,
} from './markdown/roundtripSerializer'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ImageViewer,
  aiPanelInitiallyOpen,
  rememberAiPanelOpen,
  useAutoSavePref,
  useImageGenerationOffered,
  UniAiMark,
  useAiSidebarEnabled,
  useAccountCut,
  isWriteRefused,
  SAVE_REFUSED_LABELS,
  useHandedFor,
  useHandedLine,
} from '@genoffice/ui'
import {
  pollUntilReady,
  runHeadlessRendererExport,
} from '@genoffice/electron-utils/headless-export'
import { EditorContent, useEditor } from '@tiptap/react'
import {
  FindPanel,
  stepFindMatch,
  type FindFocusRequest,
  type FindPanelStrings,
} from '@genoffice/ui'
import type { Editor } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import { safeExternalUrl } from '@genoffice/electron-utils/safe-external-url'
import { exportImages } from './export/imageExport'
import type { StringKey } from './i18n/locale'
import { countWords } from '../../../docs/src/renderer/word-count'
import { t as translate, useI18n } from './i18n/locale'
import {
  buildFrontmatterRaw,
  frontmatterInner,
  parseDocText,
  stripLegacyFencedDivs,
  type DocEnvelope,
} from './markdown/docText'
import { buildSourceMap, spliceMarkdown, type SourceMap } from './markdown/sourceSplice'
import { applySourceText } from './markdown/sourceView'
import { isSourceMode, textModeForPath, type TextMode } from '../shared/text-mode'
import { renameAction } from '../shared/rename-mode'
import { readSourceText, writeSourceText, type SourceTextFormat } from '../shared/source-text'
import { PlainTextEditor, type PlainTextEditorHandle } from './source/PlainTextEditor'
import { buildExtensions } from './editor/extensions'
import { tiptapFindTarget } from './editor/findTarget'
import { runHistoryOf, setRunFrontmatterSink } from './editor/aiRunHistory'
import { clearAiHighlightsOnSave } from './editor/aiHighlight'
import { syncEditorEditable } from './editor/editable-sync'
import { collectOutline, type OutlineItem } from './editor/outline'
import { rewriteRawHtmlImages } from './editor/rawHtml'
import { buildSlashItems } from './editor/slashCommand'
import type { SlashController, SlashMenuState } from './editor/slashCommand'
import { linkFragmentPosition } from './editor/linkFollow'
import { invalidateWikiHeads } from './editor/wikiSuggest'
import { revealWikiFragment, wikiTarget } from './editor/wikilink'
import type { WikiSuggestController, WikiSuggestState } from './editor/wikiSuggest'
import { dirOf, refreshWebPictures, setImageBaseDir, VIEW_IMAGE_EVENT } from './editor/localImage'
import { Ribbon } from './components/Ribbon'
import {
  isUserMarkdownTheme,
  type MarkdownTheme,
  type UserMarkdownThemeInfo,
} from '../shared/markdown-theme'
import { applyMarkdownTheme } from './user-theme'
import { pageSizeInches, pageViewWidthPx, type MarkdownPageSize } from '../shared/markdown-page'
import { ImageHostDialog } from './components/ImageHostDialog'
import { LinkDialog } from './components/LinkDialog'
import { RedactMenu } from './components/RedactMenu'
import { isModalOpen, keepInputInModal, modalHoldsShortcut } from './modal-open'
import { OutlinePane } from './components/OutlinePane'
import { SourcePane } from './components/SourcePane'
import { SlashMenu, type SlashMenuHandle } from './components/SlashMenu'
import { WikiSuggestMenu, type WikiSuggestMenuHandle } from './components/WikiSuggestMenu'
import { BacklinksPane } from './components/BacklinksPane'
import { TagsPane } from './components/TagsPane'
import { GraphView } from './components/GraphView'
import { ToastHost } from './components/toast'
import { showToast } from './components/toast-bus'
import { TableMenu } from './components/TableMenu'
import { FrontmatterPanel } from './components/FrontmatterPanel'
import { AiAskPopover } from './components/AiAskPopover'
import { AiPanel, type AiPreset, type MarkdownAiDeps } from './ai/AiPanel'
import type { MarkdownMindDeps } from './ai/MarkdownMindPanel'
import { useMindHost } from './ai/use-mind-host'
import { EDIT_QUEUE_MAX, selectionForAnchor, type EditQueueItem } from './ai/edit-queue'
import { addQueueAnchor, clearQueueAnchors, removeQueueAnchors } from './editor/aiQueueAnchors'
import { DOCX_MAX_IMAGE_PX, exportDocxBytes } from './export/docxExport'
import { decodeImageDataUrl, toDocxImage } from './export/exportImage'
import { buildPrintHtml } from './export/printHtml'
import { diagramSvgToPng, renderDiagram } from './editor/diagrams'
import type { DiagramLanguage } from './editor/diagrams'
import type { ExportFormat, SaveMode, UniworkViewState } from '../shared/ipc'
import type { AiSettings } from '@genoffice/ai-provider/browser'
import { uiOp } from './editor/ops'
import { cap, platform } from './capabilities'
import { markdownAria, markdownWindowCommand } from './shortcuts'
import { cleanDraftName } from '../shared/draft-name'

// Loaded when a frame turns out to have Mind: its thread, cards and texts in every
// language would otherwise be a good part of the web build's first load. A chunk that
// cannot be fetched leaves the dock empty and the document open.
const MarkdownMindPanel = lazy(() =>
  import('./ai/MarkdownMindPanel').then(
    ({ MarkdownMindPanel }) => ({ default: MarkdownMindPanel }),
    () => ({ default: () => null }),
  ),
)

type LoadStatus = 'loading' | 'ready' | 'error'
type SaveState = 'idle' | 'saving' | 'saved' | 'failed'
interface MarkdownUniworkLockSeam {
  onUniworkStateChanged?(cb: (path: string) => void): () => void
  uniworkReadOnlySave?(path?: string): Promise<void>
}

const MIN_ZOOM = 50

const MAX_ZOOM = 200
const ZOOM_STEP = 10
const SOURCE_APPLY_DEBOUNCE_MS = 150
const LINK_UNFOLLOWED_KEY = {
  unsaved: 'linkNeedsSave',
  fragment: 'linkFragmentMissing',
  missing: 'wikiLinkUnresolved',
  refused: 'linkNotOpened',
} as const

const EMPTY_ENVELOPE: DocEnvelope = {
  frontmatter: '',
  body: '',
  eol: '\n',
  trailingNewline: true,
  bom: false,
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(binary)
}

function imageSourcesFromEditor(editor: Editor): string[] {
  const sources: string[] = []
  editor.state.doc.descendants((node) => {
    if (node.type.name === 'image' && typeof node.attrs.src === 'string') {
      sources.push(node.attrs.src)
    }
  })
  return sources
}

function applyImageRewrites(
  editor: Editor,
  rewrites: ReadonlyArray<{ from: string; to: string }>,
): void {
  const bySource = new Map(rewrites.map(({ from, to }) => [from, to]))
  if (bySource.size === 0) return
  let transaction = editor.state.tr
  let changed = false
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name !== 'image') return
    const replacement = bySource.get(String(node.attrs.src ?? ''))
    if (!replacement || replacement === node.attrs.src) return
    transaction = transaction.setNodeMarkup(pos, undefined, { ...node.attrs, src: replacement })
    changed = true
  })
  // raw HTML kept verbatim (rawHtml.ts) carries its own <img src> paths
  if (rewriteRawHtmlImages(editor.state.doc, transaction, bySource)) changed = true
  if (!changed) return
  transaction.setMeta('addToHistory', false).setMeta('uiOnly', true)
  editor.view.dispatch(transaction)
}

/** Measure a document image via the DOM (the editor already displays it) */
/** File name for an AI-generated untitled document: first heading, else first words */
export function deriveAutoFileName(editor: Editor): string {
  const doc = editor.state.doc
  for (let i = 0; i < doc.childCount; i++) {
    const node = doc.child(i)
    const text = node.textContent.replace(/\s+/g, ' ').trim()
    if (!text) continue
    const name =
      node.type.name === 'heading'
        ? text.slice(0, 60)
        : text.split(' ').slice(0, 8).join(' ').slice(0, 60)
    return cleanDraftName(name)
  }
  return ''
}

/** noopener: on the web the page that opens must get no handle back to the editor */
function openExternalLink(url: string): void {
  const target = safeExternalUrl(url, { allowedProtocols: ['http:', 'https:', 'mailto:'] })
  if (target) window.open(target, '_blank', 'noopener')
}

export default function App() {
  const { lang, t } = useI18n()
  const [status, setStatus] = useState<LoadStatus>('loading')
  const [filePath, setFilePath] = useState<string | null>(null)
  // a .txt/.json has no block document behind it: it is edited as source so
  // that saving cannot reinterpret it as markdown
  const [textMode, setTextMode] = useState<TextMode>('markdown')
  const textModeRef = useRef<TextMode>('markdown')
  const sourceRef = useRef<PlainTextEditorHandle | null>(null)
  const sourceTextRef = useRef('')
  const sourceFormatRef = useRef<SourceTextFormat>({ bom: false, eol: '\n', trailingNewline: true })
  const sourceMode = isSourceMode(textMode)
  // bumped on every CodeMirror doc change so the ribbon's undo/redo state re-renders
  const [sourceRev, setSourceRev] = useState(0)

  const [dirty, setDirty] = useState(false)
  const [saveState, setSaveState] = useState<SaveState>('idle')
  const [saveRefused, setSaveRefused] = useState(false)
  const saveRefusedRef = useRef(false)
  const exportingImagesRef = useRef(false)
  const [imageExportStatus, setImageExportStatus] = useState<{
    key: StringKey
    params?: Record<string, string | number>
  } | null>(null)
  const [slashState, setSlashState] = useState<SlashMenuState | null>(null)
  const [wikiSuggestState, setWikiSuggestState] = useState<WikiSuggestState | null>(null)
  const [fmOpen, setFmOpen] = useState(false)
  const [fmText, setFmText] = useState('')
  // Persisted so a closed AI panel stays closed on next launch (docs/slides parity)
  const [aiOpen, setAiOpen] = useState(() => aiPanelInitiallyOpen('mdapp.showAi'))
  // the sidebar switch is a soft hide; it closes the panel when it turns off
  const aiSidebarEnabled = useAiSidebarEnabled(setAiOpen)
  const [aiPreset, setAiPreset, aiHanded] = useHandedLine<AiPreset>()
  useHandedFor(aiHanded, { path: filePath })
  const [editQueue, setEditQueue] = useState<EditQueueItem[]>([])
  const editQueueRef = useRef(editQueue)
  editQueueRef.current = editQueue
  const queueSeqRef = useRef(0)
  const [autoSave, setAutoSave] = useAutoSavePref('mdapp.autoSave', window.markdownApi)
  // a UniWork copy never autosaves; a view-only one is not editable
  const [uniwork, setUniwork] = useState<UniworkViewState>({ bound: false, readOnly: false })
  const uniworkRef = useRef(uniwork)
  uniworkRef.current = uniwork
  const [showFind, setShowFind] = useState(false)
  const [findFocus, setFindFocus] = useState<FindFocusRequest>({ field: 'find', nonce: 0 })
  const [outlineOpen, setOutlineOpen] = useState(false)
  const [outlineWidth, setOutlineWidth] = useState(
    () => Number(localStorage.getItem('mdapp.outlineWidth')) || undefined,
  )
  const [backlinksOpen, setBacklinksOpen] = useState(false)
  const [tagsOpen, setTagsOpen] = useState(false)
  const [graphOpen, setGraphOpen] = useState(false)
  const [sourceViewOpen, setSourceViewOpen] = useState(false)
  const [sourceText, setSourceText] = useState('')
  const sourceViewOpenRef = useRef(false)
  const pendingSourceRef = useRef<string | null>(null)
  const sourceApplyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const syncSourceFromEditorRef = useRef<() => void>(() => {})
  // the source view folds long lines only when the reader asks for it (#3098);
  // the choice is kept with the paper theme
  const [sourceWrap, setSourceWrap] = useState(false)
  const sourceWrapChosenRef = useRef(false)
  useEffect(() => {
    window.markdownApi
      .getSourceWrap?.()
      .then((saved) => {
        if (!sourceWrapChosenRef.current) setSourceWrap(saved)
      })
      .catch(() => {})
  }, [])
  const toggleSourceWrap = (): void => {
    const next = !sourceWrap
    sourceWrapChosenRef.current = true
    setSourceWrap(next)
    window.markdownApi.setSourceWrap(next).catch(() => {})
  }
  const [spellcheck, setSpellcheck] = useState(
    () => localStorage.getItem('mdapp.spellcheck') !== '0',
  )
  // paper theme (markdown-themes.css scopes the palette on data-markdown-theme)
  const [mdTheme, setMdTheme] = useState<MarkdownTheme>('default')
  const mdThemeRef = useRef(mdTheme)
  mdThemeRef.current = mdTheme
  /** themes the user added as CSS files (genoffice#3170), listed after the built-in ones */
  const [userThemes, setUserThemes] = useState<UserMarkdownThemeInfo[]>([])
  useEffect(() => {
    window.markdownApi
      .getMarkdownTheme?.()
      .then(setMdTheme)
      .catch(() => {})
  }, [])
  const pickMarkdownTheme = (theme: MarkdownTheme): void => {
    setMdTheme(theme)
    // the boot path applies the saved theme once; live picks apply here
    void applyMarkdownTheme(theme).then((ok) => {
      // the theme's file vanished between listing and picking: back to the default paper
      if (!ok && mdThemeRef.current === theme) pickMarkdownTheme('default')
    })
    window.markdownApi.setMarkdownTheme(theme).catch(() => {})
  }
  const pickMarkdownThemeRef = useRef(pickMarkdownTheme)
  pickMarkdownThemeRef.current = pickMarkdownTheme
  // the themes folder changed: re-list, and re-read the picked user theme so an edit shows at once
  useEffect(() => {
    const refresh = (): void => {
      void window.markdownApi
        .listUserThemes?.()
        .then((themes) => {
          setUserThemes(themes)
          const current = mdThemeRef.current
          if (!isUserMarkdownTheme(current)) return
          if (themes.some((theme) => theme.id === current)) void applyMarkdownTheme(current)
          else pickMarkdownThemeRef.current('default')
        })
        .catch(() => {})
    }
    refresh()
    return window.markdownApi.onUserThemesChanged?.(refresh)
  }, [])
  // page geometry (genoffice#2950): the view shows the picked sheet, the PDF exports on it
  const [mdPageSize, setMdPageSize] = useState<MarkdownPageSize>('auto')
  // the headless export runs before React draws again: it reads the size from the ref
  const mdPageSizeRef = useRef(mdPageSize)
  mdPageSizeRef.current = mdPageSize
  const savedPageSizeRef = useRef<Promise<void> | undefined>(undefined)
  useEffect(() => {
    savedPageSizeRef.current = window.markdownApi
      .getMarkdownPageSize?.()
      .then((size) => {
        mdPageSizeRef.current = size
        setMdPageSize(size)
      })
      .catch(() => {})
  }, [])
  const pickMarkdownPageSize = (size: MarkdownPageSize): void => {
    setMdPageSize(size)
    window.markdownApi.setMarkdownPageSize(size).catch(() => {})
  }
  const mdPageWidthPx = pageViewWidthPx(mdPageSize)
  // off by default: it takes over the editor's right-click menu, and a reader
  // should opt into that rather than discover it
  const [redactEnabled, setRedactEnabled] = useState(
    () => localStorage.getItem('mdapp.redact') === '1',
  )
  const [viewImage, setViewImage] = useState<string | null>(null)
  useEffect(() => {
    const onEvent = (e: Event) => setViewImage((e as CustomEvent<{ src: string }>).detail.src)
    window.addEventListener(VIEW_IMAGE_EVENT, onEvent)
    const off = window.markdownApi.onViewImage((src) => setViewImage(src))
    return () => {
      window.removeEventListener(VIEW_IMAGE_EVENT, onEvent)
      off()
    }
  }, [])
  const [outlineItems, setOutlineItems] = useState<OutlineItem[]>([])
  const [zoom, setZoom] = useState(100)

  const statusRef = useRef<LoadStatus>('loading')
  const dirtyRef = useRef(false)
  const savingRef = useRef(false)
  const [roundTripEnabled] = useState(roundTripMarkdownEnabled)
  const originalSourceRef = useRef<MarkdownSourceSnapshot | undefined>(undefined)
  const envelopeRef = useRef<DocEnvelope>(EMPTY_ENVELOPE)
  const editorRef = useRef<Editor | null>(null)
  // blocks of the text on disk paired with the editor's nodes; null until a
  // file is loaded or saved, and whenever the pairing could not be established
  const sourceMapRef = useRef<SourceMap | null>(null)
  /** the body a save writes: unchanged blocks verbatim from disk, edited runs re-serialized */
  const bodyMarkdown = useCallback((current: Editor): string => {
    const map = sourceMapRef.current
    return map ? spliceMarkdown(current, current.state.doc, map) : current.getMarkdown()
  }, [])
  const filePathRef = useRef<string | null>(null)
  const renameRequest = useRef(0)
  const reloadRevision = useRef(0)
  /** text last read from or written to disk; a watcher tick that reads the same text is a touch, not an edit */
  const diskTextRef = useRef<string | null>(null)
  const overwriteRef = useRef(false)
  const [diskNotice, setDiskNoticeState] = useState<'changed' | 'conflict' | null>(null)
  const diskNoticeRef = useRef<'changed' | 'conflict' | null>(null)
  const setDiskNotice = (next: 'changed' | 'conflict' | null) => {
    reloadRevision.current++
    diskNoticeRef.current = next
    setDiskNoticeState(next)
  }
  const slashMenuRef = useRef<SlashMenuHandle>(null)
  const wikiSuggestMenuRef = useRef<WikiSuggestMenuHandle>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  const zoomOut = useCallback(
    () => setZoom((value) => Math.max(MIN_ZOOM, Math.round(value) - ZOOM_STEP)),
    [],
  )
  const zoomIn = useCallback(
    () => setZoom((value) => Math.min(MAX_ZOOM, Math.round(value) + ZOOM_STEP)),
    [],
  )

  // web frame (capabilities.ts): AI and autosave off, view only without the host's save grant
  const aiEnabled = cap('ai')
  // the selection popover's "Regenerate with AI" chip: host grant + the UniWork cloud
  const [aiSettings, setAiSettings] = useState<AiSettings | null>(null)
  useEffect(() => {
    if (!aiEnabled) return
    const loadSettings = () => void window.markdownApi.getAiSettings().then(setAiSettings)
    loadSettings()
    return window.markdownApi.onAiSettingsChanged?.(loadSettings)
  }, [aiEnabled])
  const imageGenerationOffered = useImageGenerationOffered(cap('imageGeneration'), aiSettings, () =>
    window.markdownApi?.aiGskStatus?.(),
  )
  // the job a web host hands over (`ai.start`, UNI-2264): the boot read and the live subscription
  // start in the same tick, so a preset in between is never lost; the panel mounts (and takes it)
  // once the file has loaded
  useEffect(() => {
    if (!aiEnabled) return
    const take = (preset: { text: string; autoRun?: boolean; displayText?: string } | null) => {
      if (!preset?.text) return
      setAiOpen(true)
      setAiPreset({
        text: preset.text,
        nonce: Date.now(),
        autoRun: preset.autoRun !== false,
        ...(preset.displayText ? { displayText: preset.displayText } : {}),
        ...(platform() === 'web' ? { uniworkOnly: true } : {}),
      })
    }
    void window.markdownApi.consumeAiPreset?.().then(take)
    return window.markdownApi.onAiPreset?.(take)
  }, [aiEnabled, setAiPreset])
  const canEdit = cap('save')
  // the document's Mind where the host grants it; a turn holds the page while it writes
  const mind = useMindHost(status === 'ready' ? filePath : undefined)
  const [mindHolds, setMindHolds] = useState(false)
  const docGenerationRef = useRef(0)
  const mindRewroteRef = useRef<((rewrites: Array<{ from: string; to: string }>) => void) | null>(
    null,
  )

  const markDirty = useCallback(() => {
    if (statusRef.current !== 'ready' || !cap('save')) return
    reloadRevision.current++
    if (dirtyRef.current) {
      // already dirty: the host dedupes an unchanged flag, but a web host that last saw a failed
      // save needs this edit to move its header from "could not be confirmed" back to unsaved
      window.markdownApi.setDirty(true)
      return
    }
    dirtyRef.current = true
    setDirty(true)
    setSaveState('idle')
    window.markdownApi.setDirty(true)
  }, [])

  const [imageHostOpen, setImageHostOpen] = useState(false)
  const [linkDialogOpen, setLinkDialogOpen] = useState(false)

  const insertImage = useCallback(() => {
    void (async () => {
      const relPath = await window.markdownApi.pickImage()
      const current = editorRef.current
      if (relPath && current) uiOp(current, { op: 'insertImage', after: 'selection', src: relPath })
    })()
  }, [])

  /**
   * Land on the heading a wiki link pointed at. The fragment waited in main
   * for this path — the shell activates an open tab without waking anything —
   * so it is taken here, once the note is actually on screen.
   */
  const jumpToWikiFragment = useCallback((path: string): void => {
    const current = editorRef.current
    if (!current) return
    // The browser test harness stubs markdownApi without the Electron-only
    // wiki channels; a missing API here means nothing to jump to, not a
    // failed load.
    if (typeof window.markdownApi.takeWikiFragment !== 'function') return
    void window.markdownApi.takeWikiFragment(path).then((fragment) => {
      if (!fragment || filePathRef.current !== path) return
      const pos = linkFragmentPosition(current.state.doc, fragment)
      if (pos === null) {
        const href = `#${fragment}`
        showToast(translate(LINK_UNFOLLOWED_KEY.fragment, { href }), 'error')
        return
      }
      revealWikiFragment(current.view, pos)
    })
  }, [])

  /**
   * Close an unresolved `[[link]]` the Obsidian way: create the note it names
   * and open it. Main decides where the file lands (beside this document, or
   * under the vault root when the target carries a directory) and never
   * overwrites; the answer carries the `#fragment`, so opening rides the same
   * path every resolved link takes and no document text has to change.
   */
  const createWikiNoteAndOpen = useCallback(
    (target: string): void => {
      // The browser test harness stubs markdownApi without the Electron-only
      // wiki channels; a missing API leaves the link as written.
      if (typeof window.markdownApi.createWikiNote !== 'function') return
      void window.markdownApi.createWikiNote({ target }).then((result) => {
        if (!result.ok) {
          showToast(translate('wikiLinkUnresolved', { target }), 'error')
          return
        }
        void window.markdownApi.rememberWikiFragment(result.path, result.fragment)
        void window.markdownApi.openSourcePath(result.path)
        // a link into the note already on screen opens no tab; jump here
        if (filePathRef.current === result.path) jumpToWikiFragment(result.path)
      })
    },
    [jumpToWikiFragment],
  )

  // A wiki link into a note this view already shows only activates its tab, so
  // main says the fragment is waiting. A view still loading that path takes it
  // from its load instead.
  useEffect(
    () =>
      window.markdownApi.onWikiFragmentReady?.((path) => {
        if (filePathRef.current === path) jumpToWikiFragment(path)
      }),
    [jumpToWikiFragment],
  )

  const extensions = useMemo(() => {
    const controller: SlashController = {
      onOpen: setSlashState,
      onUpdate: setSlashState,
      onKeyDown: (event) => slashMenuRef.current?.handleKey(event) ?? false,
      onClose: () => setSlashState(null),
    }
    const wikiSuggestController: WikiSuggestController = {
      onOpen: setWikiSuggestState,
      onUpdate: setWikiSuggestState,
      onKeyDown: (event) => wikiSuggestMenuRef.current?.handleKey(event) ?? false,
      onClose: () => setWikiSuggestState(null),
    }
    return buildExtensions({
      slashController: controller,
      slashItems: () =>
        buildSlashItems({ insertImage: filePathRef.current ? insertImage : undefined }),
      wikiSuggestController,
      wikiLink: {
        getDocumentPath: () => filePathRef.current ?? '',
        onOpen: (path, fragment) => {
          // a frame holds one document: a link to another file has nowhere to go there
          if (!cap('wikiVault')) return Promise.resolve('refused')
          void window.markdownApi.rememberWikiFragment(path, fragment)
          const opening = window.markdownApi.openSourcePath(path)
          // a link into the note already on screen opens no tab; jump here
          if (filePathRef.current === path) jumpToWikiFragment(path)
          return opening
        },
        // the module-level `t`, not the hook's: this memo holds the closure for
        // the life of the editor, and the hook's `t` is a new function each render
        onUnresolved: (target, embed) => {
          // an embed of a missing file usually names a picture, which an empty
          // note cannot stand in for; only a link creates its note
          if (embed || !cap('wikiVault')) {
            showToast(translate('wikiLinkUnresolved', { target }), 'error')
            return
          }
          createWikiNoteAndOpen(wikiTarget(target))
        },
      },
      openExternal: openExternalLink,
      onLinkUnfollowed: (reason, href) =>
        showToast(translate(LINK_UNFOLLOWED_KEY[reason], { href, target: href }), 'error'),
      blockLink: {
        getDocumentPath: () => filePathRef.current ?? '',
        onCopied: (link) => showToast(translate('blockLinkCopied', { link })),
        onNothing: () => showToast(translate('blockLinkNone'), 'error'),
      },
    })
  }, [createWikiNoteAndOpen, insertImage, jumpToWikiFragment])

  // status-bar text statistics: Word's CJK counting rule (asian chars count
  // one by one, non-asian words by whitespace) shared with the docs status bar
  const [docStats, setDocStats] = useState<{ words: number; chars: number } | null>(null)
  const statsOf = (text: string) => ({
    words: countWords(text),
    chars: Array.from(text).length,
  })

  const editor = useEditor({
    extensions,
    content: '',
    autofocus: true,
    editorProps: { attributes: { class: 'doc-editor', spellcheck: String(spellcheck) } },
    // uiOnly transactions (toggle fold state) never reach the file — not dirty
    onUpdate: ({ editor: updated, transaction }) => {
      if (!transaction.getMeta('uiOnly')) markDirty()
      setOutlineItems(collectOutline(updated))
      setDocStats(statsOf(updated.getText()))
      syncSourceFromEditorRef.current()
    },
  })
  editorRef.current = editor
  filePathRef.current = filePath

  useEffect(() => {
    localStorage.setItem('mdapp.spellcheck', spellcheck ? '1' : '0')
    editor?.setOptions({
      editorProps: { attributes: { class: 'doc-editor', spellcheck: String(spellcheck) } },
    })
  }, [editor, spellcheck])

  useEffect(() => {
    if (outlineWidth) localStorage.setItem('mdapp.outlineWidth', String(outlineWidth))
  }, [outlineWidth])
  const tiptapTarget = useMemo(() => (editor ? tiptapFindTarget(editor) : null), [editor])
  // source mode searches the buffer the user is actually looking at
  const findTarget = sourceMode ? (sourceRef.current?.findTarget() ?? null) : tiptapTarget

  useEffect(() => {
    setImageBaseDir(filePath ? dirOf(filePath) : null)
  }, [filePath])

  // web frame: fresh picture URLs / a picture that became missing (the host's api.assets.resolve)
  useEffect(() => {
    if (!editor) return
    return window.markdownApi?.onAssetsChanged?.(() => refreshWebPictures(editor.view.dom))
  }, [editor])

  useEffect(() => {
    let live = true
    if (!filePath) {
      setUniwork({ bound: false, readOnly: false })
      return
    }
    // the browser harness may not expose the method: a missing or failed answer is a plain local file
    const query = () => {
      void Promise.resolve(window.markdownApi.uniworkState?.())
        .then((state) => {
          if (live) setUniwork({ bound: state?.bound === true, readOnly: state?.readOnly === true })
        })
        .catch(() => {
          if (live) setUniwork({ bound: false, readOnly: false })
        })
    }
    query()
    // EL-1(b) VEL-2: the edit lock makes readOnly change while the document stays open
    const unsubscribe = (window.markdownApi as MarkdownUniworkLockSeam).onUniworkStateChanged?.(
      (p) => {
        if (p === filePath) query()
      },
    )
    return () => {
      live = false
      unsubscribe?.()
    }
  }, [filePath])

  // view only when the web host withholds save or the UniWork copy is view only
  useEffect(() => {
    if (editor) syncEditorEditable(editor, !canEdit || uniwork.readOnly)
  }, [editor, canEdit, status, uniwork.readOnly])

  /**
   * Read `path` and put it on the surface its extension calls for. Shared by
   * the initial load and by a rename that crossed surfaces, so a file cannot
   * end up on one surface because of the path it happened to be renamed to.
   */
  const loadFromPath = useCallback(
    (path: string, raw: string) => {
      docGenerationRef.current++
      diskTextRef.current = raw
      overwriteRef.current = false
      setDiskNotice(null)
      const mode = textModeForPath(path)
      textModeRef.current = mode
      setTextMode(mode)
      if (sourceApplyTimerRef.current) clearTimeout(sourceApplyTimerRef.current)
      sourceApplyTimerRef.current = null
      pendingSourceRef.current = null
      setSourceViewOpen(false)
      if (isSourceMode(mode)) {
        // source files keep their own bytes; the block editor never sees them
        const { text, format } = readSourceText(raw)
        sourceTextRef.current = text
        sourceFormatRef.current = format
        setDocStats(statsOf(text))
        setFilePath(path)
        setFmText('')
        setFmOpen(false)
        setOutlineItems([])
        return
      }
      const envelope = parseDocText(raw)
      envelopeRef.current = envelope
      setImageBaseDir(dirOf(path))
      // the initial load must not be undoable — Cmd+Z right after opening
      // would otherwise blank the document (and Cmd+S overwrite the file)
      const body = stripLegacyFencedDivs(envelope.body)
      editor
        ?.chain()
        .setMeta('addToHistory', false)
        .setContent(body, { contentType: 'markdown' })
        .setTextSelection(1)
        .run()
      if (editor) {
        sourceMapRef.current = buildSourceMap(editor, editor.state.doc, body)
        originalSourceRef.current = roundTripEnabled
          ? captureMarkdownSource(raw, envelope, editor.state.doc)
          : undefined
      }
      setFilePath(path)
      const inner = frontmatterInner(envelope.frontmatter)
      setFmText(inner)
      setFmOpen(inner !== '')
    },
    [editor, roundTripEnabled],
  )

  useEffect(() => {
    if (!editor) return
    let cancelled = false
    void (async () => {
      try {
        const path = await window.markdownApi.consumePending()
        if (cancelled) return
        if (path) {
          const raw = await window.markdownApi.readFile(path)
          if (cancelled) return
          loadFromPath(path, raw)
          jumpToWikiFragment(path)
          // LAG-F1 (web frame): the document is mounted; the lag detector's settle stamp starts now
          window.markdownApi.noteDocumentMounted?.()
        } else {
          envelopeRef.current = { ...EMPTY_ENVELOPE }
        }
        statusRef.current = 'ready'
        setStatus('ready')
        // web: a restored draft (not the saved file) was loaded, so the document starts dirty
        if (path && window.markdownApi.consumeRecovered?.() != null) markDirty()
      } catch (err) {
        console.error('[markdown] load failed:', err)
        if (!cancelled) {
          statusRef.current = 'error'
          setStatus('error')
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [editor, roundTripEnabled, loadFromPath, markDirty, jumpToWikiFragment])

  const onFrontmatterChange = useCallback(
    (inner: string) => {
      // a view-only UniWork copy has no editable properties (panel, AI, MCP alike)
      if (uniworkRef.current.readOnly) return
      setFmText(inner)
      envelopeRef.current.frontmatter = buildFrontmatterRaw(inner)
      markDirty()
    },
    [markDirty],
  )

  /**
   * Write a source-mode file. The text goes to disk exactly as the editor
   * holds it, with the file's own BOM and line endings restored — no markdown
   * serialization, no image extraction, no trailing-newline fixups.
   */
  const doSaveSource = useCallback(
    async (mode: SaveMode, origin?: 'auto', nativeSaveId?: number): Promise<boolean> => {
      const allowed = mode === 'saveAs' ? cap('saveAs') : cap('save')
      if (statusRef.current !== 'ready' || savingRef.current || !allowed) return false
      if (mode === 'save' && !origin && uniworkRef.current.bound && uniworkRef.current.readOnly) {
        void (window.markdownApi as MarkdownUniworkLockSeam)
          .uniworkReadOnlySave?.()
          ?.catch(() => {})
        return false
      }
      if (diskNoticeRef.current && !overwriteRef.current) {
        // the user has not chosen between the two versions yet; autosave must not pick for them
        setDiskNotice('conflict')
        return false
      }
      savingRef.current = true
      setSaveState('saving')
      const textAtSave = sourceTextRef.current
      try {
        const written = writeSourceText(textAtSave, sourceFormatRef.current)
        const result = await window.markdownApi.save({
          text: written,
          imageSources: [],
          mode,
          overwrite: overwriteRef.current,
          ...(origin ? { origin } : {}),
          ...(nativeSaveId === undefined ? {} : { nativeSaveId }),
        })
        if (result.ok && 'path' in result) {
          diskTextRef.current = written
          overwriteRef.current = false
          setDiskNotice(null)
          // an edit that landed mid-write is still unsaved
          const unchanged = sourceTextRef.current === textAtSave
          setFilePath(result.path)
          if (unchanged) {
            dirtyRef.current = false
            setDirty(false)
            window.markdownApi.setDirty(false)
            setSaveState('saved')
          } else {
            dirtyRef.current = true
            setDirty(true)
            window.markdownApi.setDirty(true)
            setSaveState('idle')
          }
          return true
        }
        if (!result.ok && result.conflict) setDiskNotice('conflict')
        saveRefusedRef.current = !result.ok && isWriteRefused(result.error)
        setSaveRefused(saveRefusedRef.current)
        setSaveState(result.ok ? 'idle' : 'failed')
        return false
      } catch (err) {
        console.error('[markdown] save failed:', err)
        saveRefusedRef.current = isWriteRefused(err)
        setSaveRefused(saveRefusedRef.current)
        setSaveState('failed')
        return false
      } finally {
        savingRef.current = false
      }
    },
    [],
  )

  // Textareas normalize newlines to LF; retain the file's line endings when
  // taking a snapshot or applying it, rather than rewriting on every keystroke.
  const pendingFileText = useCallback(() => {
    const value = pendingSourceRef.current
    return value !== null && envelopeRef.current.eol === '\r\n'
      ? value.replace(/\n/g, '\r\n')
      : value
  }, [])

  /** Snapshot the active surface without committing an edit or moving the caret. */
  const currentFileText = useCallback((): string | null => {
    if (statusRef.current !== 'ready') return null
    // the ref, not the state: a load is marked ready before React has drawn the new mode
    if (isSourceMode(textModeRef.current)) {
      return writeSourceText(sourceTextRef.current, sourceFormatRef.current)
    }
    const pending = pendingFileText()
    if (pending !== null) return pending
    const current = editorRef.current
    if (!current) return null
    return serializeMarkdown(
      envelopeRef.current,
      current.state.doc,
      () => bodyMarkdown(current),
      originalSourceRef.current,
    )
  }, [bodyMarkdown, pendingFileText])

  // web bridge: the text a save would write now, read by the draft writer without saving
  useEffect(() => window.markdownApi.provideText?.(currentFileText), [currentFileText])

  const openSource = useCallback(() => {
    // a plain text file is its source already
    if (isSourceMode(textModeRef.current)) return
    const text = currentFileText()
    if (text === null) return
    setSourceText(text)
    // the Find panel drives a selection in the canvas the user can no longer see
    setShowFind(false)
    setSourceViewOpen(true)
  }, [currentFileText])

  /** Push the pane's pending text into the editor now (the keystroke path is debounced). */
  const flushSource = useCallback(() => {
    if (sourceApplyTimerRef.current) clearTimeout(sourceApplyTimerRef.current)
    sourceApplyTimerRef.current = null
    const text = pendingFileText()
    if (text === null) return
    pendingSourceRef.current = null
    const current = editorRef.current
    if (!current || statusRef.current !== 'ready') return
    const hadFrontmatter = envelopeRef.current.frontmatter !== ''
    const applied = applySourceText(current, text)
    envelopeRef.current = applied.envelope
    sourceMapRef.current = applied.sourceMap
    // Model equality cannot distinguish two spellings of the same Markdown.
    // After editing the source, the new map owns its spelling, not the old disk snapshot.
    originalSourceRef.current = undefined
    const inner = frontmatterInner(applied.envelope.frontmatter)
    setFmText(inner)
    // surface a frontmatter block that just appeared, but leave a panel the
    // user closed on purpose closed
    if (inner && !hadFrontmatter) setFmOpen(true)
  }, [pendingFileText])

  const closeSource = useCallback(() => {
    flushSource()
    setSourceViewOpen(false)
  }, [flushSource])

  const toggleSource = useCallback(() => {
    if (sourceViewOpenRef.current) closeSource()
    else openSource()
  }, [closeSource, openSource])

  // A keystroke is re-parsed into the editor rather than saved, so save,
  // autosave, the AI tools and the outline keep reading one document. The
  // re-parse is debounced; the pane itself updates immediately.
  const onSourceChange = useCallback(
    (text: string) => {
      // a view-only copy never takes source edits (the pane is read-only; this is the backstop)
      if (uniworkRef.current.readOnly || !cap('save')) return
      setSourceText(text)
      pendingSourceRef.current = text
      setDocStats(statsOf(text))
      markDirty()
      if (sourceApplyTimerRef.current) clearTimeout(sourceApplyTimerRef.current)
      sourceApplyTimerRef.current = setTimeout(flushSource, SOURCE_APPLY_DEBOUNCE_MS)
    },
    [flushSource, markDirty],
  )

  const onSourceFocusChange = useCallback(() => {
    flushSource()
    const text = currentFileText()
    if (text !== null) setSourceText(text)
  }, [currentFileText, flushSource])

  // An AI run or external reload landing while the pane is open must show up
  // there; while the textarea is focused the user's own half-typed text wins.
  syncSourceFromEditorRef.current = () => {
    if (!sourceViewOpenRef.current || pendingSourceRef.current !== null) return
    if (document.activeElement?.classList.contains('source-textarea')) return
    const text = currentFileText()
    if (text !== null) setSourceText(text)
  }

  useEffect(() => {
    sourceViewOpenRef.current = sourceViewOpen
  }, [sourceViewOpen])

  useEffect(
    () => () => {
      renameRequest.current++
      reloadRevision.current++
      clearTimeout(sourceApplyTimerRef.current ?? undefined)
    },
    [],
  )

  /** Serialize and write to disk; false when canceled/failed (caller keeps the tab open) */
  const doSave = useCallback(
    async (
      mode: SaveMode,
      suggestedName?: string,
      origin?: 'auto',
      nativeSaveId?: number,
    ): Promise<boolean> => {
      if (isSourceMode(textModeRef.current)) return doSaveSource(mode, origin, nativeSaveId)
      flushSource()
      const current = editorRef.current
      const allowed = mode === 'saveAs' ? cap('saveAs') : cap('save')
      if (!current || statusRef.current !== 'ready' || savingRef.current || !allowed) return false
      // EL-1(b) VEL-1: an explicit Save on a read-only bound copy asks main to
      // explain the lock instead of writing (Save As and unbound files keep
      // today's path)
      if (mode === 'save' && !origin && uniworkRef.current.bound && uniworkRef.current.readOnly) {
        void (window.markdownApi as MarkdownUniworkLockSeam)
          .uniworkReadOnlySave?.()
          ?.catch(() => {})
        return false
      }
      if (diskNoticeRef.current && !overwriteRef.current) {
        setDiskNotice('conflict')
        return false
      }
      savingRef.current = true
      setSaveState('saving')
      try {
        // edits landing while the write is in flight (AI streaming, fast typing)
        // must keep the document dirty — compare doc identity after the await
        const docAtSave = current.state.doc
        const fmAtSave = envelopeRef.current.frontmatter
        const sourceAtSave = originalSourceRef.current
        const mapAtSave = sourceMapRef.current
        let body: string | undefined
        const text = serializeMarkdown(
          envelopeRef.current,
          current.state.doc,
          () => (body = bodyMarkdown(current)),
          sourceAtSave,
        )
        const imageSources = imageSourcesFromEditor(current)
        const result = await window.markdownApi.save({
          text,
          imageSources,
          mode,
          suggestedName,
          overwrite: overwriteRef.current,
          ...(origin ? { origin } : {}),
          ...(nativeSaveId === undefined ? {} : { nativeSaveId }),
        })
        if (result.ok && 'path' in result) {
          diskTextRef.current = result.writtenText ?? text
          overwriteRef.current = false
          setDiskNotice(null)
          // what this note offers `[[...#` has just changed on disk
          invalidateWikiHeads()
          const unchanged =
            pendingSourceRef.current === null &&
            editorRef.current?.state.doc === docAtSave &&
            envelopeRef.current.frontmatter === fmAtSave
          // Save As can rewrite sources absent from the visual projection (e.g. HTML).
          // Never reuse a snapshot containing paths from the previous location.
          if (result.imageRewrites?.length) originalSourceRef.current = undefined
          if (result.imageRewrites?.length && editorRef.current) {
            applyImageRewrites(editorRef.current, result.imageRewrites)
            mindRewroteRef.current?.(result.imageRewrites)
          }
          // the next save splices against what is now on disk: after image
          // rewrites that is writtenText paired with the rewritten document
          if (result.writtenText === undefined) {
            // Source typed during the write already has a newer map, which alone holds
            // its reference definitions.
            if (sourceMapRef.current === mapAtSave) {
              sourceMapRef.current = buildSourceMap(
                current,
                docAtSave,
                body ?? stripLegacyFencedDivs(parseDocText(text).body),
              )
            }
          } else {
            sourceMapRef.current =
              unchanged && editorRef.current
                ? buildSourceMap(
                    editorRef.current,
                    editorRef.current.state.doc,
                    stripLegacyFencedDivs(parseDocText(result.writtenText).body),
                  )
                : null
          }
          if (
            unchanged &&
            sourceAtSave?.source === text &&
            result.writtenText !== undefined &&
            editorRef.current
          ) {
            originalSourceRef.current = captureMarkdownSource(
              result.writtenText,
              envelopeRef.current,
              editorRef.current.state.doc,
            )
          }
          setImageBaseDir(dirOf(result.path))
          setFilePath(result.path)
          // the AI marker goes with a user Save (an autosave keeps it)
          if (editorRef.current) clearAiHighlightsOnSave(editorRef.current, origin)
          if (unchanged) {
            dirtyRef.current = false
            setDirty(false)
            window.markdownApi.setDirty(false)
            setSaveState('saved')
          } else {
            // the main process cleared its dirty flag on write — re-assert it
            dirtyRef.current = true
            setDirty(true)
            window.markdownApi.setDirty(true)
            setSaveState('idle')
          }
          return true
        }
        if (!result.ok && result.conflict) setDiskNotice('conflict')
        saveRefusedRef.current = !result.ok && isWriteRefused(result.error)
        setSaveRefused(saveRefusedRef.current)
        setSaveState(result.ok ? 'idle' : 'failed')
        return false
      } catch (err) {
        console.error('[markdown] save failed:', err)
        saveRefusedRef.current = isWriteRefused(err)
        setSaveRefused(saveRefusedRef.current)
        setSaveState('failed')
        return false
      } finally {
        savingRef.current = false
      }
    },
    [bodyMarkdown, flushSource, doSaveSource],
  )

  /**
   * A Save the user asked for: a write the file or its folder refuses goes on
   * to Save As. Autosave, close and tool saves stay on `doSave` and only report.
   */
  const saveByUser = useCallback(
    async (mode: SaveMode, nativeSaveId?: number): Promise<boolean> => {
      saveRefusedRef.current = false
      const saved = await doSave(mode, undefined, undefined, nativeSaveId)
      if (saved || mode !== 'save' || !saveRefusedRef.current) return saved
      showToast(SAVE_REFUSED_LABELS[lang], 'error')
      // a UniWork copy stays where it is: a local Save As would not reach UniWork
      if (uniworkRef.current.bound) return false
      while (savingRef.current) await new Promise((resolve) => setTimeout(resolve, 50))
      // the native request is used up by the refused write: Save As asks on its own
      const moved = await doSave('saveAs')
      // cancelled or failed too: the file still refuses the write, so keep saying so
      if (!moved) {
        setSaveRefused(true)
        setSaveState('failed')
      }
      return moved
    },
    [doSave, lang],
  )

  /** another program wrote the file: swap the text in, keep caret and scroll, leave undo history alone */
  const reloadFromDisk = useCallback(
    (path: string, raw: string) => {
      const current = editorRef.current
      const caret = current?.state.selection.from ?? 1
      const scrollTop = scrollRef.current?.scrollTop ?? 0
      // loadFromPath replaces the content; with the status parked the resulting update is not an edit
      statusRef.current = 'loading'
      try {
        loadFromPath(path, raw)
        if (isSourceMode(textModeForPath(path))) {
          sourceRef.current?.setDoc(readSourceText(raw).text)
          setSourceRev((n) => n + 1)
        }
      } finally {
        statusRef.current = 'ready'
      }
      if (current && !isSourceMode(textModeForPath(path))) {
        current
          .chain()
          .setMeta('addToHistory', false)
          .setMeta('uiOnly', true)
          .setTextSelection(Math.min(caret, current.state.doc.content.size))
          .run()
      }
      requestAnimationFrame(() => {
        if (scrollRef.current) scrollRef.current.scrollTop = scrollTop
      })
      dirtyRef.current = false
      setDirty(false)
      window.markdownApi.setDirty(false)
      setSaveState('idle')
    },
    [loadFromPath],
  )

  const reloadNow = useCallback(async () => {
    const path = filePathRef.current
    if (!path || savingRef.current) return
    const revision = ++reloadRevision.current
    try {
      const raw = await window.markdownApi.readFile(path)
      // The decision discards only the version the user saw when they clicked Reload.
      if (revision !== reloadRevision.current || path !== filePathRef.current || savingRef.current)
        return
      reloadFromDisk(path, raw)
      window.markdownApi.ackFileChangedOnDisk?.()
    } catch (err) {
      console.error('[markdown] reload from disk failed:', err)
    }
  }, [reloadFromDisk])

  const keepMine = useCallback(() => {
    overwriteRef.current = true
    setDiskNotice(null)
    window.markdownApi.ackFileChangedOnDisk?.()
  }, [])

  const overwriteNow = useCallback(() => {
    overwriteRef.current = true
    setDiskNotice(null)
    void doSave('save')
  }, [doSave])

  /** `outPath` (headless export only) skips the save dialog; resolves true when a file was written. */
  const runExport = useCallback(
    async (format: ExportFormat, outPath?: string) => {
      // a source file has no rendered document to export
      if (sourceMode) return false
      // host Print renders its PDF through this same export, so `print` alone passes it; the
      // bridge still refuses a plain Export PDF without the `exportPdf` grant
      if (format === 'pdf' ? !(cap('exportPdf') || cap('print')) : !cap('saveAs')) return false
      const current = editorRef.current
      if (!current || statusRef.current !== 'ready') return false
      const suggestedName =
        (filePathRef.current
          ? filePathRef.current.replace(/^.*[/\\]/, '').replace(/\.(md|markdown)$/i, '')
          : deriveAutoFileName(current)) || 'Untitled'
      if (format === 'png') {
        if (exportingImagesRef.current) return false
        exportingImagesRef.current = true
        setImageExportStatus({ key: 'appExportingImages' })
        try {
          await document.fonts.ready
          await Promise.all(
            [
              ...current.view.dom.querySelectorAll<HTMLImageElement>(
                'img[src]:not(.ProseMirror-separator)',
              ),
            ].map((image) => image.decode().catch(() => {})),
          )
          const result = await exportImages(
            buildPrintHtml(current.view.dom, suggestedName),
            suggestedName,
            (count) => setImageExportStatus({ key: 'appExportImagesProgress', params: { count } }),
          )
          if (!result.ok) throw new Error(result.error)
          if ('canceled' in result) {
            setImageExportStatus(null)
            return false
          }
          setImageExportStatus({
            key: 'appExportImagesDone',
            params: { count: result.count ?? 0, dir: result.path },
          })
          return true
        } catch (err) {
          setImageExportStatus({
            key: 'appExportImagesFailed',
            params: { error: err instanceof Error ? err.message : String(err) },
          })
          return false
        } finally {
          exportingImagesRef.current = false
        }
      }
      try {
        if (format === 'pdf') {
          const html = buildPrintHtml(current.view.dom, suggestedName)
          const sheet = pageSizeInches(mdPageSizeRef.current)
          const result = await window.markdownApi.exportPdf({
            html,
            suggestedName,
            ...(outPath ? { outPath } : {}),
            ...(sheet ? { pageSize: sheet } : {}),
          })
          if (!result.ok) console.error('[markdown] pdf export failed:', result.error)
          return result.ok && !('canceled' in result)
        }
        const loadImage = async (src: string, displayWidthPx?: number) => {
          const data = decodeImageDataUrl(src) ?? (await window.markdownApi.readImage(src))
          return data ? toDocxImage(data, DOCX_MAX_IMAGE_PX, undefined, displayWidthPx) : null
        }
        const rasterizeDiagram = async (source: string, language: DiagramLanguage) => {
          const result = await renderDiagram(language, source)
          return result.ok ? diagramSvgToPng(result.svg, DOCX_MAX_IMAGE_PX) : null
        }
        const bytes = await exportDocxBytes(current.getJSON(), loadImage, rasterizeDiagram)
        const result = await window.markdownApi.exportDocx({
          base64: bytesToBase64(bytes),
          suggestedName,
          mode: format === 'docs' ? 'openInDocs' : 'dialog',
        })
        if (!result.ok) console.error('[markdown] docx export failed:', result.error)
        return result.ok && !('canceled' in result)
      } catch (err) {
        console.error('[markdown] export failed:', err)
        return false
      }
    },
    [sourceMode],
  )

  /**
   * The web frame's Export Word entry (the desktop owns it in the shell File menu): builds the .docx
   * in the renderer and the bridge downloads it. A failure is announced; the desktop's silent
   * console error stays for the menu route.
   */
  const exportWordFromRibbon = useCallback(async () => {
    if (!(await runExport('docx'))) showToast(t('exportFailed'), 'error')
    // eslint-disable-next-line react-hooks/exhaustive-deps -- t is not referentially stable
  }, [runExport])

  // Headless export mode (--headless-export): this renderer lives in a hidden
  // window whose only job is to run the File menu's PDF export against a path
  // the CLI chose, then report back so the main process can quit.
  const headlessExportStartedRef = useRef(false)
  useEffect(() => {
    if (headlessExportStartedRef.current) return
    headlessExportStartedRef.current = true
    void (async () => {
      const outPath = await window.markdownApi.consumeHeadlessExport()
      if (!outPath) return
      const report = await runHeadlessRendererExport(
        outPath,
        async () => {
          await savedPageSizeRef.current
          await pollUntilReady(() => {
            if (statusRef.current === 'error') throw new Error('the input document did not open')
            return statusRef.current === 'ready'
          }, 'no document opened')
        },
        (target) => runExport('pdf', target),
      )
      window.markdownApi.headlessExportDone(report)
    })()
  }, [runExport])

  /**
   * Print through the same self-contained HTML the PDF export uses, loaded into a
   * hidden same-session iframe (md-asset:// images keep resolving) — printing the
   * live page would drag the ribbon/panels along, and Electron has no built-in
   * preview to crop them out.
   */
  const sourceHistory = useMemo(
    () => ({
      canUndo: sourceRef.current?.canUndo() ?? false,
      canRedo: sourceRef.current?.canRedo() ?? false,
      undo: () => {
        sourceRef.current?.undo()
        sourceRef.current?.focus()
      },
      redo: () => {
        sourceRef.current?.redo()
        sourceRef.current?.focus()
      },
    }),
    // sourceRev is the change signal; the ref itself is stable
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sourceRev, sourceMode],
  )

  const printingRef = useRef(false)
  const printDoc = useCallback(async () => {
    const current = editorRef.current
    if (!current || statusRef.current !== 'ready' || printingRef.current || !cap('print')) return
    printingRef.current = true
    const title =
      (filePathRef.current
        ? filePathRef.current.replace(/^.*[/\\]/, '').replace(/\.(md|markdown|txt|json)$/i, '')
        : deriveAutoFileName(current)) || 'Untitled'
    let printRoot: HTMLElement = current.view.dom
    if (sourceMode) {
      printRoot = document.createElement('div')
      const pre = document.createElement('pre')
      pre.textContent = sourceTextRef.current
      printRoot.appendChild(pre)
    }
    const frame = document.createElement('iframe')
    frame.style.position = 'fixed'
    frame.style.right = '100%'
    frame.style.bottom = '100%'
    frame.style.width = '0'
    frame.style.height = '0'
    frame.style.border = '0'
    try {
      await new Promise<void>((resolve) => {
        frame.onload = () => resolve()
        frame.srcdoc = buildPrintHtml(printRoot, title)
        document.body.appendChild(frame)
      })
      const fdoc = frame.contentDocument
      const fwin = frame.contentWindow
      if (!fdoc || !fwin) return
      // the export path passes printToPDF margins instead; the dialog needs @page
      const sheet = pageSizeInches(mdPageSize)
      const pageStyle = fdoc.createElement('style')
      pageStyle.textContent = sheet
        ? `@page { size: ${sheet.width}in ${sheet.height}in; margin: 0.6in; }`
        : '@page { margin: 0.6in; }'
      fdoc.head.appendChild(pageStyle)
      await Promise.all([...fdoc.images].map((img) => img.decode().catch(() => {})))
      // resolve on afterprint so the frame survives until the dialog closes (cancel included)
      await new Promise<void>((resolve) => {
        fwin.addEventListener('afterprint', () => resolve())
        fwin.print()
      })
    } catch (err) {
      console.error('[markdown] print failed:', err)
    } finally {
      frame.remove()
      printingRef.current = false
    }
  }, [sourceMode, mdPageSize])

  useEffect(() => {
    const offExport = window.markdownApi.onExportRequest((format) => {
      if (!isModalOpen()) void runExport(format)
    })
    const offPrint = window.markdownApi.onPrintRequest(() => {
      if (!isModalOpen()) void printDoc()
    })
    return () => {
      offExport()
      offPrint()
    }
  }, [runExport, printDoc])

  const openFind = useCallback((replace: boolean) => {
    if (statusRef.current !== 'ready') return
    if (isModalOpen()) return
    setShowFind(true)
    setFindFocus((f) => ({ field: replace ? 'replace' : 'find', nonce: f.nonce + 1 }))
  }, [])

  useEffect(() => {
    const offSave = window.markdownApi.onSaveRequest((mode, request) => {
      const reply = request?.reply ?? window.markdownApi.sendSaveRequestAck
      void (async () => {
        // same as the close-save path: wait out an in-flight autosave instead of
        // answering false, or an MCP save-and-close during a blur autosave fails
        while (savingRef.current) {
          await new Promise((resolve) => setTimeout(resolve, 50))
        }
        return request?.unattended
          ? doSave(mode, undefined, undefined, request.id)
          : saveByUser(mode, request?.id)
      })().then(reply, () => reply(false))
    })
    // MCP read of this open document: hand back the same serialization a save
    // would write, so unsaved edits are included. Staying silent while the
    // editor is still loading keeps the main process retrying its request
    // instead of failing on a document that is merely not ready yet.
    const offReadText = window.markdownApi.onReadTextRequest(() => {
      try {
        const text = currentFileText()
        if (text !== null) window.markdownApi.sendReadTextResult({ text })
      } catch (err) {
        window.markdownApi.sendReadTextResult({
          error: err instanceof Error ? err.message : String(err),
        })
      }
    })
    const offClose = window.markdownApi.onCloseSaveRequest((request) => {
      const reply = request?.reply ?? window.markdownApi.sendCloseSaveResult
      void (async () => {
        // A close-save arriving during an in-flight autosave must wait for it
        // instead of failing (the old immediate `false` from `savingRef` made
        // "Save and close" silently give up during a blur autosave — the same
        // bug the docs app fixed with its save serializer).
        while (savingRef.current) {
          await new Promise((resolve) => setTimeout(resolve, 50))
        }
        // The in-flight save may have already persisted everything.
        if (!dirtyRef.current) {
          return true
        }
        const ok = await doSave('save', undefined, undefined, request?.id)
        return ok && !dirtyRef.current
      })().then(reply, () => reply(false))
    })
    const offDisk = window.markdownApi.onFileChangedOnDisk?.((changedPath) => {
      // the watcher keeps refusing saves until the change is acknowledged; a
      // change parked behind the bar stays unacknowledged until the user decides
      let awaitingUser = false
      void (async () => {
        try {
          if (changedPath !== filePathRef.current || statusRef.current !== 'ready') return
          const raw = await window.markdownApi.readFile(changedPath)
          if (changedPath !== filePathRef.current || raw === diskTextRef.current) return
          const dirtyNow = dirtyRef.current || savingRef.current
          if (dirtyNow) {
            diskTextRef.current = raw
            // A newer outside edit voids an earlier "Keep mine" so saves cannot clobber it.
            overwriteRef.current = false
            setDiskNotice('changed')
            awaitingUser = true
            return
          }
          reloadFromDisk(changedPath, raw)
        } catch (err) {
          console.error('[markdown] reload after external change failed:', err)
        } finally {
          if (!awaitingUser) window.markdownApi.ackFileChangedOnDisk?.()
        }
      })()
    })
    const offRenamed = window.markdownApi.onFileRenamed((newPath) => {
      reloadRevision.current++
      // A rename that changes the extension changes what the file is, so the
      // open document has to follow it onto the matching surface. Reloading
      // throws away unsaved edits, so a dirty document is refused instead —
      // the file on disk is untouched and the tab stays open.
      const request = ++renameRequest.current
      const from = filePathRef.current
      const onDisk = diskTextRef.current
      const action = renameAction(from, newPath, dirtyRef.current)
      if (action === 'keep') {
        setFilePath(newPath)
        return
      }
      if (action === 'block-dirty') {
        showToast(t('renameNeedsSave'), 'error')
        return
      }
      void (async () => {
        try {
          const raw = await window.markdownApi.readFile(newPath)
          if (request !== renameRequest.current || filePathRef.current !== from) return
          // Edits and saves can overtake a slow read just as a second rename can.
          if (
            diskTextRef.current !== onDisk ||
            savingRef.current ||
            renameAction(from, newPath, dirtyRef.current) === 'block-dirty'
          ) {
            showToast(t('renameNeedsSave'), 'error')
            return
          }
          // loadFromPath replaces the content with addToHistory off, so the
          // old surface's undo stack cannot walk back into a document that
          // has a different shape now
          loadFromPath(newPath, raw)
        } catch (err) {
          console.error('[markdown] reload after rename failed:', err)
        }
      })()
    })
    const onKeyDown = (event: KeyboardEvent) => {
      // Only window-level commands are claimed here (and only they are preventDefault'ed):
      // text and block keys, Ctrl+Shift+S strikethrough among them, go on to the editor
      // with a dialog open only Save reaches the page
      if ((event.ctrlKey || event.metaKey) && modalHoldsShortcut(event)) return
      const command = markdownWindowCommand(event)
      if (!command) return
      event.preventDefault()
      if (isModalOpen() && command !== 'save' && command !== 'saveAs') return
      switch (command) {
        case 'save':
        case 'saveAs':
          void saveByUser(command)
          return
        case 'print':
          void printDoc()
          return
        case 'find':
        case 'replace':
          openFind(command === 'replace')
          return
        case 'findNext':
          // an open panel steps to the next hit; a closed one opens (Word's "repeat Find")
          if (!stepFindMatch('next')) openFind(false)
          return
        case 'toggleSource':
          toggleSource()
          return
        case 'zoomIn':
          zoomIn()
          return
        case 'zoomOut':
          zoomOut()
          return
        case 'zoomReset':
          setZoom(100)
          return
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('beforeinput', keepInputInModal, true)
    return () => {
      offSave()
      offReadText()
      offClose()
      offDisk?.()
      offRenamed()
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('beforeinput', keepInputInModal, true)
    }
  }, [
    currentFileText,
    doSave,
    saveByUser,
    printDoc,
    zoomIn,
    zoomOut,
    openFind,
    toggleSource,
    loadFromPath,
    reloadFromDisk,
    t,
  ])

  // Chromium reports trackpad pinch as ctrl+wheel. Also support Cmd/Ctrl+scroll
  // while the pointer is over the document canvas.
  useEffect(() => {
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return
      if (!(event.target as HTMLElement | null)?.closest?.('.editor-scroll')) return
      event.preventDefault()
      setZoom((value) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value - event.deltaY * 0.6)))
    }
    window.addEventListener('wheel', onWheel, { passive: false })
    return () => window.removeEventListener('wheel', onWheel)
  }, [])

  useEffect(() => {
    rememberAiPanelOpen('mdapp.showAi', aiOpen)
  }, [aiOpen])

  // autosave: every 30s and on window blur, silently persist pending changes
  // (same policy as the docs app; untitled documents are skipped — the first
  // save must go through the explicit save path that names the file)
  useEffect(() => {
    if (!autoSave || !filePath || !cap('autoSave') || uniwork.bound) return
    const tick = () => {
      if (!dirtyRef.current) return
      if (editorRef.current?.view.composing) return // don't interrupt IME input
      void doSave('save', undefined, 'auto')
    }
    const id = window.setInterval(tick, 30_000)
    window.addEventListener('blur', tick)
    return () => {
      window.clearInterval(id)
      window.removeEventListener('blur', tick)
    }
  }, [autoSave, filePath, uniwork.bound, doSave])

  // ---- selection-scoped AI edit queue (anchors live in the editor as decorations) ----
  const getQueueItem = useCallback(
    (qid: string) => editQueueRef.current.find((item) => item.qid === qid),
    [],
  )
  const queueAdd = useCallback((instruction: string): void => {
    const current = editorRef.current
    if (!current) return
    const { from, to, empty } = current.state.selection
    if (empty || editQueueRef.current.length >= EDIT_QUEUE_MAX) return
    const qid = `q${++queueSeqRef.current}`
    addQueueAnchor(current, qid, from, to)
    const capturedText = current.state.doc
      .textBetween(from, to, ' ', ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80)
    setEditQueue((queue) => [...queue, { qid, instruction, capturedText }])
  }, [])
  const queueUpdate = useCallback(
    (qid: string, instruction: string): void =>
      setEditQueue((queue) => queue.map((i) => (i.qid === qid ? { ...i, instruction } : i))),
    [],
  )
  const queueRemove = useCallback((qid: string): void => {
    if (editorRef.current) removeQueueAnchors(editorRef.current, [qid])
    setEditQueue((queue) => queue.filter((i) => i.qid !== qid))
  }, [])
  const queueClear = useCallback((): void => {
    if (editorRef.current) clearQueueAnchors(editorRef.current)
    setEditQueue([])
  }, [])
  // another account signed in over this tab: the panel starts over, and what this window holds
  // for the first one goes with it
  const accountCut = useAccountCut(() => {
    queueClear()
    setAiPreset(null)
  })
  /** a submission hands its items to the run and drops them from the queue */
  const queueConsume = useCallback((qids: string[]): void => {
    if (editorRef.current) removeQueueAnchors(editorRef.current, qids)
    setEditQueue((queue) => queue.filter((i) => !qids.includes(i.qid)))
  }, [])
  const queueFocus = useCallback((qid: string): void => {
    const current = editorRef.current
    if (!current) return
    const selection = selectionForAnchor(current, qid)
    if (!selection) return
    current.view.dispatch(current.state.tr.setSelection(selection).scrollIntoView())
    current.view.focus()
  }, [])
  /** outline click: move the cursor into the heading and scroll it into view */
  const jumpToOutline = useCallback((pos: number): void => {
    const current = editorRef.current
    if (!current) return
    const selection = TextSelection.near(current.state.doc.resolve(pos))
    current.view.dispatch(current.state.tr.setSelection(selection).scrollIntoView())
    current.view.focus()
  }, [])
  const askSendNow = useCallback(
    (text: string): void => {
      setAiOpen(true)
      setAiPreset({ text, nonce: Date.now() })
    },
    [setAiPreset],
  )

  // Ctrl/Cmd+Z / redo of an AI run (or a failed batch) also moves the properties block the run
  // changed: the run's undo step carries it (editor/aiRunHistory.ts)
  useEffect(() => {
    if (!editor) return
    setRunFrontmatterSink(editor, (raw) => {
      envelopeRef.current.frontmatter = raw
      const inner = frontmatterInner(raw)
      setFmText(inner)
      setFmOpen(inner !== '')
      markDirty()
    })
    return () => setRunFrontmatterSink(editor, null)
  }, [editor, markDirty])

  const aiDeps: MarkdownAiDeps = {
    getEditor: () => editorRef.current,
    // envelopeRef, not fmText state: a write-then-read within one AI run must
    // see the new value before React commits
    getFrontmatter: () => frontmatterInner(envelopeRef.current.frontmatter),
    setFrontmatter: (inner) => {
      const before = envelopeRef.current.frontmatter
      onFrontmatterChange(inner)
      setFmOpen(inner.trim() !== '')
      // inside an AI run the change joins the run's one undo step
      if (editorRef.current)
        runHistoryOf(editorRef.current).recordFrontmatter(before, envelopeRef.current.frontmatter)
    },
    // snapshots carry body + the raw frontmatter block (structured, no
    // file-text round-trip) so a rollback also reverts set_frontmatter and
    // an untouched block restores byte-for-byte
    getSnapshot: () => ({
      body: editorRef.current ? bodyMarkdown(editorRef.current) : '',
      frontmatter: envelopeRef.current.frontmatter,
    }),
    restoreSnapshot: (snapshot) => {
      const current = editorRef.current
      if (!current) return
      envelopeRef.current.frontmatter = snapshot.frontmatter
      const inner = frontmatterInner(snapshot.frontmatter)
      setFmText(inner)
      setFmOpen(inner !== '')
      current.commands.setContent(snapshot.body, { contentType: 'markdown' })
      sourceMapRef.current = buildSourceMap(current, current.state.doc, snapshot.body)
      markDirty()
    },
    onRunDone: (mutated) => {
      // AI wrote into a never-saved document: the panel asks before anything is saved, offering
      // a name from the content ('' = nothing to derive, the dialog starts with the untitled name)
      if (!mutated || filePathRef.current || !editorRef.current) return null
      return deriveAutoFileName(editorRef.current) ?? ''
    },
    // the Save click on that offer: the normal first-save dialog, pre-filled with the name
    onSaveOffer: (name) => void doSave('save', name || undefined),
  }

  const mindDeps: MarkdownMindDeps = {
    ...aiDeps,
    rawFrontmatter: () => envelopeRef.current.frontmatter,
    generation: () => docGenerationRef.current,
    flushSource,
    restoreEditable: () => {
      const current = editorRef.current
      if (current) syncEditorEditable(current, !cap('save') || uniworkRef.current.readOnly)
    },
    sourceText: () => (isSourceMode(textModeRef.current) ? currentFileText() : null),
  }

  const fileName = filePath ? filePath.replace(/^.*[/\\]/, '') : null
  // no local "Saved" on a UniWork copy: the title-bar chip says whether the Save reached UniWork
  const statusText =
    saveState === 'saving'
      ? t('saving')
      : saveState === 'failed'
        ? saveRefused
          ? SAVE_REFUSED_LABELS[lang]
          : t('saveFailed')
        : dirty
          ? t('unsaved')
          : saveState === 'saved' && !uniwork.bound
            ? t('savedOk')
            : ''

  const findStrings: FindPanelStrings = {
    findPlaceholder: t('findPlaceholder'),
    replacePlaceholder: t('replacePlaceholder'),
    matchCase: t('matchCase'),
    wholeWord: t('wholeWord'),
    noResults: t('noResults'),
    prevMatch: t('prevMatch'),
    nextMatch: t('nextMatch'),
    closeEsc: t('closeEsc'),
    prevName: t('prevName'),
    nextName: t('nextName'),
    closeName: t('closeName'),
    replace: t('replace'),
    replaceAll: t('replaceAll'),
  }

  if (status === 'error') {
    return (
      <div className="app">
        <div className="center-note">{t('loadError')}</div>
      </div>
    )
  }

  return (
    <div className="app">
      <Ribbon
        editor={editor}
        disabled={status !== 'ready'}
        dirty={dirty}
        onSave={() => void saveByUser('save')}
        onSaveAs={() => void doSave('saveAs')}
        onExport={
          platform() === 'web' && cap('saveAs') ? () => void exportWordFromRibbon() : undefined
        }
        exportDisabled={status !== 'ready'}
        onFind={() => openFind(false)}
        autoSave={autoSave}
        onToggleAutoSave={setAutoSave}
        uniworkBound={uniwork.bound}
        readOnly={uniwork.readOnly || !canEdit}
        imageEnabled={Boolean(filePath)}
        mdTheme={mdTheme}
        onMarkdownTheme={pickMarkdownTheme}
        userThemes={userThemes}
        onOpenThemesFolder={() => void window.markdownApi.openUserThemesFolder?.()}
        mdPageSize={mdPageSize}
        onMarkdownPageSize={pickMarkdownPageSize}
        onInsertImage={insertImage}
        onImageHost={cap('imageHost') ? () => setImageHostOpen(true) : undefined}
        onLinkDialog={() => setLinkDialogOpen(true)}
        frontmatterOpen={fmOpen}
        onToggleFrontmatter={() => setFmOpen((v) => !v)}
        sourceViewOpen={sourceViewOpen}
        onToggleSource={toggleSource}
        outlineOpen={outlineOpen}
        onToggleOutline={() => setOutlineOpen((v) => !v)}
        hasOutline={outlineItems.length > 0}
        backlinksOpen={backlinksOpen}
        tagsOpen={tagsOpen}
        onToggleBacklinks={() =>
          setBacklinksOpen((v) => {
            if (!v) setTagsOpen(false)
            return !v
          })
        }
        onToggleTags={() =>
          setTagsOpen((v) => {
            if (!v) setBacklinksOpen(false)
            return !v
          })
        }
        onOpenGraph={() => setGraphOpen(true)}
        onCopyBlockLink={() => editor?.commands.copyBlockLink()}
        spellcheck={spellcheck}
        onToggleSpellcheck={() => setSpellcheck((v) => !v)}
        sourceMode={sourceMode}
        sourceHistory={sourceMode ? sourceHistory : undefined}
        showAutoSave={cap('autoSave')}
        showAi={aiEnabled}
        aiOpen={aiOpen}
        onToggleAi={() => setAiOpen((v) => !v)}
        onAiPreset={(text) => {
          setAiOpen(true)
          setAiPreset({ text, nonce: Date.now() })
        }}
        redactEnabled={redactEnabled}
        onToggleRedact={(on) => {
          setRedactEnabled(on)
          localStorage.setItem('mdapp.redact', on ? '1' : '0')
        }}
      />
      {status === 'loading' && <div className="center-note">{t('loading')}</div>}
      {status === 'ready' && diskNotice && (
        <div className="disk-notice" role="status">
          <span>{t(diskNotice === 'changed' ? 'diskChangedMsg' : 'diskConflictMsg')}</span>
          <button type="button" onClick={() => void reloadNow()}>
            {t('diskReload')}
          </button>
          <button type="button" onClick={diskNotice === 'changed' ? keepMine : overwriteNow}>
            {t(diskNotice === 'changed' ? 'diskKeepMine' : 'diskOverwrite')}
          </button>
        </div>
      )}
      <div className="app-main" style={status === 'ready' ? undefined : { display: 'none' }}>
        {aiEnabled && (
          <div
            className={`ai-dock${aiOpen ? '' : ' collapsed'}${
              !aiSidebarEnabled && !aiOpen ? ' ai-dock-off' : ''
            }`}
          >
            {!aiOpen && aiSidebarEnabled && (
              <button
                className="ai-rail"
                data-tip={t('aiOpenAssistant')}
                aria-label={t('aiOpenAssistant')}
                onClick={() => setAiOpen(true)}
              >
                <UniAiMark size={22} />
              </button>
            )}
            {/* mounted only after the file is loaded so chat history resolves against the real path */}
            {status === 'ready' && mind && (
              <Suspense fallback={null}>
                <MarkdownMindPanel
                  key={accountCut}
                  host={mind}
                  documentName={fileName ?? ''}
                  deps={mindDeps}
                  filePath={filePath}
                  preset={aiPreset}
                  handed={aiHanded}
                  onCollapse={() => setAiOpen(false)}
                  editQueue={editQueue}
                  onQueueEditInstruction={queueUpdate}
                  onQueueRemove={queueRemove}
                  onQueueClear={queueClear}
                  onQueueFocus={queueFocus}
                  onQueueConsume={queueConsume}
                  readOnly={uniwork.readOnly}
                  open={aiOpen}
                  sourceView={sourceViewOpen}
                  rewritesRef={mindRewroteRef}
                  onHoldChange={setMindHolds}
                />
              </Suspense>
            )}
            {status === 'ready' && mind === undefined && (
              <AiPanel
                key={accountCut}
                restoreHistory={accountCut === 0}
                deps={aiDeps}
                filePath={filePath}
                preset={aiPreset}
                handed={aiHanded}
                onCollapse={() => setAiOpen(false)}
                editQueue={editQueue}
                onQueueEditInstruction={queueUpdate}
                onQueueRemove={queueRemove}
                onQueueClear={queueClear}
                onQueueFocus={queueFocus}
                onQueueConsume={queueConsume}
                readOnly={uniwork.readOnly}
                open={aiOpen}
                onExpand={() => setAiOpen(true)}
              />
            )}
          </div>
        )}
        {outlineOpen && !sourceMode && (
          <OutlinePane
            items={outlineItems}
            onJump={jumpToOutline}
            width={outlineWidth}
            onResize={setOutlineWidth}
          />
        )}
        {backlinksOpen && !sourceMode && (
          <BacklinksPane
            path={filePath}
            onOpen={(path) => void window.markdownApi.openSourcePath(path)}
          />
        )}
        {tagsOpen && !sourceMode && (
          <TagsPane onOpen={(path) => void window.markdownApi.openSourcePath(path)} />
        )}
        {/* queued selection edits live here: the tab must not sleep over them, panel shown or not */}
        {editQueue.length > 0 && <span data-ai-held="" hidden />}
        <div className="app-content">
          {showFind && findTarget && (
            <FindPanel
              target={findTarget}
              strings={findStrings}
              onClose={() => setShowFind(false)}
              focusRequest={findFocus}
            />
          )}
          {/* Two different things, three branches. A .txt/.json has no block
              document behind it at all, so its source text replaces the canvas
              outright. The markdown source view is a different case: there the
              editor still owns a live ProseMirror view, and unmounting
              EditorContent tears it down, so the canvas stays mounted and only
              hidden while SourcePane sits beside it. */}
          {sourceMode ? (
            <div className="source-editor">
              <PlainTextEditor
                ref={sourceRef}
                initialText={sourceTextRef.current}
                mode={textMode === 'json' ? 'json' : 'plain'}
                spellcheck={spellcheck}
                readOnly={!canEdit || uniwork.readOnly}
                onChange={(text) => {
                  if (uniworkRef.current.readOnly || !cap('save')) return
                  sourceTextRef.current = text
                  setSourceRev((n) => n + 1)
                  markDirty()
                }}
              />
            </div>
          ) : (
            <>
              <div
                className={`editor-scroll${sourceViewOpen ? ' source-off' : ''}`}
                ref={scrollRef}
              >
                <div
                  className="doc-page"
                  style={{
                    zoom: zoom / 100,
                    ...(mdPageWidthPx ? { '--md-page-width': `${mdPageWidthPx}px` } : {}),
                  }}
                >
                  {fmOpen && (
                    <FrontmatterPanel
                      value={fmText}
                      onChange={onFrontmatterChange}
                      readOnly={!canEdit || uniwork.readOnly || mindHolds}
                    />
                  )}
                  <EditorContent editor={editor} />
                </div>
              </div>
              {sourceViewOpen && (
                <SourcePane
                  value={sourceText}
                  onChange={onSourceChange}
                  onFocusChange={onSourceFocusChange}
                  readOnly={!canEdit || uniwork.readOnly || mindHolds}
                  wrap={sourceWrap}
                  onToggleWrap={toggleSourceWrap}
                />
              )}
            </>
          )}
          <footer className="status-bar">
            <div className="status-left">
              {imageExportStatus && (
                <span className="status-item status-export" role="status">
                  {t(imageExportStatus.key, imageExportStatus.params)}
                </span>
              )}
              {fileName && <span className="status-item status-file">{fileName}</span>}
              {/* on the web the host announces view-only (banner + live region): cap viewOnlyChip is off there */}
              {!canEdit && cap('viewOnlyChip') && status === 'ready' && (
                <span className="status-item status-view-only">{t('viewOnly')}</span>
              )}
              {fileName && docStats && (
                <span className="status-item status-stats">
                  {t('statusWords', { n: docStats.words })} ·{' '}
                  {t('statusChars', { n: docStats.chars })}
                </span>
              )}
            </div>
            <div className="status-right">
              {statusText && cap('saveStatus') && (
                <span className={`status-save status-${saveState}`}>{statusText}</span>
              )}
              <button
                type="button"
                className="zoom-btn"
                aria-label={t('zoomOut')}
                aria-keyshortcuts={markdownAria('zoomOut') || undefined}
                onClick={zoomOut}
                disabled={zoom <= MIN_ZOOM}
              >
                −
              </button>
              <input
                className="zoom-slider"
                type="range"
                min={MIN_ZOOM}
                max={MAX_ZOOM}
                step={ZOOM_STEP}
                value={Math.round(zoom)}
                aria-label={t('zoom')}
                onChange={(event) => setZoom(Number(event.target.value))}
              />
              <button
                type="button"
                className="zoom-btn"
                aria-label={t('zoomIn')}
                aria-keyshortcuts={markdownAria('zoomIn') || undefined}
                onClick={zoomIn}
                disabled={zoom >= MAX_ZOOM}
              >
                +
              </button>
              <span className="zoom-value">{Math.round(zoom)}%</span>
            </div>
          </footer>
        </div>
      </div>
      {!sourceMode && (
        <SlashMenu ref={slashMenuRef} state={slashState} onDismiss={() => setSlashState(null)} />
      )}
      {!sourceMode && (
        <WikiSuggestMenu
          ref={wikiSuggestMenuRef}
          state={wikiSuggestState}
          onDismiss={() => setWikiSuggestState(null)}
        />
      )}
      {/* the model lives behind `ai`: with the key off (web frame) a stored toggle has nothing to hide from */}
      <RedactMenu
        editor={editor}
        enabled={aiEnabled && redactEnabled && canEdit && !uniwork.readOnly}
      />
      <ToastHost />
      {graphOpen && (
        <GraphView
          current={filePath}
          onClose={() => setGraphOpen(false)}
          onOpen={(path) => {
            setGraphOpen(false)
            void window.markdownApi.openSourcePath(path)
          }}
        />
      )}
      {linkDialogOpen && editor && (
        <LinkDialog
          onCancel={() => setLinkDialogOpen(false)}
          onSubmit={(href) => {
            // asked first: a refused edit would still move the focus to the text
            const made =
              editor.can().setLink({ href }) &&
              uiOp(editor, { op: 'setLink', target: 'selection', href })
            if (made) setLinkDialogOpen(false)
            return made
          }}
        />
      )}
      {imageHostOpen && (
        <ImageHostDialog onClose={() => setImageHostOpen(false)} onSaved={() => {}} />
      )}
      {viewImage && (
        <ImageViewer
          src={viewImage}
          lang={lang}
          labels={{
            zoomIn: t('zoomIn'),
            zoomOut: t('zoomOut'),
            actualSize: t('imageActualSize'),
            fitToWindow: t('imageFitWindow'),
            save: t('saveImageAs'),
            close: t('closeEsc'),
            closeName: t('closeName'),
          }}
          onClose={() => setViewImage(null)}
          onSave={() => void window.markdownApi.saveImageAs(viewImage)}
        />
      )}
      {!sourceMode && <TableMenu editor={editor} scrollRef={scrollRef} zoom={zoom} />}
      {editor && !sourceMode && status === 'ready' && aiEnabled && canEdit && !uniwork.readOnly && (
        <AiAskPopover
          // its words are one account's: another one gets a new box
          key={accountCut}
          editor={editor}
          imageGenerationOffered={imageGenerationOffered}
          queueFull={editQueue.length >= EDIT_QUEUE_MAX}
          getItem={getQueueItem}
          onSendNow={askSendNow}
          onQueueAdd={queueAdd}
          onQueueUpdate={queueUpdate}
          onQueueRemove={queueRemove}
        />
      )}
    </div>
  )
}
