/**
 * The Slides AI dock as the document's Mind (UNI-3062): the shared panel and its session, in the
 * place and with the width of the earlier panel, around the same tools. The component stays
 * mounted while the dock is collapsed, so a turn goes on and what was typed is kept.
 */
import { useEffect, useRef, useState } from 'react'
import '@genoffice/ui/ai-uniwork-composer.css'
import { composeSkills } from '@genoffice/agent-core'
import {
  AiPanelSideButton,
  AttachmentCardIcon,
  belowDraft,
  ClarifyCard,
  formatAttachmentSize,
  MindPanel,
  reportMindRun,
  truncateCardName,
  UniAiMark,
  useCloudSignedIn,
  useHandedQuestion,
  useMindSession,
  useOverlayDock,
  useTimedNotice,
  useUniworkNotice,
  type MindBoxContents,
  type MindDocumentHost,
} from '@genoffice/ui'

import type { AttachmentAddResult, AttachmentMeta } from '../../shared/ipc'
import { ATTACHMENT_IMAGE_EXTS } from '../../shared/ipc'
import { IconSidebarCollapseLeft } from '../components/icons'
import { showToast } from '../components/toast-bus'
import { useI18n } from '../i18n/locale'
import { holdDeckEdits } from './mind-lock'
import { platform } from '../capabilities'
import { MODEL_BRIDGE, type AiPanelProps } from './AiPanel'
import { createDeckAccess } from './deck-access'
import { applyDeckProgress, type DeckProgressSnapshot } from './deck-progress-view'
import { DECK_TEMPLATES, deckTemplateDesc, deckTemplateLabel } from './deck-templates'
import { DeckProgressCard } from './DeckProgressCard'
import { buildQueueInstruction, groupByPage, resolveQueue, SKIP_REASON_KEY } from './edit-queue'
import { EditQueueCard } from './EditQueueCard'
import { createFilesSkill } from './files-skill'
import { createSlidesMindPort, type SlidesMindHost, type SlidesMindPort } from './mind-port'
import {
  createSlidesSkill,
  newSkillState,
  type ClarifyQuestion,
  type SkillState,
} from './slides-skill'
import { usePanelResize } from './use-panel-resize'

export interface SlidesMindPanelProps extends AiPanelProps {
  host: MindDocumentHost
  documentName: string
  /** the × of the selection chip */
  onClearSelection?: () => void
}

/** what was selected when a question was asked, kept until its turn is over */
interface HeldSelection {
  current: number
  ids: readonly string[]
}

/** what one question takes along beside its words */
interface Asked {
  selection: HeldSelection
  /** a preset's longer instruction, where the chat shows the short words of it */
  detail?: string | undefined
  /** the gallery template picked for a new deck */
  template?: string | undefined
}

export function SlidesMindPanel(props: SlidesMindPanelProps): React.JSX.Element {
  const { t, lang } = useI18n()
  const { open = true, dockHidden = false, readOnly = false, editQueue = [] } = props
  // the port and its tools are made once and read the deck of now through this
  const live = useRef(props)
  live.current = props
  const signedIn = useCloudSignedIn(() => window.slidesApi?.aiGskStatus(), open)

  const [attachments, setAttachments] = useState<AttachmentMeta[]>([])
  const attachmentsRef = useRef(attachments)
  attachmentsRef.current = attachments
  const [template, setTemplate] = useState<string | null>(null)
  const templateRef = useRef(template)
  templateRef.current = template
  const [refused, say] = useTimedNotice()

  /** files of earlier questions: the files tool goes on reading them */
  const sentRef = useRef<AttachmentMeta[]>([])
  /** files of the question on its way: they join those once the server took it */
  const stagedRef = useRef<AttachmentMeta[]>([])
  const chatFiles = (): AttachmentMeta[] => {
    const seen = new Set(sentRef.current.map((a) => a.path))
    return [...sentRef.current, ...stagedRef.current.filter((a) => !seen.has(a.path))]
  }
  const readPathsRef = useRef(new Set<string>())
  /** what the tools remember of the chat on screen */
  const conversationRef = useRef<SkillState>(newSkillState())
  const askedRef = useRef<Asked | null>(null)
  /** set while the context is built: the selection is then the one the question was asked with */
  const readingRef = useRef(false)
  const turnRef = useRef<string | undefined>(undefined)
  const goneRef = useRef(false)
  useEffect(() => {
    goneRef.current = false
    return () => {
      goneRef.current = true
    }
  }, [])

  const [clarify, setClarify] = useState<ClarifyQuestion[] | null>(null)
  const clarifyRef = useRef<((r: { answers: string; cancelled?: boolean }) => void) | null>(null)
  const settleClarify = (result: { answers: string; cancelled?: boolean }) => {
    clarifyRef.current?.(result)
    clarifyRef.current = null
    setClarify(null)
  }
  const [progress, setProgress] = useState<DeckProgressSnapshot | null>(null)
  const stopRef = useRef<() => void>(() => {})
  const [running, setRunning] = useState(false)
  /** words typed since the last run: the box's own undo is then theirs, not the deck's */
  const typedRef = useRef(false)
  /** per turn's history step, the presses of Undo that take it back, as the history last said */
  const stepsRef = useRef(new Map<number, number>())
  const [, redraw] = useState(0)
  useEffect(
    () =>
      window.slidesApi.onHistoryChanged?.((state) => {
        stepsRef.current = new Map(state.steps)
        redraw((n) => n + 1)
      }),
    [],
  )

  /** how many turns have started: which one may give the deck back */
  const runsRef = useRef(0)
  /** the deck `revision` last saw, and how many others it has seen: every edit makes a new one */
  const seenRef = useRef({ slides: props.slides, version: 0 })
  const hostRef = useRef<SlidesMindHost>(null!)
  hostRef.current = {
    async ready() {
      await live.current.onBeforeRun?.()
    },
    beginStep: () => window.slidesApi.beginHistoryBatch(true),
    endStep: () => window.slidesApi.endHistoryBatch(),
    steps: () => stepsRef.current,
    context(build) {
      readingRef.current = true
      try {
        const deck = build()
        const asked = askedRef.current
        const picked =
          asked?.template &&
          `<template>The person picked the built-in gallery template "${asked.template}". If they ask for a new presentation, call generate_deck once with builtin_template "${asked.template}", their words as the topic, insert_mode "replace" and dataSource "sample", and do not call ask_clarification.</template>`
        const detail = asked?.detail && `<request-detail>\n${asked.detail}\n</request-detail>`
        return [deck, picked, detail].filter(Boolean).join('\n')
      } finally {
        readingRef.current = false
      }
    },
    runStarted() {
      runsRef.current++
      typedRef.current = false
      setRunning(true)
      setProgress(null)
      reportMindRun(window.slidesApi, true, () => stopRef.current())
    },
    slides: () => live.current.slides,
    revision() {
      const { slides } = live.current
      const seen = seenRef.current
      if (seen.slides !== slides) seenRef.current = { slides, version: seen.version + 1 }
      return String(seenRef.current.version)
    },
    turnNamed(turnId) {
      turnRef.current = turnId
      sentRef.current = chatFiles()
      stagedRef.current = []
    },
    runEnded(closed) {
      askedRef.current = null
      turnRef.current = undefined
      // a question the server never took leaves nothing of its files to be read
      stagedRef.current = []
      settleClarify({ answers: '', cancelled: true })
      const run = runsRef.current
      void closed.then(() => {
        // a turn asked since has the deck now: this one's late close releases nothing of it
        if (run !== runsRef.current) return
        reportMindRun(window.slidesApi, false)
        setRunning(false)
        live.current.onDeckProgress?.(null)
      })
    },
    changed: () => redraw((n) => n + 1),
  }

  const portRef = useRef<SlidesMindPort | null>(null)
  if (!portRef.current) {
    const held = () => (readingRef.current ? askedRef.current?.selection : undefined)
    const access = createDeckAccess({
      get fitWidthPx() {
        return live.current.fitWidthPx
      },
      mindTurn: () => turnRef.current,
      settings: () => live.current.settings,
      signedIn: () => signedIn.loggedInRef.current,
      // a panel that is gone writes nothing more: its deck may have made way for another
      readOnly: () => goneRef.current || (live.current.readOnly ?? false),
      slides: () => live.current.slides,
      current: () => held()?.current ?? live.current.current,
      selectedIds: () => [...(held()?.ids ?? live.current.selectedIds)],
      applySlide: (i, updated) => live.current.applySlide(i, updated),
      applyDeck: (all, goTo) => live.current.applyDeck(all, goTo),
      pathChanged: (path) => live.current.onPathChange?.(path),
      intoDeck: (write) => portRef.current!.writing(write),
      askClarification: (questions) =>
        new Promise((resolve) => {
          clarifyRef.current?.({ answers: '', cancelled: true })
          clarifyRef.current = resolve
          setClarify(questions)
        }),
      progress(event) {
        live.current.onDeckProgress?.(event)
        setProgress((prev) => applyDeckProgress(prev ?? {}, event))
      },
      // Mind's pictures reach the tools as bytes, and the server answers for the web addresses
      bytePictures: true,
      chatFiles,
      readPaths: () => readPathsRef.current,
    })
    portRef.current = createSlidesMindPort(
      composeSkills('slides+files', '', [
        createSlidesSkill(access, () => conversationRef.current),
        createFilesSkill(chatFiles, (path) => readPathsRef.current.add(path)),
      ]),
      () => hostRef.current,
    )
  }

  /** what the selection chip says, or nothing without selected elements */
  const selectionLabel = (current: number, count: number): string | undefined =>
    count > 0
      ? `${t('aiScopeSlide', { n: current + 1 })} · ${t('aiScopeSelection', { count })}`
      : undefined

  /** what a preset being asked now takes along */
  const presetRef = useRef<MindBoxContents | null>(null)
  const hold = (
    files: AttachmentMeta[],
    picked: string | null,
    detail?: string,
  ): MindBoxContents => {
    const asked: Asked = {
      selection: { current: live.current.current, ids: [...live.current.selectedIds] },
      detail,
      template: picked ?? undefined,
    }
    const found = picked ? DECK_TEMPLATES.find((tpl) => tpl.id === picked) : undefined
    const label = [
      selectionLabel(asked.selection.current, asked.selection.ids.length),
      found && deckTemplateLabel(found, lang),
    ]
      .filter(Boolean)
      .join(' · ')
    return {
      ...(label ? { label } : {}),
      ...(files.length > 0 ? { files: files.map((f) => f.name) } : {}),
      ...(detail ? { whole: true } : {}),
      apply: () => {
        askedRef.current = asked
        stagedRef.current = files
      },
      restore: () => {
        setAttachments((now) => [
          ...files,
          ...now.filter((a) => !files.some((f) => f.path === a.path)),
        ])
        if (picked) setTemplate((chosen) => chosen ?? picked)
      },
    }
  }

  const notice = useUniworkNotice(window.slidesApi, props.currentFilePath)
  /** drops what the window still holds for the chat being left */
  const dropHanded = useRef<() => void>(() => {})
  const session = useMindSession({
    // installed skills are the desktop's; the web frame has none to offer
    skills: platform() === 'web' ? null : window.slidesApi,
    host: props.host,
    editor: portRef.current,
    lang,
    notice,
    onLeaveChat: () => dropHanded.current(),
    box: {
      empty: () => attachmentsRef.current.length === 0 && !templateRef.current,
      // a preset's selection is that of the moment it is asked for, whenever it goes out
      preset: () => presetRef.current ?? hold([], null),
      take: () => {
        const files = attachmentsRef.current
        const picked = templateRef.current
        if (live.current.selectedIds.length === 0 && files.length === 0 && !picked) return null
        const contents = hold(files, picked)
        setAttachments([])
        attachmentsRef.current = []
        setTemplate(null)
        templateRef.current = null
        return contents
      },
    },
  })

  const { request, compose } = session
  stopRef.current = session.stream.stop
  // a turn left running and followed again starts no run of the editor's, and is one all the same
  useEffect(() => {
    if (!session.joined) return
    reportMindRun(window.slidesApi, true, () => stopRef.current())
    return () => reportMindRun(window.slidesApi, false)
  }, [session.joined])

  // what one chat read and made is not another's
  const chatRef = useRef({ id: session.conversationId, resets: session.stream.resets })
  useEffect(() => {
    const was = chatRef.current
    chatRef.current = { id: session.conversationId, resets: session.stream.resets }
    // the first question of a chat names it: the same chat
    if (was.resets === session.stream.resets && (was.id === null || was.id === chatRef.current.id))
      return
    sentRef.current = []
    stagedRef.current = []
    readPathsRef.current.clear()
    conversationRef.current = newSkillState()
    setProgress(null)
  }, [session.conversationId, session.stream.resets])

  const addFiles = (result: AttachmentAddResult | null) => {
    if (!result) return
    const text = result.accepted.filter((a) => !ATTACHMENT_IMAGE_EXTS.has(a.ext))
    if (text.length > 0) {
      setAttachments((now) => {
        const seen = new Set(now.map((a) => a.path))
        return [...now, ...text.filter((a) => !seen.has(a.path))]
      })
    }
    const why = [
      ...result.rejected,
      ...(text.length < result.accepted.length ? [t('aiMindNoPictures')] : []),
    ]
    if (why.length > 0) say(why.join('; '))
  }
  const pickFiles = async () => addFiles(await window.desktop.pickAttachments())
  const takeFiles = async (files: File[]) => {
    const paths = files.map((f) => window.desktop.getPathForFile(f)).filter(Boolean)
    if (paths.length > 0) addFiles(await window.desktop.addAttachmentPaths(paths))
    // a pasted bitmap has no path, and is a picture
    if (paths.length < files.length) say(t('aiMindNoPictures'))
  }

  // a preset of the ribbon, the start screen or the selection's own box: once each
  const dropHandedQuestions = useHandedQuestion({
    question: props.preset,
    store: props.handed,
    notice,
    ready: props.presetReady ?? true,
    delayMs: (first) => first.delayMs,
    take: (preset, { mayRun }) => {
      const files = preset.attachments ?? []
      // a host's job is known by its words, word for word; a preset of the ribbon's or of the
      // selection's box shows its short words and takes the rest along
      const shown = (!preset.uniworkOnly && preset.displayText) || preset.text
      // one handed over for another file or person, or with files, only goes into the box
      if (!preset.autoRun || !mayRun || files.length > 0) {
        if (files.length > 0) addFiles({ accepted: files, rejected: [] })
        compose(belowDraft(session.value, preset.text))
        return
      }
      presetRef.current = hold([], null, shown === preset.text ? undefined : preset.text)
      request(shown)
      presetRef.current = null
    },
  })
  dropHanded.current = () => dropHandedQuestions()

  // while nobody can say whom a question is for, or the chat is not here, the edits stay marked:
  // a question that waits could be asked in another chat than the one it was sent in
  const holdsEdits = session.phase !== 'ready' || notice.disclosure.waiting
  const sendEdits = () => {
    if (holdsEdits || editQueue.length === 0) return
    const resolved = resolveQueue(live.current.slides, editQueue)
    const groups = groupByPage(resolved)
    const skipped = resolved
      .filter((r) => !r.ok)
      .map(
        (r) =>
          `${t('aiScopeSlide', { n: r.item.slideIndex + 1 })} · ${r.item.instruction} — ${t(SKIP_REASON_KEY[r.reason])}`,
      )
    if (skipped.length > 0) say(skipped.join('; '))
    if (groups.length === 0) return
    // words left in the box are not asked yet: their elements stay marked
    if (request(buildQueueInstruction(groups)) !== 'composer')
      live.current.onQueueConsume?.(editQueue.map((item) => item.key))
  }

  // a view without the panel is shown: what waits in the queue does not start unseen
  const { hold: holdQueue, queued } = session.queue
  useEffect(() => {
    if (props.viewAway && queued.length > 0) holdQueue()
  }, [props.viewAway, queued.length, holdQueue])

  const asideRef = useRef<HTMLElement>(null)
  // under 900 px the dock overlays the document: modal dialog, composer focus, Esc, focus return
  useOverlayDock({
    rootRef: asideRef,
    open: open && !dockHidden,
    onClose: () => props.onCollapse?.(),
    label: t('aiPanelTitle'),
  })
  const { resizing, startResize } = usePanelResize(open, asideRef)

  // while a turn works the deck is Mind's: Stop gives it back
  const working = running || session.joined
  const pausedRef = useRef('')
  pausedRef.current = t('aiEditsPaused')
  useEffect(() => {
    if (!working || props.readOnly) return
    return holdDeckEdits(() => showToast(pausedRef.current, 'error'))
  }, [working, props.readOnly])

  // the empty box after a run hands its Undo to the deck (undo-routing.ts)
  const undoIsTheDecks = !running && !typedRef.current && session.value === ''
  useEffect(() => {
    asideRef.current
      ?.querySelector('textarea.mind-box-field')
      ?.setAttribute('data-deck-undo-ready', String(undoIsTheDecks))
  })

  if (!open) {
    // a collapsed panel has no box in the page: it says that it holds something unsent
    const held =
      session.value.trim() !== '' || session.queue.queued.length > 0 || attachments.length > 0
    return (
      <button
        className="ai-rail"
        data-ai-held={held ? '' : undefined}
        data-tip={t('appAiRailExpand')}
        aria-label={t('appAiRailExpand')}
        onClick={props.onExpand}
      >
        <UniAiMark size={22} />
      </button>
    )
  }

  const scope = selectionLabel(props.current, props.selectedIds.length)
  const chosen = template ? DECK_TEMPLATES.find((tpl) => tpl.id === template) : undefined
  const starters = props.deckEmpty
    ? (['aiStarterGenReport', 'aiStarterGenLaunch', 'aiStarterGenTraining'] as const)
    : (['aiStarterPolishTitle', 'aiStarterTighten', 'aiStarterProofread'] as const)

  return (
    <aside
      ref={asideRef}
      style={{ width: '100%' }}
      dir={lang === 'ar' || lang === 'he' ? 'rtl' : undefined}
      className={`ai-panel${resizing ? ' ai-panel-resizing' : ''}`}
      onInput={(e) => {
        if (e.target instanceof HTMLTextAreaElement) typedRef.current = true
      }}
    >
      <div
        className="ai-panel-resizer"
        onPointerDown={startResize}
        role="separator"
        aria-orientation="vertical"
        aria-label={t('aiPanelTitle')}
      />
      <MindPanel
        session={session}
        documentName={props.documentName}
        modelBridge={MODEL_BRIDGE}
        editsDirectly={!readOnly}
        headerExtra={
          <>
            <AiPanelSideButton
              lang={lang}
              onMove={(side) => window.slidesApi.setAiPanelPrefs({ side })}
            />
            {props.onCollapse && (
              <button
                className="ai-header-btn ai-panel-collapse"
                onClick={props.onCollapse}
                data-tip={t('aiCollapsePanel')}
                aria-label={t('aiCollapsePanel')}
              >
                <IconSidebarCollapseLeft size={15} />
              </button>
            )}
          </>
        }
        chips={
          scope || chosen || attachments.length > 0 ? (
            <>
              {(scope || chosen) && (
                <div className="ai-scope-row">
                  {scope && (
                    <span className="ai-scope-hint">
                      {scope}
                      {props.onClearSelection && (
                        <button
                          type="button"
                          className="ai-scope-clear"
                          onClick={props.onClearSelection}
                          data-tip={t('aiScopeClearTitle')}
                          aria-label={t('aiScopeClearTitle')}
                        >
                          ×
                        </button>
                      )}
                    </span>
                  )}
                  {chosen && (
                    <span className="ai-scope-hint">
                      {deckTemplateLabel(chosen, lang)}
                      <button
                        type="button"
                        className="ai-scope-clear"
                        onClick={() => setTemplate(null)}
                        data-tip={t('aiScopeClearTitle')}
                        aria-label={t('aiScopeClearTitle')}
                      >
                        ×
                      </button>
                    </span>
                  )}
                </div>
              )}
              {attachments.length > 0 && (
                <div className="ai-attachments">
                  {attachments.map((a) => (
                    <span key={a.path} className="ai-attachment-card" data-tip={a.path}>
                      <span className="ai-attachment-card-icon">
                        <AttachmentCardIcon ext={a.ext} />
                      </span>
                      <span className="ai-attachment-card-meta">
                        <span className="ai-attachment-card-name">{truncateCardName(a.name)}</span>
                        <span className="ai-attachment-card-size">
                          {formatAttachmentSize(a.sizeBytes)}
                        </span>
                      </span>
                      <button
                        className="ai-attachment-thumb-remove"
                        onClick={() =>
                          setAttachments((now) => now.filter((x) => x.path !== a.path))
                        }
                        data-tip={t('aiRemoveAttachment')}
                        aria-label={t('aiRemoveAttachment')}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </>
          ) : undefined
        }
        onAddFile={() => void pickFiles()}
        onPasteFiles={(files) => void takeFiles(files)}
        onDropFiles={(files) => void takeFiles(files)}
        below={
          refused || progress || (!readOnly && editQueue.length > 0) ? (
            <>
              {refused && <div className="ai-attach-notice">{refused}</div>}
              {progress && <DeckProgressCard progress={progress} />}
              {!readOnly && editQueue.length > 0 && (
                <EditQueueCard
                  items={editQueue}
                  slides={props.slides}
                  busy={session.queueing || holdsEdits}
                  onEditInstruction={(key, text) => props.onQueueEditInstruction?.(key, text)}
                  onRemove={(key) => props.onQueueRemove?.(key)}
                  onDiscardAll={() => props.onQueueClear?.()}
                  onFocus={(key) => props.onQueueFocus?.(key)}
                  onSend={sendEdits}
                />
              )}
            </>
          ) : undefined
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
          readOnly ? undefined : (
            <>
              {props.deckEmpty && (
                <div className="ai-tpl-gallery" role="list" aria-label={t('aiTplGalleryTitle')}>
                  <div className="ai-tpl-gallery-head">{t('aiTplGalleryTitle')}</div>
                  <div className="ai-tpl-gallery-hint">{t('aiTplGalleryHint')}</div>
                  <div className="ai-tpl-gallery-grid">
                    {DECK_TEMPLATES.map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        role="listitem"
                        className={`ai-tpl-card${template === tpl.id ? ' is-selected' : ''}`}
                        data-tpl={tpl.id}
                        aria-pressed={template === tpl.id}
                        onClick={() => {
                          setTemplate(template === tpl.id ? null : tpl.id)
                          compose()
                        }}
                      >
                        <span className="ai-tpl-card-accent" aria-hidden="true" />
                        <span className="ai-tpl-card-name">{deckTemplateLabel(tpl, lang)}</span>
                        <span className="ai-tpl-card-desc">{deckTemplateDesc(tpl, lang)}</span>
                        <span className="ai-tpl-card-meta">
                          {t('aiTplPages', { n: tpl.approxPages })}
                        </span>
                      </button>
                    ))}
                  </div>
                  {template && <div className="ai-tpl-gallery-cta">{t('aiTplTopicHint')}</div>}
                </div>
              )}
              <div className="ai-starter-list">
                {starters.map((key) => (
                  <button key={key} className="ai-starter" onClick={() => compose(t(key))}>
                    {t(key)}
                  </button>
                ))}
              </div>
            </>
          )
        }
      />
    </aside>
  )
}
