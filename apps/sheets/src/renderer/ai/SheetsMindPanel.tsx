/**
 * The sheet's AI dock as the document's Mind (UNI-3062): the shared panel and its session, in the
 * place and with the width of the earlier panel. The session lives as long as the dock does, so a
 * collapsed panel goes on with its turn and keeps what was typed.
 */
import { useEffect, useRef, type MutableRefObject } from 'react'
import type { MindEditorPort } from '@genoffice/agent-core'
import {
  AiPanelSideButton,
  belowDraft,
  MindPanel,
  UniAiMark,
  useMindSession,
  useOverlayDock,
  type MindBoxContents,
  type MindDocumentHost,
  type UniworkNotice,
} from '@genoffice/ui'

import { useI18n } from '../i18n/locale'
import { NARROW_VIEWPORT_MAX_PX } from '../narrow-layout'
import { platform } from '../capabilities'
import { IconCollapse, MODEL_BRIDGE, scopeLabel } from './AiChatPanel'
import { describeFootprint, type ApplyFootprint } from './apply-footprint'
import { ClarifyCard } from './ClarifyCard'
import type { ClarifyQa } from './clarify-receipts'
import type { SheetsPoint } from './mind-port'
import { holdFrameRun } from './use-sheets-mind'
import type { ClarifyQuestion } from './tools'
import { usePanelWidth } from './use-panel-width'

export interface SheetsMindPanelProps {
  readonly host: MindDocumentHost
  readonly port: MindEditorPort<SheetsPoint>
  /** the window's Mind notice: what its card says and whether Send is held */
  readonly notice: UniworkNotice
  /** another chat is started or picked: the shell drops what it still holds for this one */
  readonly onLeaveChat?: () => void
  /** the open workbook's name */
  readonly documentName: string
  readonly isOpen: boolean
  /** the "show the AI sidebar" setting is off: no collapsed rail */
  readonly hideRail: boolean
  readonly onExpand: () => void
  readonly onCollapse: () => void
  /** the range the next question is about, and the one a running turn froze */
  readonly scopeRange: string | null
  readonly scopeColumns: readonly string[] | null
  readonly scopeLocked: boolean
  readonly onScopeDismiss: () => void
  /** the selection of this moment, as a chip names it; `apply` makes it the turn's */
  readonly holdScope: () => {
    readonly range: string | null
    readonly columns: readonly string[] | null
    apply(): void
  }
  /** an `ask_clarification` card the running turn waits on */
  readonly clarify: {
    readonly questions: readonly ClarifyQuestion[]
    readonly onSubmit: (answers: string, qa: readonly ClarifyQa[]) => void
    readonly onSkip: () => void
  } | null
  /** where the last turn wrote, said before anything is saved */
  readonly footprint: ApplyFootprint | null
  /** words the shell has for the box, taken once */
  readonly draft: string
  readonly onDraftTaken: () => void
  /** set while the panel is mounted: the shell's presets and ribbon runs ask through it */
  readonly askRef: MutableRefObject<((text: string) => void) | null>
  /** set while the panel is mounted: stops the running turn, for the frame's host */
  readonly stopRef: MutableRefObject<(() => void) | null>
}

export function SheetsMindPanel(props: SheetsMindPanelProps): React.JSX.Element {
  const { t, lang } = useI18n()
  const asideRef = useRef<HTMLElement | null>(null)
  const { isOpen, scopeRange, scopeColumns, clarify, askRef, stopRef } = props

  /** one look at the selection gives both the words and the range */
  const heldSelection = (): MindBoxContents => {
    const { range, columns, apply } = props.holdScope()
    return {
      ...(range === null ? {} : { label: scopeLabel(range, columns, t) }),
      apply,
      restore: () => {},
    }
  }

  const session = useMindSession({
    // installed skills are the desktop's; the web frame has none to offer
    skills: platform() === 'web' ? null : window.desktopApi,
    host: props.host,
    editor: props.port,
    lang,
    notice: props.notice,
    onLeaveChat: props.onLeaveChat,
    box: {
      empty: () => true,
      // a question is about the selection it was typed with, however long it waits in the queue,
      // and so is a preset, about the selection it was asked for with
      take: heldSelection,
      preset: heldSelection,
    },
  })

  const { request, compose } = session
  stopRef.current = session.stream.stop
  // a turn left running and followed again starts no run of the editor's, and is one all the same
  useEffect(() => {
    if (!session.joined) return
    return holdFrameRun(() => stopRef.current?.())
  }, [session.joined, stopRef])
  useEffect(() => {
    askRef.current = (text) => void request(text)
    return () => {
      askRef.current = null
    }
  }, [askRef, request])

  const { draft, onDraftTaken } = props
  const typed = useRef(session.value)
  typed.current = session.value
  useEffect(() => {
    if (!draft) return
    // what stands in the box is the person's, or an earlier handoff's: the words go below it
    compose(belowDraft(typed.current, draft))
    onDraftTaken()
  }, [draft, compose, onDraftTaken])

  const { resizing, startResize } = usePanelWidth(isOpen, asideRef)
  // under 719 px the panel overlays the grid: modal dialog, composer focus, Esc, focus return
  useOverlayDock({
    rootRef: asideRef,
    open: isOpen,
    onClose: props.onCollapse,
    label: 'Mind',
    maxWidthPx: NARROW_VIEWPORT_MAX_PX,
  })

  if (!isOpen) {
    // a collapsed panel has no box in the page: it says that it holds something unsent
    const held = session.value.trim() !== '' || session.queue.queued.length > 0 ? '' : undefined
    if (props.hideRail) return held === '' ? <span data-ai-held="" hidden /> : <></>
    return (
      <aside className="copilot collapsed" data-ai-held={held}>
        <button
          className="expand-copilot"
          onClick={props.onExpand}
          data-tip={t('aiOpenAssistant')}
          aria-label={t('aiOpenAssistant')}
        >
          <UniAiMark size={22} />
        </button>
      </aside>
    )
  }

  const written = props.footprint && describeFootprint(props.footprint, t)
  return (
    <aside ref={asideRef} className={`copilot${resizing ? ' ai-panel-resizing' : ''}`}>
      <div className="ai-panel-resizer" onPointerDown={startResize} />
      <MindPanel
        // no files yet in the new box
        onAddFile={null}
        session={session}
        documentName={props.documentName}
        modelBridge={MODEL_BRIDGE}
        headerExtra={
          <>
            <AiPanelSideButton
              lang={lang}
              onMove={(side) => window.desktopApi.setAiPanelPrefs({ side })}
            />
            <button
              type="button"
              className="ai-header-btn ai-panel-collapse"
              onClick={props.onCollapse}
              data-tip={t('aiCollapsePanel')}
              aria-label={t('aiCollapsePanel')}
            >
              <IconCollapse size={15} />
            </button>
          </>
        }
        chips={
          scopeRange === null ? undefined : (
            <div className="ai-scope-row">
              <span
                className={`ai-scope-hint${props.scopeLocked ? ' is-locked' : ''}`}
                data-tip={t('aiScopeRangeTip')}
              >
                {scopeLabel(scopeRange, scopeColumns, t)}
                {!props.scopeLocked && (
                  <button
                    type="button"
                    className="ai-scope-clear"
                    onClick={props.onScopeDismiss}
                    data-tip={t('aiScopeClearTitle')}
                    aria-label={t('aiScopeClearTitle')}
                  >
                    ×
                  </button>
                )}
              </span>
            </div>
          )
        }
        below={written ? <p className="ai-result-meta ai-apply-footprint">{written}</p> : undefined}
        asking={
          clarify ? (
            <ClarifyCard
              questions={clarify.questions}
              onSubmit={clarify.onSubmit}
              onSkip={clarify.onSkip}
            />
          ) : undefined
        }
      />
    </aside>
  )
}
