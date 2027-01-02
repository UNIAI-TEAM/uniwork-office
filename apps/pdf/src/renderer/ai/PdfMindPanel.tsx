/**
 * The PDF editor's AI dock as the document's Mind (UNI-3062): the shared panel and its session, in
 * the place and with the width of the earlier panel, around the same tools. The component stays
 * mounted while the dock is collapsed, so a turn goes on and what was typed is kept.
 */
import { useEffect, useRef, useState } from 'react'
import {
  AiPanelSideButton,
  AiSaveDraftCard,
  aiUniworkText,
  belowDraft,
  ClarifyCard,
  MindPanel,
  useCloudSignedIn,
  useHandedQuestion,
  useMindSession,
  useOverlayDock,
  useUniworkNotice,
  type MindDocumentHost,
} from '@genoffice/ui'
import { MIND_NOT_PERMITTED, MindRouteError } from '@genoffice/agent-core'
import type { AiSettings } from '@genoffice/ai-provider/browser'
import { cap, platform } from '../capabilities'
import { useI18n } from '../i18n/locale'
import { createPdfAiDeps } from './ai-deps'
import { MODEL_BRIDGE, type AiPanelProps } from './AiPanel'
import { FileOpConfirmCard, useFileOpConfirm } from './file-op-confirm'
import { describeEdit, removesStamps } from './describe-edit'
import { createPdfMindPort, type PdfMindHost, type PdfMindPort } from './mind-port'
import { createPdfSkill } from './pdf-skill'
import { countWords, holdsScope, ScopeChips, scopeLabel, type PdfSelection } from './scope-chips'
import type { PdfAppDeps } from './tools'
import { useClarify } from './use-clarify'
import { usePanelWidth } from './use-panel-width'

export interface PdfMindPanelProps extends Pick<
  AiPanelProps,
  | 'api'
  | 'filePath'
  | 'preset'
  | 'handed'
  | 'open'
  | 'onExpand'
  | 'onCollapse'
  | 'onRunDone'
  | 'onSaveOffer'
  | 'onClearSelection'
  | 'readOnly'
> {
  host: MindDocumentHost
}

/** the selection a question was asked about, kept until its turn is over */
interface HeldSelection {
  selection: PdfSelection | null
  /** the turn may read and change nothing else */
  only: boolean
}

/** the same marked place, of the same read of the file */
const sameRegion = (a: PdfSelection | null, b: PdfSelection | null): boolean =>
  !!a?.region &&
  !!b?.region &&
  a.page === b.page &&
  (['x', 'y', 'width', 'height', 'load'] as const).every((k) => a.region![k] === b.region![k])

export function PdfMindPanel(props: PdfMindPanelProps): React.JSX.Element | null {
  const { t, lang } = useI18n()
  const { api, open = true, readOnly = false, onCollapse } = props
  // the port and its tools are made once and read the app of now through this
  const live = useRef(props)
  live.current = props
  const signedIn = useCloudSignedIn(() => window.pdfApi?.gskStatus(), open)
  const settingsRef = useRef<AiSettings | null>(null)
  const [selectionOnly, setSelectionOnly] = useState(false)
  const selectionOnlyRef = useRef(selectionOnly)
  selectionOnlyRef.current = selectionOnly
  const heldRef = useRef<HeldSelection | null>(null)
  /** a "Selection only" question was not asked: its region was gone by the time of its turn */
  const [scopeGone, setScopeGone] = useState(false)
  /** what each question of this panel was asked about: asked again, it takes no more than that */
  const scopesRef = useRef(new Map<string, HeldSelection>())
  const questionRef = useRef('')
  /** the panel is gone: a tool that resumes must not write into what stands there now */
  const goneRef = useRef(false)
  const clarify = useClarify()
  const confirm = useFileOpConfirm()
  const [saveOffer, setSaveOffer] = useState<{ name: string } | null>(null)
  /** bumped by every turn's start and end: a late answer for an older one is dropped */
  const offerEpochRef = useRef(0)
  const stopRef = useRef<() => void>(() => {})

  const appOfNow = (): PdfAppDeps => {
    if (goneRef.current) throw new Error('the document was replaced')
    return live.current.api
  }
  const hostRef = useRef<PdfMindHost>(null!)
  hostRef.current = {
    // the history is the App's and outlives the panel: a run left open must close after it is gone
    history: {
      begin: (runId) => live.current.api.runHistory?.begin(runId),
      end: (runId, mutated) => live.current.api.runHistory?.end(runId, mutated),
      state: (runId) => live.current.api.runUndoState?.(runId) ?? 'none',
      steps: () => live.current.api.undoSteps?.() ?? [],
      reloads: () => live.current.api.historyReloads?.() ?? 0,
    },
    describe: (call) => {
      const app = live.current.api
      if (removesStamps(call)) app.watchStamps?.(true)
      return describeEdit(call, {
        lang,
        t,
        pageCount: app.pageCount,
        pageOrder: app.pageOrder,
        pendingItems: () => app.pendingItems?.() ?? [],
        formFieldKind: (name) => app.formFieldKind?.(name),
      })
    },
    revision: () => live.current.api.contentRevision?.() ?? '',
    async ready() {
      // a region still being read: its words must be there before the context is built
      await live.current.api.selectionReady?.()
      const settings = await window.pdfApi?.getAiSettings?.()
      if (settings) settingsRef.current = settings
    },
    runStarted(question) {
      questionRef.current = question
      heldRef.current = scopesRef.current.get(question) ?? null
      setScopeGone(false)
      offerEpochRef.current++
      setSaveOffer(null)
      live.current.api.watchStamps?.(false)
      window.pdfApi?.mindRun?.(true, () => stopRef.current())
    },
    runEnded(mutated) {
      heldRef.current = null
      clarify.dismiss()
      confirm.settle(false)
      window.pdfApi?.mindRun?.(false)
      if (!mutated || goneRef.current) return
      const epoch = ++offerEpochRef.current
      void Promise.resolve(live.current.onRunDone?.())
        .then((offer) => {
          if (epoch === offerEpochRef.current) {
            setSaveOffer(typeof offer === 'string' ? { name: offer } : null)
          }
        })
        .catch(() => {})
    },
  }

  const portRef = useRef<PdfMindPort | null>(null)
  portRef.current ??= createPdfMindPort(
    createPdfSkill({
      ...createPdfAiDeps({
        api: appOfNow,
        settings: () => settingsRef.current,
        signedIn: () => signedIn.loggedInRef.current,
        selection: () => {
          const held = heldRef.current
          return held ? held.selection : appOfNow().selection()
        },
        selectionOnly: () => heldRef.current?.only ?? selectionOnlyRef.current,
        // Mind takes no picture with a question
        regionPictureSent: () => false,
        confirmFileOp: (req, signal) => confirm.request(req, signal),
        askClarification: (questions, signal) => clarify.ask(questions, signal),
      }),
      marksRedactions: () => cap('redaction'),
      serverPageRef: (load) => appOfNow().serverPageRef?.(load) ?? null,
    }),
    () => hostRef.current,
  )

  useEffect(() => {
    goneRef.current = false
    return () => {
      goneRef.current = true
      portRef.current?.dispose()
      clarify.dismiss()
      confirm.settle(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount and unmount only
  }, [])

  const selectionText = (sel: PdfSelection, only: boolean): string =>
    only && !sel.region
      ? t('aiScopeOnlyQuote', { words: countWords(sel.text) })
      : scopeLabel(t, sel, false)

  /**
   * The selection as a question takes it, "nothing selected" included: what is selected later is
   * not what it was about. A region still being read is taken by its place under "Selection
   * only", and its words as the turn starts; a turn that finds that place gone is not asked, as
   * it would read the whole document. Without "Selection only" it is null: the turn reads what
   * stands there as it runs
   */
  const holdSelection = () => {
    const app = live.current.api
    const only = selectionOnlyRef.current
    let unread = !!app.regionReading?.()
    if (unread && !only) return null
    const sel = app.selection()
    const held = { selection: sel && holdsScope(sel) ? sel : null, only }
    return {
      ...(held.selection ? { label: selectionText(held.selection, held.only) } : {}),
      apply: () => {
        if (unread) {
          const now = live.current.api.selection()
          if (!sameRegion(now, held.selection)) {
            setScopeGone(true)
            // the session gives a question that may not leave back to the person
            throw new MindRouteError(MIND_NOT_PERMITTED)
          }
          held.selection = now
          unread = false
        }
        heldRef.current = held
        scopesRef.current.set(questionRef.current, held)
      },
      restore: () => {},
    }
  }

  const notice = useUniworkNotice(window.pdfApi, props.filePath, open)
  /** drops what the window still holds for the chat being left */
  const dropHanded = useRef<() => void>(() => {})
  const session = useMindSession({
    host: props.host,
    editor: portRef.current,
    lang,
    notice,
    onLeaveChat: () => dropHanded.current(),
    box: { empty: () => true, take: holdSelection, preset: holdSelection },
    // installed skills are the desktop's; the web frame has none to offer
    skills: platform() === 'web' ? undefined : window.pdfApi,
  })
  const { request, compose } = session
  stopRef.current = session.stream.stop
  // a turn left running and followed again starts no run of the editor's, and is one all the same
  useEffect(() => {
    if (!session.joined) return
    window.pdfApi?.mindRun?.(true, () => stopRef.current(), true)
    return () => window.pdfApi?.mindRun?.(false)
  }, [session.joined])

  // a preset of the ribbon, the ask popover or the web host's job: once each
  const dropHandedQuestions = useHandedQuestion({
    question: props.preset,
    store: props.handed,
    notice,
    take: (preset, { mayRun }) => {
      // one not to run, or handed over for another file or person, only goes into the box
      if (preset.autoRun === false || !mayRun) {
        compose(belowDraft(session.value, preset.text))
        return
      }
      request(preset.text)
    },
  })
  dropHanded.current = () => dropHandedQuestions()

  const asideRef = useRef<HTMLElement>(null)
  const { resizing, startResize } = usePanelWidth(open, asideRef)
  // under 900 px the dock overlays the document: modal dialog, composer focus, Esc, focus return
  useOverlayDock({ rootRef: asideRef, open, onClose: onCollapse, label: 'Mind' })

  if (!open) {
    // a collapsed panel has no box in the page: it says that it holds something unsent (never
    // what), so the shell does not put the tab to sleep over it
    const held =
      session.value.trim() !== '' ||
      session.queue.queued.length > 0 ||
      session.skills.selected.length > 0
    return held ? <span data-ai-held="" hidden /> : null
  }

  const selection = api.selection()
  const scoped = selection && holdsScope(selection) ? selection : null
  const starters = scoped
    ? (['aiQuickSummarySelPrompt', 'aiQuickKeyPointsSelPrompt'] as const)
    : (['aiQuickSummaryPrompt', 'aiQuickKeyPointsPrompt'] as const)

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
        session={session}
        documentName={api.fileName()}
        editsDirectly={!readOnly}
        modelBridge={MODEL_BRIDGE}
        headerExtra={
          <>
            <AiPanelSideButton
              lang={lang}
              onMove={(side) => window.pdfApi?.setAiPanelPrefs?.({ side })}
            />
            <button
              className="ai-header-btn ai-panel-collapse"
              onClick={onCollapse}
              data-tip={t('aiCollapsePanel')}
              aria-label={t('aiCollapsePanel')}
            >
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden>
                <rect x="1.5" y="2.5" width="13" height="11" rx="1" stroke="currentColor" />
                <path
                  d="M5.5 2.5v11M12.5 8H8.1M9.8 5.9 7.7 8l2.1 2.1"
                  stroke="currentColor"
                  strokeWidth="1.3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          </>
        }
        chips={
          scoped ? (
            <>
              <ScopeChips
                selection={scoped}
                label={scopeLabel(t, scoped, false)}
                only={selectionOnly}
                onToggleOnly={() => setSelectionOnly((v) => !v)}
                onClear={() => props.onClearSelection?.()}
              />
              {/* said before the question goes out: Mind is sent no picture of the place, and
                  has no read of UniWork's own text of it either */}
              {scoped.region &&
                !scoped.text.trim() &&
                (selectionOnly || !props.api.serverPageRef?.(scoped.region.load)) && (
                  <p className="mind-doc-note" role="status">
                    {t('aiRegionNoText')}
                  </p>
                )}
            </>
          ) : undefined
        }
        below={
          <>
            {readOnly && (
              <p className="mind-doc-note">{aiUniworkText(lang, 'aiUniworkViewOnly')}</p>
            )}
            {scopeGone && (
              <p className="mind-doc-note" role="alert">
                {t('aiScopeOnlyGone')}
              </p>
            )}
            {saveOffer && !session.stream.settling && (
              <AiSaveDraftCard
                lang={lang}
                name={saveOffer.name}
                onSave={() => {
                  const { name } = saveOffer
                  setSaveOffer(null)
                  live.current.onSaveOffer?.(name)
                }}
                onLater={() => setSaveOffer(null)}
              />
            )}
          </>
        }
        asking={
          clarify.active ? (
            <ClarifyCard
              t={t}
              questions={clarify.active}
              onSubmit={(answers, qa) => clarify.submit(answers, qa, 0)}
              onSkip={clarify.skip}
            />
          ) : confirm.active ? (
            <FileOpConfirmCard req={confirm.active} onSettle={confirm.settle} />
          ) : undefined
        }
        starters={
          <div className="ai-quick-actions">
            {starters.map((key, i) => (
              <button
                key={key}
                type="button"
                className="ai-quick-btn"
                onClick={() => request(t(key))}
              >
                {t(i === 0 ? 'aiQuickSummary' : 'aiQuickKeyPoints')}
              </button>
            ))}
          </div>
        }
      />
    </aside>
  )
}
