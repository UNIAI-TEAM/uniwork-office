import React, { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { Lang } from '@genoffice/i18n'
import { MindBox, MindSend } from './mind-box/MindBox'
import { useAiPanelPrefs } from './ai-panel-prefs-store'
import { ReplyStylePicker } from './reply-style'
import { useImeEnterGuard } from './ime-enter'
import { useAiModelNeedAction, useAiModelNeedHint } from './ai-model-need'
import {
  UniworkComposerNote,
  UniworkDisclosure,
  UniworkDisclosureShort,
  isComposerPopupOpen,
  useUniworkDisclosureAck,
  type AiComposerUniworkProps,
} from './ai-uniwork-composer'
import { aiUniworkText } from './strings-ai-uniwork'

// Keep in sync with the CSS `max-height` on `.mind-box .mind-box-field`
const MAX_TEXTAREA_HEIGHT = 168

export interface AiComposerProps {
  readonly value: string
  readonly busy: boolean
  readonly placeholder: string
  readonly hintIdle?: string | undefined
  readonly hintBusy?: string | undefined
  readonly hintIdleTitle?: string | undefined
  readonly sendLabel: string
  readonly stopLabel: string
  readonly ariaLabel?: string | undefined
  /** content inside the box above the textarea (attachment chips, …) — Genspark composer style */
  readonly header?: React.ReactNode
  /** queued-messages strip, rendered above the header while replies run */
  readonly queueStrip?: React.ReactNode
  /** the "+" at the left of the row: attach files, skills */
  readonly plus?: React.ReactNode
  /** beside "+": what only this editor has (Track changes, the session's usage) */
  readonly tools?: React.ReactNode
  /** right of the row, before Send: the model picker */
  readonly picker?: React.ReactNode
  /** given: the reply-style picker stands beside the model picker, in this language */
  readonly replyStyleLang?: Lang | undefined
  /** compact variant: no hint text, and Send and Stop are their glyph alone */
  readonly iconOnly?: boolean | undefined
  /** the Send and Stop buttons' own screen tips; one replaces the button's title */
  readonly screenTip?: string | undefined
  readonly stopTip?: string | undefined
  /** further attributes of the field */
  readonly inputProps?: React.TextareaHTMLAttributes<HTMLTextAreaElement> & {
    readonly [data: `data-${string}`]: string | undefined
  }
  /** pass a ref to focus the textarea from outside */
  readonly textareaRef?: React.RefObject<HTMLTextAreaElement | null> | undefined
  readonly onChange: (next: string) => void
  readonly onSend: () => void
  /** while busy, Enter queues the draft instead of sending (MiniMax-style queue) */
  readonly onQueue?: (() => void) | undefined
  /** placeholder shown while busy and queueing is available, naming the Enter/Esc swap */
  readonly queuePlaceholder?: string | undefined
  readonly onStop: () => void
  /** clipboard files pasted into the textarea (screenshots, copied files); text paste stays native */
  readonly onPasteFiles?: ((files: File[]) => void) | undefined
  /** first look at pasted text; return true to consume it (e.g. a base64 image turned into an attachment) */
  readonly onPasteText?: ((text: string) => boolean) | undefined
  /** S7–S10 UniWork AI composer configuration (note, disclosure, view-only, Send/Stop labels) */
  readonly uniwork?: AiComposerUniworkProps | undefined
  /** Top-level shorthand for `uniwork.viewOnly`: renders `aiUniworkViewOnly` sub-line under the composer */
  readonly viewOnly?: boolean | undefined
  /** Top-level shorthand for `uniwork.popupOpen`: guards `Escape` from stopping while a popup is open */
  readonly popupOpen?: boolean | undefined
  /** UI language for `ai-uniwork` copy (default `'vi'`) */
  readonly lang?: Lang | undefined
}

/**
 * The composer of an editor's AI panel: auto-growing textarea (Enter sends,
 * Shift+Enter newline, Esc stops) in the shared Mind box, whose row holds "+",
 * the editor's own tools, the model picker and Send or Stop.
 * While busy, Enter queues the draft instead (see useChatRunQueue).
 */
export function AiComposer({
  value,
  busy,
  placeholder,
  hintIdle = '',
  hintBusy = '',
  hintIdleTitle,
  sendLabel,
  stopLabel,
  ariaLabel,
  header,
  queueStrip,
  plus,
  tools,
  picker,
  replyStyleLang,
  iconOnly = false,
  screenTip,
  stopTip,
  inputProps,
  textareaRef,
  onChange,
  onSend,
  onQueue,
  queuePlaceholder,
  onStop,
  onPasteFiles,
  onPasteText,
  uniwork,
  viewOnly,
  popupOpen,
  lang,
}: AiComposerProps): React.JSX.Element {
  const innerRef = useRef<HTMLTextAreaElement | null>(null)
  const boxRef = useRef<HTMLDivElement | null>(null)
  const internalDisclosureRegionRef = useRef<HTMLElement | null>(null)
  const ref = textareaRef ?? innerRef
  const autoId = useId()
  const autoSentenceId = `ai-uniwork-disclosure-sentence-${autoId}`
  const autoNeedsAckId = `ai-uniwork-send-needs-ack-${autoId}`

  const ime = useImeEnterGuard()
  // UniWork AI is not on here: send stays off and the hint says why
  const needModelHint = useAiModelNeedHint()
  const needModelAction = useAiModelNeedAction()
  const { spellcheck } = useAiPanelPrefs()

  const hasUniworkFeatures = uniwork !== undefined || viewOnly !== undefined
  const uniworkActive = uniwork !== undefined
  const resolvedLang: Lang = uniwork?.lang ?? lang ?? 'vi'
  const resolvedViewOnly = Boolean(viewOnly ?? uniwork?.viewOnly)
  const resolvedPopupOpen = Boolean(popupOpen ?? uniwork?.popupOpen)

  const disclosureCfg = uniworkActive ? uniwork?.disclosure : undefined
  const { acked, acknowledge: acknowledgeDisclosure } = useUniworkDisclosureAck(
    disclosureCfg?.ackKey,
  )
  const unacked = Boolean(
    disclosureCfg && (disclosureCfg.needsAck ?? (disclosureCfg.ackKey ? !acked : false)),
  )
  const renderInlineDisclosure = Boolean(disclosureCfg && (disclosureCfg.renderInline ?? true))
  const sentenceId = disclosureCfg?.sentenceId ?? autoSentenceId

  // a composer note means UniWork AI cannot answer (signed out, no credits, …): Send waits for it,
  // as in Slides, unless the panel answers without UniWork AI then (Sheets' fixed planner)
  const noteBlocksSend = Boolean(uniwork?.note) && uniwork?.noteGatesSend !== false
  const canSend =
    value.trim().length > 0 && !busy && needModelHint === null && !unacked && !noteBlocksSend
  const heldInTabOrder = noteBlocksSend && Boolean(uniwork?.noteKeepsSendFocusable)

  // the panel's queue honours the same disclosure gate as Send: a held message must not reach
  // UniWork AI before the user has acknowledged the disclosure
  const onSendBlockedChange = uniwork?.onSendBlockedChange
  useEffect(() => {
    if (!onSendBlockedChange) return undefined
    onSendBlockedChange(unacked)
    return () => onSendBlockedChange(false)
  }, [onSendBlockedChange, unacked])

  const [liveText, setLiveText] = useState('')
  const onAnnounceProp = uniwork?.onAnnounce
  const announce = useCallback(
    (text: string) => {
      setLiveText(text)
      onAnnounceProp?.(text)
    },
    [onAnnounceProp],
  )

  const prevBusyRef = useRef(busy)
  useEffect(() => {
    if (prevBusyRef.current !== busy) {
      prevBusyRef.current = busy
      if (uniworkActive && busy) {
        announce(aiUniworkText(resolvedLang, 'aiRunRunning'))
      }
    }
  }, [busy, uniworkActive, resolvedLang, announce])

  const handleStop = useCallback(() => {
    if (uniworkActive) {
      announce(aiUniworkText(resolvedLang, 'aiRunStopped'))
    }
    onStop()
  }, [uniworkActive, announce, resolvedLang, onStop])

  // auto-grow up to ~6 lines; empty clears the inline height outright so the
  // CSS min-height governs (a hidden-at-measure pass can leave a stale value).
  useEffect(() => {
    const ta = ref.current
    if (!ta) return
    if (value === '') {
      ta.style.height = ''
      return
    }
    ta.style.height = 'auto'
    ta.style.height = `${Math.min(ta.scrollHeight, MAX_TEXTAREA_HEIGHT)}px`
  }, [value, ref])

  // the disclosure region owns its own ack hook; an ack that cannot be stored (empty account)
  // lives in this composer's hook, so it has to be recorded here too
  const disclosureOnAck = disclosureCfg?.onAck
  const handleDisclosureAck = useCallback(() => {
    acknowledgeDisclosure()
    disclosureOnAck?.()
  }, [acknowledgeDisclosure, disclosureOnAck])

  const handleBlockedByAck = useCallback(() => {
    announce(aiUniworkText(resolvedLang, 'aiUniworkSendNeedsAck'))
    const regionNode = disclosureCfg?.regionRef?.current ?? internalDisclosureRegionRef.current
    regionNode?.focus()
    disclosureCfg?.onRequestFocus?.()
  }, [announce, resolvedLang, disclosureCfg])

  // a panel's presets, retry and continue refuse through this same handler; it is registered once
  // and reads the latest closure, so a re-render never re-registers it
  const blockedByAckRef = useRef(handleBlockedByAck)
  blockedByAckRef.current = handleBlockedByAck
  const registerBlockedHandler = uniwork?.registerBlockedHandler
  useEffect(() => {
    if (!registerBlockedHandler) return undefined
    registerBlockedHandler(() => blockedByAckRef.current())
    return () => registerBlockedHandler(null)
  }, [registerBlockedHandler])

  const effectiveSendLabel = uniworkActive
    ? aiUniworkText(resolvedLang, uniwork?.sendLabelKey ?? 'aiRunSend')
    : sendLabel
  const effectiveStopLabel = uniworkActive
    ? aiUniworkText(resolvedLang, uniwork?.stopLabelKey ?? 'aiRunStop')
    : stopLabel

  // the icon-only row has no room for the hint line: it is a strip on top of the box, as the
  // web draws its notes, and opens the account settings
  const needStrip = iconOnly && needModelHint !== null && !busy && (
    <div className="mind-note ai-input-need" role="status">
      {needModelAction ? (
        <button type="button" className="ai-input-need-link" onClick={needModelAction}>
          {needModelHint}
        </button>
      ) : (
        needModelHint
      )}
    </div>
  )

  const send = busy ? (
    <MindSend
      stop
      className={iconOnly ? 'ai-send-btn ai-stop-btn' : 'ai-send-btn ai-stop-btn has-label'}
      onClick={handleStop}
      title={stopTip ? undefined : effectiveStopLabel}
      aria-label={effectiveStopLabel}
      data-tip={stopTip}
    >
      {!iconOnly && effectiveStopLabel}
    </MindSend>
  ) : (
    <MindSend
      className={iconOnly ? 'ai-send-btn' : 'ai-send-btn has-label'}
      onClick={unacked ? handleBlockedByAck : heldInTabOrder ? undefined : onSend}
      disabled={!unacked && !heldInTabOrder && !canSend}
      aria-disabled={unacked || heldInTabOrder ? 'true' : undefined}
      aria-describedby={unacked ? `${autoNeedsAckId} ${sentenceId}` : undefined}
      title={screenTip ? undefined : (needModelHint ?? effectiveSendLabel)}
      aria-label={effectiveSendLabel}
      data-tip={screenTip}
    >
      {!iconOnly && effectiveSendLabel}
    </MindSend>
  )

  const inputBox = (
    <MindBox
      ref={boxRef}
      className="ai-input-box"
      data-esc-local={busy ? '' : undefined}
      above={
        <>
          {queueStrip}
          {header}
        </>
      }
      rowClassName="ai-input-footer"
      plus={plus}
      tools={
        <>
          {tools}
          {!iconOnly && (
            <span className="ai-input-hint" title={busy ? undefined : hintIdleTitle}>
              {busy ? hintBusy : (needModelHint ?? hintIdle)}
            </span>
          )}
        </>
      }
      end={
        <>
          {replyStyleLang && <ReplyStylePicker lang={replyStyleLang} />}
          {picker}
        </>
      }
      send={send}
    >
      <textarea
        {...inputProps}
        ref={ref}
        className="ai-input mind-box-field"
        value={value}
        placeholder={busy && onQueue && queuePlaceholder ? queuePlaceholder : placeholder}
        aria-label={ariaLabel}
        rows={1}
        dir="auto"
        spellCheck={spellcheck}
        onChange={(e) => onChange(e.target.value)}
        onCompositionStart={ime.handleCompositionStart}
        onCompositionEnd={ime.handleCompositionEnd}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            if (ime.isImeConfirm(e.nativeEvent)) return
            if (unacked) {
              handleBlockedByAck()
              return
            }
            if (canSend) onSend()
            else if (busy && onQueue) onQueue()
          } else if (e.key === 'Escape' && busy) {
            if (resolvedPopupOpen || isComposerPopupOpen(boxRef.current)) return
            e.preventDefault()
            handleStop()
          }
        }}
        onPaste={(e) => {
          const files = Array.from(e.clipboardData.files)
          if (files.length > 0) {
            if (!onPasteFiles) return
            e.preventDefault()
            onPasteFiles(files)
            return
          }
          const text = e.clipboardData.getData('text/plain')
          if (text && onPasteText?.(text)) e.preventDefault()
        }}
      />
    </MindBox>
  )

  if (!hasUniworkFeatures) {
    return (
      <>
        {needStrip}
        {inputBox}
      </>
    )
  }

  return (
    <>
      {!onAnnounceProp && (
        <div className="ai-uniwork-sr-only" role="status" aria-live="polite" aria-atomic="true">
          {liveText}
        </div>
      )}
      {unacked && (
        <span id={autoNeedsAckId} className="ai-uniwork-sr-only">
          {aiUniworkText(resolvedLang, 'aiUniworkSendNeedsAck')}
        </span>
      )}
      {renderInlineDisclosure && unacked && disclosureCfg && (
        <UniworkDisclosure
          ackKey={disclosureCfg.ackKey}
          needsAck={disclosureCfg.needsAck}
          orgName={disclosureCfg.orgName}
          variant={disclosureCfg.variant}
          lang={resolvedLang}
          sentenceId={sentenceId}
          regionRef={disclosureCfg.regionRef ?? internalDisclosureRegionRef}
          onAck={handleDisclosureAck}
          onLearnMore={disclosureCfg.onLearnMore}
          onAnnounce={announce}
        />
      )}
      {uniwork && (
        <UniworkComposerNote
          note={uniwork.note}
          lang={resolvedLang}
          onAction={uniwork.onNoteAction}
          onSignIn={uniwork.onSignIn}
          onAnnounce={announce}
        />
      )}
      {needStrip}
      {inputBox}
      {renderInlineDisclosure && !unacked && disclosureCfg && (
        <UniworkDisclosureShort
          orgName={disclosureCfg.orgName}
          variant={disclosureCfg.variant}
          lang={resolvedLang}
        />
      )}
      {resolvedViewOnly && (
        <div className="ai-uniwork-view-only">
          {aiUniworkText(resolvedLang, 'aiUniworkViewOnly')}
        </div>
      )}
    </>
  )
}
