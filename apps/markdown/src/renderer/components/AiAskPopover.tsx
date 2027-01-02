/**
 * The button at a text selection that asks Mind about it, and the shared box it
 * opens (AiAskBox): send at once, queue as an anchored edit, or, on a click on a
 * queued anchor, edit that request. The box sends nothing itself; every choice
 * is one of the host's calls.
 *
 * Mounted at the app root with fixed positioning; ProseMirror's coordsAtPos
 * already speaks viewport coordinates. Positions refresh while the document
 * scrolls.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import {
  AiAskBox,
  UniAiMark,
  useAiPanelPrefs,
  type AiAskAnchor,
  type AiAskIconName,
} from '@genoffice/ui'
import type { Editor } from '@tiptap/core'
import { NodeSelection } from '@tiptap/pm/state'
import { CellSelection } from '@tiptap/pm/tables'
import { useI18n, type StringKey } from '../i18n/locale'
import { AI_QUEUE_ANCHOR_CLICK, queueAnchorRange } from '../editor/aiQueueAnchors'
import { setInactiveSelectionShown } from '../editor/inactiveSelection'
import { EDIT_INSTRUCTION_MAX, EDIT_QUEUE_MAX, type EditQueueItem } from '../ai/edit-queue'

interface Props {
  editor: Editor
  queueFull: boolean
  getItem: (qid: string) => EditQueueItem | undefined
  /** run the instruction right away as a normal selection-scoped request */
  onSendNow: (text: string) => void
  /** anchor the current selection and append to the queue */
  onQueueAdd: (text: string) => void
  onQueueUpdate: (qid: string, text: string) => void
  onQueueRemove: (qid: string) => void
  imageGenerationOffered?: boolean
}

type SelectionKind = 'image' | 'table' | 'code' | 'task' | 'text'

/** Suggestions match what the AI can actually do to the selected element */
const CHIP_KEYS: Record<SelectionKind, StringKey[]> = {
  image: ['aiChipReplaceImage', 'aiChipRegenImage', 'aiChipImageCaption'],
  table: ['aiChipTableEdit', 'aiChipPolish', 'aiChipFixGrammar'],
  code: ['aiChipExplainCode', 'aiChipFixCode', 'aiChipCommentCode'],
  task: ['aiChipSplitTasks', 'aiChipPrioritizeTasks', 'aiChipPolish'],
  text: ['aiChipPolish', 'aiChipShorten', 'aiChipExpand', 'aiChipFixGrammar'],
}

/** the chips for a selection; without image generation the "Regenerate with AI" chip is left out */
export function chipKeysFor(kind: SelectionKind, imageGenerationOffered: boolean): StringKey[] {
  return CHIP_KEYS[kind].filter((key) => key !== 'aiChipRegenImage' || imageGenerationOffered)
}

function selectionKind(editor: Editor): SelectionKind {
  const sel = editor.state.selection
  if (sel instanceof CellSelection) return 'table'
  if (sel instanceof NodeSelection) {
    if (sel.node.type.name === 'image') return 'image'
    if (sel.node.type.name === 'table') return 'table'
  }
  const { $from } = sel
  for (let depth = $from.depth; depth > 0; depth--) {
    const name = $from.node(depth).type.name
    if (name === 'codeBlock') return 'code'
    if (name === 'taskItem') return 'task'
    if (name === 'table') return 'table'
  }
  return 'text'
}

/** the menu's icon for each chip, and its short name where the instruction is too long for one */
const MENU: Partial<Record<StringKey, { icon: AiAskIconName; label?: StringKey }>> = {
  aiChipPolish: { icon: 'polish', label: 'aiAskPolish' },
  aiChipShorten: { icon: 'shorten', label: 'aiAskShorten' },
  aiChipExpand: { icon: 'expand', label: 'aiAskExpand' },
  aiChipFixGrammar: { icon: 'grammar' },
  aiChipTableEdit: { icon: 'table' },
  aiChipReplaceImage: { icon: 'image' },
  aiChipRegenImage: { icon: 'regenerate' },
  aiChipImageCaption: { icon: 'caption' },
  aiChipExplainCode: { icon: 'explain', label: 'aiAskExplainCode' },
  aiChipFixCode: { icon: 'fixCode', label: 'aiAskFixCode' },
  aiChipCommentCode: { icon: 'comment', label: 'aiAskCommentCode' },
  aiChipSplitTasks: { icon: 'split', label: 'aiAskSplitTasks' },
  aiChipPrioritizeTasks: { icon: 'prioritize', label: 'aiAskPrioritizeTasks' },
}

type OpenState = { mode: 'new'; kind: SelectionKind } | { mode: 'edit'; qid: string }

/** viewport rect of a PM position range */
function rangeRect(editor: Editor, from: number, to: number): AiAskAnchor | null {
  try {
    const a = editor.view.coordsAtPos(from)
    const b = editor.view.coordsAtPos(to)
    return {
      left: Math.min(a.left, b.left),
      top: Math.min(a.top, b.top),
      right: Math.max(a.right, b.right),
      bottom: Math.max(a.bottom, b.bottom),
    }
  } catch {
    return null // positions can be transiently unmappable mid-transaction
  }
}

/** the selected paragraph runs from right to left */
function isRtlAt(editor: Editor): boolean {
  try {
    const { node } = editor.view.domAtPos(editor.state.selection.from)
    const el = node instanceof Element ? node : node.parentElement
    return !!el && getComputedStyle(el).direction === 'rtl'
  } catch {
    return false
  }
}

export function AiAskPopover({
  editor,
  queueFull,
  getItem,
  onSendNow,
  onQueueAdd,
  onQueueUpdate,
  onQueueRemove,
  imageGenerationOffered = true,
}: Props): ReactElement {
  const { t } = useI18n()
  const showAskTrigger = useAiPanelPrefs().showAiAskTrigger
  const [trigger, setTrigger] = useState<{ left: number; top: number } | null>(null)
  const [open, setOpen] = useState<OpenState | null>(null)
  const [rect, setRect] = useState<AiAskAnchor | null>(null)

  const openRef = useRef(open)
  openRef.current = open
  const queueFullRef = useRef(queueFull)
  queueFullRef.current = queueFull
  /** a new request typed and not used, back in the field the next time */
  const draftRef = useRef('')

  // Closing the host while its input owns focus must also release the editor's highlight.
  useEffect(
    () => () => {
      if (openRef.current?.mode === 'new') setInactiveSelectionShown(editor, false)
    },
    [editor],
  )

  const anchorRect = useCallback((): AiAskAnchor | null => {
    const state = openRef.current
    if (!state) return null
    if (state.mode === 'edit') {
      const range = queueAnchorRange(editor.state, state.qid)
      return range ? rangeRect(editor, range.from, range.to) : null
    }
    const { from, to, empty } = editor.state.selection
    return empty ? null : rangeRect(editor, from, to)
  }, [editor])

  // floating trigger follows the live selection while the editor is focused
  useEffect(() => {
    if (!showAskTrigger) {
      setTrigger(null)
      return
    }
    const update = () => {
      if (openRef.current) {
        setTrigger(null)
        return
      }
      const { empty, to } = editor.state.selection
      if (empty || !editor.isFocused) {
        setTrigger(null)
        return
      }
      const c = rangeRect(editor, to, to)
      if (!c) {
        setTrigger(null)
        return
      }
      setTrigger({ left: c.right + 6, top: c.bottom + 4 })
    }
    const hide = () => setTrigger(null)
    editor.on('selectionUpdate', update)
    editor.on('focus', update)
    editor.on('blur', hide)
    const scroller = document.querySelector('.editor-scroll')
    scroller?.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    update()
    return () => {
      editor.off('selectionUpdate', update)
      editor.off('focus', update)
      editor.off('blur', hide)
      scroller?.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [editor, showAskTrigger])

  // clicking a queued anchor in the document re-opens the box on that item
  useEffect(() => {
    const onAnchorClick = (e: Event) => {
      const qid = (e as CustomEvent<{ qid: string }>).detail?.qid
      const item = qid ? getItem(qid) : undefined
      if (!item) return
      setOpen({ mode: 'edit', qid: item.qid })
      setTrigger(null)
    }
    window.addEventListener(AI_QUEUE_ANCHOR_CLICK, onAnchorClick)
    return () => window.removeEventListener(AI_QUEUE_ANCHOR_CLICK, onAnchorClick)
  }, [getItem])

  // Hide the box while its range is unmappable; it can return on resize/scroll.
  useLayoutEffect(() => {
    if (!open) return
    const update = () => setRect(anchorRect())
    update()
    const scroller = document.querySelector('.editor-scroll')
    scroller?.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    return () => {
      scroller?.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [open, anchorRect])

  const close = useCallback(() => {
    setOpen(null)
    setInactiveSelectionShown(editor, false)
  }, [editor])

  // switching the chip off dismisses a box it opened, queueing what was typed;
  // an edit of a queued anchor stays
  useEffect(() => {
    if (showAskTrigger || openRef.current?.mode !== 'new') return
    if (draftRef.current && !queueFullRef.current) {
      onQueueAdd(draftRef.current)
      draftRef.current = ''
    }
    close()
  }, [showAskTrigger, onQueueAdd, close])

  // the input takes the DOM selection with it: keep the targeted range visible while the box is open
  const openFromSelection = () => {
    setOpen({ mode: 'new', kind: selectionKind(editor) })
    setTrigger(null)
    setInactiveSelectionShown(editor, true)
  }

  const editItem = open?.mode === 'edit' ? getItem(open.qid) : undefined

  const excerpt = (): string => {
    if (!open) return ''
    const range =
      open.mode === 'edit' ? queueAnchorRange(editor.state, open.qid) : editor.state.selection
    return range
      ? editor.state.doc.textBetween(range.from, range.to, ' ', ' ')
      : (editItem?.capturedText ?? '')
  }

  return (
    <>
      {trigger && !open && showAskTrigger && (
        <button
          className="ai-ask-trigger"
          style={{ left: trigger.left, top: trigger.top }}
          // keep the editor focused and the selection alive
          onMouseDown={(e) => e.preventDefault()}
          onClick={openFromSelection}
        >
          <UniAiMark size={15} />
          {t('aiAskBtn')}
        </button>
      )}
      {open && (
        <AiAskBox
          key={open.mode === 'edit' ? open.qid : 'new'}
          anchor={rect}
          rtl={isRtlAt(editor)}
          label={t(open.mode === 'edit' ? 'aiAskEditTitle' : 'aiAskTitle')}
          excerpt={excerpt()}
          closeLabel={t('aiCancel')}
          placeholder={t('aiAskPlaceholder')}
          sendLabel={t('aiAskSendNow')}
          maxLength={EDIT_INSTRUCTION_MAX}
          initialText={open.mode === 'edit' ? editItem?.instruction : draftRef.current}
          actions={
            open.mode === 'edit'
              ? []
              : chipKeysFor(open.kind, imageGenerationOffered).map((key) => ({
                  icon: MENU[key]?.icon ?? 'polish',
                  prompt: t(key),
                  label: t(MENU[key]?.label ?? key),
                }))
          }
          onDraft={(text) => {
            draftRef.current = text
          }}
          onSend={(text) => {
            onSendNow(text)
            close()
          }}
          queue={{
            label: t('aiAskQueue'),
            fullTip: queueFull ? t('aiQueueFullNotice', { max: EDIT_QUEUE_MAX }) : undefined,
            onAdd: (text) => {
              onQueueAdd(text)
              close()
            },
          }}
          edit={
            open.mode === 'edit'
              ? {
                  deleteLabel: t('blockDelete'),
                  updateLabel: t('aiAskUpdate'),
                  onDelete: () => {
                    onQueueRemove(open.qid)
                    close()
                  },
                  onUpdate: (text) => {
                    onQueueUpdate(open.qid, text)
                    close()
                  },
                }
              : undefined
          }
          onClose={close}
        />
      )}
    </>
  )
}
