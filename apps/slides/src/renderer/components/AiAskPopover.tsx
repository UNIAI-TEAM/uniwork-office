/**
 * Anchored input for annotating the selected element(s) with one AI edit.
 *
 * Mounted at the app root, never inside `.stage-scale`: that subtree carries
 * `transform: scale(zoom)`, which would scale the popover with the canvas
 * (illegible at 50%, oversized at 200%). Position is measured in viewport
 * coordinates and refreshed while the canvas scrolls or zooms.
 */
import React, { useLayoutEffect, useRef, useState } from 'react'
import {
  AiAskBox,
  aiAskStartsRtl,
  UniAiMark,
  useAiPanelPrefs,
  type AiAskIconName,
} from '@genoffice/ui'
import { useI18n, type StringKey } from '../i18n/locale'
import {
  EDIT_INSTRUCTION_MAX,
  EDIT_QUEUE_MAX,
  NODE_NOUN_KEY,
  type NodeDescriptor,
} from '../ai/edit-queue'

/** Viewport rect of the anchor (the selection bounding box) */
export interface AnchorRect {
  left: number
  top: number
  right: number
  bottom: number
  /** Band the popover must stay inside — the canvas viewport, so it never covers the ribbon */
  viewTop: number
  viewBottom: number
  /** Horizontal band of the canvas viewport: the chip must not cover a pane beside it (comments) */
  viewLeft?: number
  viewRight?: number
}

export interface AskTarget {
  /** Anchor id handed to the model (durable when the element has one) */
  id: string
  sourceId: string
  desc: NodeDescriptor
}

interface Props {
  targets: AskTarget[]
  /** a request left unsent earlier */
  draft: string
  onDraft: (text: string) => void
  /** Re-measured on scroll/zoom; null hides the popover (element scrolled out of the deck) */
  getAnchorRect: () => AnchorRect | null
  onQueueAdd: (text: string) => void
  onClose: () => void
  /** Run the instruction right away as a normal selection-scoped request */
  onSendNow: (text: string) => void
  /** Disables "Add to queue" only; sending now never touches the queue */
  queueFull: boolean
  /** image generation is offered: without it the remove-background action (a generate_image run) is not shown */
  imageGenerationOffered?: boolean
}

/** Keep-away margin from the viewport edges */
const EDGE = 8

interface TriggerProps {
  /** Re-measured on scroll/zoom/selection change; null hides the chip */
  getAnchorRect: () => AnchorRect | null
  onOpen: () => void
}

/** Floating Ask AI chip that follows the selected element(s), matching Docs. */
export function AiAskTrigger({ getAnchorRect, onOpen }: TriggerProps): React.JSX.Element | null {
  const { t } = useI18n()
  const showAskTrigger = useAiPanelPrefs().showAiAskTrigger
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const pointerDownRef = useRef(false)

  useLayoutEffect(() => {
    if (!showAskTrigger) {
      pointerDownRef.current = false
      return
    }
    const update = () => {
      const rect = pointerDownRef.current ? null : getAnchorRect()
      if (!rect) {
        setPos(null)
        return
      }
      const w = btnRef.current?.offsetWidth ?? 96
      const h = btnRef.current?.offsetHeight ?? 32
      const bottom = Math.min(rect.viewBottom, window.innerHeight)
      const right = Math.min(rect.viewRight ?? Infinity, window.innerWidth)
      const leftMin = rect.viewLeft ?? 0
      setPos({
        left: Math.max(leftMin, Math.min(rect.right + 6, right - w - EDGE)),
        top: Math.min(rect.bottom + 4, bottom - h - EDGE),
      })
    }
    update()
    const onPointerDown = (event: PointerEvent) => {
      if (btnRef.current?.contains(event.target as Node)) return
      pointerDownRef.current = true
      setPos(null)
    }
    const onPointerUp = () => {
      pointerDownRef.current = false
      update()
    }
    const scroller = document.querySelector('.stage-wrap')
    scroller?.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    // the stage resizes without a window resize (the comments pane opens on a reveal, the AI dock
    // collapses): the chip must follow the new stage edge instead of keeping its old position
    const resizeObserver =
      scroller && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null
    if (scroller) resizeObserver?.observe(scroller)
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('pointerup', onPointerUp, true)
    document.addEventListener('pointercancel', onPointerUp, true)
    return () => {
      scroller?.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
      resizeObserver?.disconnect()
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('pointerup', onPointerUp, true)
      document.removeEventListener('pointercancel', onPointerUp, true)
    }
  }, [getAnchorRect, showAskTrigger])

  if (!pos || !showAskTrigger) return null
  return (
    <button
      ref={btnRef}
      className="ai-ask-trigger"
      style={{ left: pos.left, top: pos.top }}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onOpen}
    >
      <UniAiMark size={15} />
      {t('aiAskBtn')}
    </button>
  )
}

interface QuickAction {
  icon: AiAskIconName
  /** the instruction the AI gets */
  prompt: StringKey
  /** what the menu says, where it differs */
  label?: StringKey
}

const POLISH: QuickAction = { icon: 'polish', prompt: 'aiChipPolish', label: 'aiAskPolish' }
const RECOLOR: QuickAction = { icon: 'recolor', prompt: 'aiChipRecolor' }
const UNIFY: QuickAction = { icon: 'unify', prompt: 'aiChipUnify' }
const TEXT_ACTIONS: QuickAction[] = [
  POLISH,
  { icon: 'shorten', prompt: 'aiChipShorten', label: 'aiAskShorten' },
  { icon: 'expand', prompt: 'aiChipExpand', label: 'aiAskExpand' },
  { icon: 'verify', prompt: 'aiChipVerify' },
]

/** At most four suggestions, keyed by what is selected; each fills the field rather than sending */
function quickActions(targets: AskTarget[], imageGenerationOffered: boolean): QuickAction[] {
  if (targets.length !== 1) return [UNIFY, RECOLOR]
  const only = targets[0]!.desc
  switch (only.type) {
    case 'picture':
      return [
        { icon: 'image', prompt: 'aiChipReplaceImage' },
        ...(imageGenerationOffered
          ? [{ icon: 'cutout', prompt: 'aiChipRemoveBg' } as QuickAction]
          : []),
        RECOLOR,
      ]
    case 'table':
      return [{ icon: 'table', prompt: 'aiChipTableEdit' }, RECOLOR, POLISH]
    case 'chart':
      return [{ icon: 'chart', prompt: 'aiChipChartType' }, RECOLOR]
    case 'group':
      return [UNIFY, RECOLOR]
    default:
      return only.text ? TEXT_ACTIONS : [RECOLOR]
  }
}

export function AiAskPopover({
  targets,
  draft,
  onDraft,
  getAnchorRect,
  onQueueAdd,
  onClose,
  onSendNow,
  queueFull,
  imageGenerationOffered = true,
}: Props): React.JSX.Element {
  const { t } = useI18n()
  const [rect, setRect] = useState<AnchorRect | null>(() => getAnchorRect())

  useLayoutEffect(() => {
    const update = () => setRect(getAnchorRect())
    update()
    const scroller = document.querySelector('.stage-wrap')
    scroller?.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    return () => {
      scroller?.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [getAnchorRect])

  const only = targets.length === 1 ? targets[0]!.desc : undefined
  return (
    <AiAskBox
      anchor={rect}
      rtl={aiAskStartsRtl(only?.text)}
      band={rect ? { top: rect.viewTop, bottom: rect.viewBottom } : undefined}
      label={
        only
          ? t('aiAskTitle', { label: t(NODE_NOUN_KEY[only.type]) })
          : t('aiAskTitleMulti', { count: targets.length })
      }
      excerpt={only?.text}
      closeLabel={t('paneCancel')}
      placeholder={t('aiAskPlaceholder')}
      sendLabel={t('aiAskSendNow')}
      maxLength={EDIT_INSTRUCTION_MAX}
      initialText={draft}
      actions={quickActions(targets, imageGenerationOffered).map(({ icon, prompt, label }) => ({
        icon,
        prompt: t(prompt),
        label: t(label ?? prompt),
      }))}
      onDraft={onDraft}
      onSend={onSendNow}
      queue={{
        label: t('aiAskQueue'),
        enterSendsWhenFull: true,
        fullTip: queueFull ? t('aiAskQueueFull', { max: EDIT_QUEUE_MAX }) : undefined,
        onAdd: onQueueAdd,
      }}
      onClose={onClose}
    />
  )
}
