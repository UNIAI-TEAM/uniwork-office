/**
 * The document's Mind for a Markdown file: the shared panel, over the same tools the earlier panel
 * runs. Mind edits the document directly; a turn holds the page and is one undo step.
 */
import { useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import type { MindMapTreeNode } from '@genoffice/agent-core'
import { mindMapToMermaid } from '@genoffice/agent-core/mind-map'
import type { AiSettings } from '@genoffice/ai-provider/browser'
import {
  AI_PANEL_WIDTH_DEFAULT,
  AiPanelSideButton,
  aiPanelWidthAtPointer,
  AiSaveDraftCard,
  belowDraft,
  MindMapCard,
  clampAiPanelWidth,
  ClarifyCard,
  loadAiPanelWidth,
  MindPanel,
  mindRunStop,
  reportMindRun,
  saveAiPanelWidth,
  useHandedQuestion,
  useMindSession,
  useOverlayDock,
  useUniworkNotice,
  type HandedQuestions,
  type MindDocumentHost,
} from '@genoffice/ui'
import type { Editor } from '@tiptap/core'
import { NodeSelection, TextSelection } from '@tiptap/pm/state'

import { cap, platform } from '../capabilities'
import { clearAiHighlights } from '../editor/aiHighlight'
import { queueAnchorRange } from '../editor/aiQueueAnchors'
import { uiOp } from '../editor/ops'
import { redactDocRange } from '../editor/redact'
import { aiLangDirective, useI18n } from '../i18n/locale'
import { IconCollapse, MODEL_BRIDGE, type AiPreset, type MarkdownAiDeps } from './AiPanel'
import { streamDocDraft } from './doc-draft'
import { navigateToBlock } from './doc-nav'
import { clearEditFence, selectionFence, setEditFence } from './edit-fence'
import { buildQueueInstruction, liveItems, resolveQueue, type EditQueueItem } from './edit-queue'
import { EditQueueCard } from './EditQueueCard'
import { createMarkdownSkill } from './markdown-skill'
import { createMarkdownMindPort, type MarkdownMindHost, type MarkdownMindPort } from './mind-port'
import { forMind } from './mind-skill'
import { createRunPictures, type RunPictures } from './run-pictures'
import { holdRanges, type HeldRanges } from './selection-hold'
import type { AskClarification, ClarifyQuestion } from './tools'
import { createElectronTransport } from './transport'

const PANEL_WIDTH_KEY = 'markdown-ai-panel-width'

/** what the panel needs of App beyond what the earlier panel takes */
export interface MarkdownMindDeps extends MarkdownAiDeps {
  /** the raw properties block as it stands */
  rawFrontmatter(): string
  /** counts the documents put into the editor */
  generation(): number
  /** source-pane text still waiting goes into the editor now */
  flushSource(): void
  /** the editor's own editability, once a turn has let the page go */
  restoreEditable(): void
  /** the text of a .txt / .json file, which has no block document behind it; else null */
  sourceText(): string | null
}

const ASIAN_RE =
  /[ᄀ-ᇿ⺀-⿟、-〿぀-ヿ㄀-ㄯ㄰-㆏㇀-ㇿ㐀-䶿一-鿿가-힯豈-﫿！-｠￠-￦]|[\uD840-\uD87F][\uDC00-\uDFFF]/g
const NON_ASIAN_WORD_RE = /[A-Za-z0-9À-ɏ]+(?:['-][A-Za-z0-9À-ɏ]+)*/g
const countWords = (text: string): number =>
  (text.match(ASIAN_RE) ?? []).length + (text.match(NON_ASIAN_WORD_RE) ?? []).length

/** the map at the end of the document, as a mermaid diagram the person can edit; one undo step */
function insertMindMap(editor: Editor, tree: MindMapTreeNode): void {
  if (!editor.isEditable) return
  uiOp(editor, {
    op: 'insertContent',
    after: editor.state.doc.childCount - 1,
    markdown: ['```mermaid', mindMapToMermaid(tree), '```'].join('\n'),
  })
}

export function MarkdownMindPanel({
  host,
  documentName,
  deps,
  filePath,
  preset,
  handed,
  onCollapse,
  open = true,
  editQueue = [],
  onQueueEditInstruction,
  onQueueRemove,
  onQueueClear,
  onQueueFocus,
  onQueueConsume,
  readOnly = false,
  sourceView = false,
  rewritesRef,
  onHoldChange,
}: {
  host: MindDocumentHost
  documentName: string
  deps: MarkdownMindDeps
  filePath: string | null
  preset?: AiPreset | null
  handed?: { current: HandedQuestions<AiPreset> }
  onCollapse: () => void
  open?: boolean
  editQueue?: EditQueueItem[]
  onQueueEditInstruction?: (qid: string, instruction: string) => void
  onQueueRemove?: (qid: string) => void
  onQueueClear?: () => void
  onQueueFocus?: (qid: string) => void
  onQueueConsume?: (qids: string[]) => void
  /** a view-only document: Mind reads and answers, it never edits */
  readOnly?: boolean
  /** the source pane stands in front of the document */
  sourceView?: boolean
  /** App tells the panel here that a save renamed pictures */
  rewritesRef: { current: ((rewrites: Array<{ from: string; to: string }>) => void) | null }
  /** a turn takes the page, or lets it go: the other places that write follow */
  onHoldChange: (held: boolean) => void
}): React.JSX.Element | null {
  const { lang, t } = useI18n()
  const live = useRef({ deps, readOnly, lang, onHoldChange })
  live.current = { deps, readOnly, lang, onHoldChange }
  const editor = deps.getEditor()!
  const sourceFile = deps.sourceText() !== null
  const viewOnly = readOnly || sourceFile || !cap('save')

  const [paused, setPaused] = useState(false)
  const [writing, setWriting] = useState<number | null>(null)
  const [partial, setPartial] = useState<number | null>(null)
  const partialRef = useRef<((keep: boolean) => void) | null>(null)
  const [clarify, setClarify] = useState<ClarifyQuestion[] | null>(null)
  const clarifyRef = useRef<((r: { answers: string; cancelled?: boolean }) => void) | null>(null)
  const [redoRefused, setRedoRefused] = useState(false)
  const [saveOffer, setSaveOffer] = useState<string | null>(null)
  const goneRef = useRef(false)
  const stopRef = useRef<() => void>(() => {})
  const turnRef = useRef<string | undefined>(undefined)
  /** the selection the question being asked is scoped to */
  const heldRef = useRef<HeldRanges | null>(null)
  const holdsRef = useRef(new Set<HeldRanges>())
  const picturesRef = useRef<RunPictures | null>(null)

  const settleClarify = (result: { answers: string; cancelled?: boolean }) => {
    clarifyRef.current?.(result)
    clarifyRef.current = null
    setClarify(null)
  }
  const askClarification: AskClarification = (questions) =>
    new Promise((resolve) => {
      clarifyRef.current = resolve
      setClarify(questions)
    })
  const decidePartial = (keep: boolean) => {
    partialRef.current?.(keep)
    partialRef.current = null
    setPartial(null)
  }

  const settingsRef = useRef<AiSettings | null>(null)
  useEffect(() => {
    let alive = true
    const sync = () => {
      void window.markdownApi
        ?.getAiSettings?.()
        ?.then((s) => {
          if (alive) settingsRef.current = s
        })
        .catch(() => {})
    }
    sync()
    const off = window.markdownApi?.onAiSettingsChanged?.(sync)
    window.addEventListener('focus', sync)
    return () => {
      alive = false
      off?.()
      window.removeEventListener('focus', sync)
    }
  }, [open])

  useEffect(() => {
    goneRef.current = false
    picturesRef.current = createRunPictures(editor, setRedoRefused)
    const holds = holdsRef.current
    return () => {
      goneRef.current = true
      picturesRef.current?.dispose()
      partialRef.current?.(false)
      partialRef.current = null
      clarifyRef.current?.({ answers: '', cancelled: true })
      clarifyRef.current = null
      for (const held of holds) held.release()
      holds.clear()
    }
  }, [editor])

  // the chip and the queue rows follow the selection and the document
  const [, redraw] = useState(0)
  useEffect(() => {
    const bump = () => redraw((n) => n + 1)
    editor.on('selectionUpdate', bump)
    editor.on('update', bump)
    return () => {
      editor.off('selectionUpdate', bump)
      editor.off('update', bump)
    }
  }, [editor])

  const transportRef = useRef<ReturnType<typeof createElectronTransport> | null>(null)
  transportRef.current ??= createElectronTransport(() => settingsRef.current!)

  const hostRef = useRef<MarkdownMindHost>(null!)
  hostRef.current = {
    editor: () => editor,
    frontmatter: () => live.current.deps.rawFrontmatter(),
    generation: () => live.current.deps.generation(),
    writable: () => cap('save') && !live.current.readOnly,
    flush: () => live.current.deps.flushSource(),
    restoreEditable: () => live.current.deps.restoreEditable(),
    blocked: () => setPaused(true),
    turnNamed: (turnId) => {
      turnRef.current = turnId
    },
    runStarted(_question, runId) {
      turnRef.current = undefined
      setPaused(false)
      setSaveOffer(null)
      setRedoRefused(false)
      live.current.onHoldChange(true)
      reportMindRun(
        window.markdownApi,
        true,
        mindRunStop(
          () => stopRef.current(),
          () => decidePartial(false),
        ),
      )
      picturesRef.current?.begin(runId)
      clearAiHighlights(editor)
    },
    runEnded(mutated, sealed) {
      heldRef.current = null
      settleClarify({ answers: '', cancelled: true })
      // a write a stop cut off may still wait for "keep or discard": the page stays its
      void sealed.then(() => {
        if (!editor.isDestroyed) clearEditFence(editor)
        reportMindRun(window.markdownApi, false)
        live.current.onHoldChange(false)
        if (goneRef.current) return
        setWriting(null)
        setPaused(false)
        const offer = live.current.deps.onRunDone(mutated)
        setSaveOffer(typeof offer === 'string' ? offer : null)
        redraw((n) => n + 1)
      })
    },
  }

  const portRef = useRef<MarkdownMindPort | null>(null)
  if (!portRef.current) {
    const skill = createMarkdownSkill(
      () => editor,
      {
        read: () => live.current.deps.getFrontmatter(),
        write: (inner) => live.current.deps.setFrontmatter(inner),
      },
      // no picture tool of the editor's own: Mind makes pictures on the server
      undefined,
      () => ({
        write: (spec, onProgress, signal) =>
          streamDocDraft(
            transportRef.current!,
            { ...spec, mindTurn: turnRef.current },
            aiLangDirective(live.current.lang),
            onProgress,
            signal,
            {
              onBlocks: setWriting,
              askKeep: (blocks) =>
                new Promise<boolean>((resolve) => {
                  partialRef.current = resolve
                  setPartial(blocks)
                }),
              isStale: () => goneRef.current,
            },
          ).finally(() => setWriting(null)),
      }),
      () => live.current.readOnly,
      () => askClarification,
      // pictures are the server's to guard here: no list of this chat's own addresses
      undefined,
      (rel, base64) => picturesRef.current?.remember(rel, base64),
    )
    portRef.current = createMarkdownMindPort(
      forMind(skill, () => live.current.deps.sourceText()),
      () => hostRef.current,
    )
  }
  const port = portRef.current

  useEffect(() => {
    rewritesRef.current = port.rewrote
    return () => {
      rewritesRef.current = null
    }
  }, [port, rewritesRef])

  const hold = (ranges: Array<{ from: number; to: number }>): HeldRanges => {
    const held = holdRanges(editor, ranges)
    holdsRef.current.add(held)
    return held
  }

  /** the words of the selection, as the chip and the bubble say it; none without one */
  const selectionLabel = (): string | undefined => {
    const { from, to, empty } = editor.state.selection
    if (empty) return undefined
    const text = redactDocRange(editor.state.doc, from, to).replace(/\s+/g, ' ').trim()
    return t('aiScopeSelection', { words: countWords(text) })
  }

  /**
   * the turn writes only where these are. The runner attaches a question's scope after the run has
   * started, so the fence goes up here; no ranges is a fence that allows nothing
   */
  const fenceTo = (held: HeldRanges) => {
    heldRef.current = held
    setEditFence(editor, held.ranges())
  }
  const unfence = () => {
    heldRef.current = null
    clearEditFence(editor)
  }

  /** the selection as a question takes it: its chip, and a fence that follows it */
  const takeSelection = () => {
    const ranges = selectionFence(editor)
    if (!ranges) return null
    const label = selectionLabel()
    const node = editor.state.selection instanceof NodeSelection
    const held = hold(ranges)
    return {
      ...(label ? { label } : {}),
      apply: () => {
        fenceTo(held)
        const [range] = held.ranges()
        const now = editor.state.selection
        // the model is told what "selection" is from the editor: it is the passage asked about
        if (range && (now.from !== range.from || now.to !== range.to)) {
          const { doc } = editor.state
          editor.view.dispatch(
            editor.state.tr.setSelection(
              node
                ? NodeSelection.create(doc, range.from)
                : TextSelection.between(doc.resolve(range.from), doc.resolve(range.to)),
            ),
          )
        }
      },
      restore: unfence,
    }
  }

  /** what a preset or a queue submission was handed with: it may wait before it is asked */
  const handedScopes = useRef(new WeakMap<object, ReturnType<typeof takeSelection>>())
  const presetScope = useRef<{ scope: ReturnType<typeof takeSelection> } | null>(null)

  const uniworkNotice = useUniworkNotice(window.markdownApi, filePath, open)
  const dropHanded = useRef<() => void>(() => {})
  const session = useMindSession({
    // installed skills are the desktop's; the web frame has none to offer
    skills: platform() === 'web' ? null : window.markdownApi,
    host,
    editor: port,
    lang,
    notice: uniworkNotice,
    onLeaveChat: () => dropHanded.current(),
    box: {
      empty: () => true,
      preset: () => (presetScope.current ? presetScope.current.scope : takeSelection()),
      take: takeSelection,
    },
  })
  const { request, compose } = session
  stopRef.current = session.stream.stop

  // a turn left running and followed again starts no run of the editor's, and is one all the same
  useEffect(() => {
    if (!session.joined) return
    reportMindRun(
      window.markdownApi,
      true,
      mindRunStop(
        () => stopRef.current(),
        () => decidePartial(false),
      ),
    )
    return () => reportMindRun(window.markdownApi, false)
  }, [session.joined])

  const askWith = (text: string, scope: ReturnType<typeof takeSelection>) => {
    presetScope.current = { scope }
    try {
      return request(text)
    } finally {
      presetScope.current = null
    }
  }

  const dropHandedQuestions = useHandedQuestion({
    question: preset,
    store: handed,
    notice: uniworkNotice,
    ready: true,
    arrived: () => {
      if (preset) handedScopes.current.set(preset, takeSelection())
    },
    take: (question, { mayRun }) => {
      const scope = handedScopes.current.get(question) ?? null
      if (question.autoRun === false || !mayRun) {
        compose(belowDraft(session.value, question.text))
        return
      }
      askWith(question.text, scope)
    },
  })
  dropHanded.current = () => dropHandedQuestions()

  // while nobody can say whom a question is for, or the chat is not here, the edits stay marked
  const holdsEdits = session.phase !== 'ready' || uniworkNotice.disclosure.waiting
  const sendEdits = () => {
    if (holdsEdits) return
    const entries = liveItems(resolveQueue(editor, editQueue))
    // nothing to run: nothing is posted, and the entries stay for the person to remove
    if (entries.length === 0) return
    const ranges = entries.flatMap((entry) => queueAnchorRange(editor.state, entry.item.qid) ?? [])
    const fence = hold(ranges)
    const how = askWith(buildQueueInstruction(entries), {
      apply: () => fenceTo(fence),
      restore: unfence,
    })
    // words left in the box are not asked yet: their passages stay marked
    if (how !== 'composer') onQueueConsume?.(editQueue.map((item) => item.qid))
  }

  const asideRef = useRef<HTMLElement>(null)
  const preferredWidthRef = useRef(loadAiPanelWidth(PANEL_WIDTH_KEY) ?? AI_PANEL_WIDTH_DEFAULT)
  const [panelWidth, setPanelWidth] = useState(() => clampAiPanelWidth(preferredWidthRef.current))
  const [resizing, setResizing] = useState(false)
  const resizeCleanupRef = useRef<(() => void) | null>(null)
  useEffect(() => () => resizeCleanupRef.current?.(), [])
  useEffect(() => {
    const onResize = (): void => setPanelWidth(clampAiPanelWidth(preferredWidthRef.current))
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  useEffect(() => {
    const dock = asideRef.current?.closest('.ai-dock') as HTMLElement | null
    dock?.style.setProperty('--ai-panel-width', `${panelWidth}px`)
  }, [panelWidth, open])
  useOverlayDock({ rootRef: asideRef, open, onClose: onCollapse, label: 'Mind' })

  /** drag the inner edge to resize from the selected window side */
  const startResize = (e: ReactPointerEvent<HTMLDivElement>): void => {
    e.preventDefault()
    const resizer = e.currentTarget
    setResizing(true)
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    const onMove = (ev: PointerEvent): void => {
      preferredWidthRef.current = clampAiPanelWidth(aiPanelWidthAtPointer(ev.clientX))
      setPanelWidth(preferredWidthRef.current)
    }
    const cleanup = (): void => {
      if (resizeCleanupRef.current !== cleanup) return
      resizeCleanupRef.current = null
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', cleanup)
      window.removeEventListener('pointercancel', cleanup)
      resizer.removeEventListener('lostpointercapture', cleanup)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      setResizing(false)
      saveAiPanelWidth(PANEL_WIDTH_KEY, preferredWidthRef.current)
    }
    resizeCleanupRef.current = cleanup
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', cleanup)
    window.addEventListener('pointercancel', cleanup)
    resizer.addEventListener('lostpointercapture', cleanup)
    resizer.setPointerCapture(e.pointerId)
  }

  if (!open) {
    // a collapsed panel has no box in the page: it says that it holds something unsent
    const held = session.value.trim() !== '' || session.queue.queued.length > 0
    return held ? <span data-ai-held="" hidden /> : null
  }

  const scope = selectionLabel()
  return (
    <aside
      ref={asideRef}
      className={`copilot${resizing ? ' ai-panel-resizing' : ''}`}
      style={{ width: '100%' }}
      dir={lang === 'ar' || lang === 'he' ? 'rtl' : undefined}
    >
      <div
        className="ai-panel-resizer"
        onPointerDown={startResize}
        role="separator"
        aria-orientation="vertical"
        aria-label="Mind"
      />
      <MindPanel
        // Markdown takes no files
        onAddFile={null}
        modelBridge={MODEL_BRIDGE}
        session={session}
        documentName={documentName}
        editsDirectly={!viewOnly && !sourceView}
        headerExtra={
          <>
            <AiPanelSideButton
              lang={lang}
              onMove={(side) => window.markdownApi.setAiPanelPrefs({ side })}
            />
            <button
              className="ai-header-btn ai-panel-collapse"
              onClick={onCollapse}
              data-tip={t('aiCollapsePanel')}
              aria-label={t('aiCollapsePanel')}
            >
              <IconCollapse />
            </button>
          </>
        }
        chips={
          scope ? (
            <div className="ai-scope-row">
              <span className="ai-scope-hint">
                {scope}
                <button
                  type="button"
                  className="ai-scope-clear"
                  onClick={() => editor.commands.setTextSelection(editor.state.selection.to)}
                  data-tip={t('aiScopeClearTitle')}
                  aria-label={t('aiScopeClearTitle')}
                >
                  ×
                </button>
              </span>
            </div>
          ) : undefined
        }
        below={
          <>
            {writing !== null && partial === null && (
              <p className="ai-result-meta" role="status">
                {t('aiWritingDocument', { blocks: writing })}
              </p>
            )}
            {partial !== null && (
              <div
                className="ai-queue ai-partial-card"
                role="group"
                aria-label={t('aiPartialTitle')}
              >
                <div className="ai-queue-head">
                  <span className="ai-queue-title">{t('aiPartialTitle')}</span>
                </div>
                <div className="ai-queue-hint">{t('aiPartialBody', { blocks: partial })}</div>
                <div className="ai-queue-foot">
                  <button
                    type="button"
                    className="ai-queue-discard"
                    onClick={() => decidePartial(false)}
                  >
                    {t('aiPartialDiscard')}
                  </button>
                  <button
                    type="button"
                    className="ai-queue-send"
                    onClick={() => decidePartial(true)}
                  >
                    {t('aiPartialAdopt')}
                  </button>
                </div>
              </div>
            )}
            {paused && (
              <div className="ai-edits-paused" role="status">
                {t('aiEditsPaused')}
              </div>
            )}
            {redoRefused && (
              <p className="ai-result-meta" role="status">
                {t('aiRedoPictureLost')}
              </p>
            )}
            {saveOffer !== null && (
              <AiSaveDraftCard
                lang={lang}
                name={saveOffer}
                onSave={() => {
                  setSaveOffer(null)
                  live.current.deps.onSaveOffer(saveOffer)
                }}
                onLater={() => setSaveOffer(null)}
              />
            )}
            <EditQueueCard
              items={editQueue}
              editor={editor}
              busy={session.queueing || holdsEdits}
              onEditInstruction={(qid, text) => onQueueEditInstruction?.(qid, text)}
              onRemove={(qid) => onQueueRemove?.(qid)}
              onDiscardAll={() => onQueueClear?.()}
              onSend={sendEdits}
              onFocus={(qid) => onQueueFocus?.(qid)}
            />
          </>
        }
        asking={
          clarify ? (
            <ClarifyCard
              t={t}
              questions={clarify}
              onSubmit={(answers) => settleClarify({ answers })}
              onSkip={() => settleClarify({ answers: '', cancelled: true })}
            />
          ) : undefined
        }
        starters={
          viewOnly ? undefined : (
            <div className="ai-starter-list">
              {(['aiQuickDraft', 'aiQuickPolish', 'aiQuickMindMap'] as const).map((key) => (
                <button key={key} className="ai-starter" onClick={() => compose(t(`${key}Prompt`))}>
                  {t(key)}
                </button>
              ))}
            </div>
          )
        }
        mindMapCard={(tree) => (
          <MindMapCard
            t={t}
            tree={tree}
            onAsk={(label) =>
              compose(belowDraft(session.value, t('aiMindMapAskPrompt', { label })))
            }
            onJumpBlock={(index) => navigateToBlock(editor, index)}
            // a turn holds the page: nothing is put in while one runs
            onInsert={
              viewOnly ||
              sourceView ||
              session.stream.state.status === 'streaming' ||
              session.joined
                ? undefined
                : () => insertMindMap(editor, tree)
            }
          />
        )}
      />
    </aside>
  )
}
