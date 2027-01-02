import {
  ElementClipboardItem,
  GroupElement,
  SlideElement,
  copyElementData,
  copyGroupMemberData,
  findGroupChild,
} from '@genoffice/pptx-engine'
import { Session, withTransformHistory } from './state'
import { EditPictureSrcRectsOp, PastedElements } from '../shared/ipc'
import { TxnRequest, TxnResult, runTxn } from '@genoffice/pptx-ops'
import { EMU_PER_PX_96 } from '@genoffice/pptx-render'
import { rebuildSlide } from './render'
import { journaledTxn } from './txn'
/** Group members, cropping and element copies, shared by several handler groups. */

/** Child indexes from a group down to the member with this id; null when it has none. */
export function memberPlace(group: SlideElement, memberId: string): number[] | null {
  const children = (group as { children?: SlideElement[] }).children ?? []
  for (let i = 0; i < children.length; i++) {
    if (children[i]!.id === memberId) return [i]
    const below = memberPlace(children[i]!, memberId)
    if (below) return [i, ...below]
  }
  return null
}

export const elementAtAnyDepth = (els: SlideElement[], id: string): SlideElement | undefined => {
  for (const el of els) {
    if (el.id === id) return el
    const below =
      el.type === 'group' ? elementAtAnyDepth((el as GroupElement).children, id) : undefined
    if (below) return below
  }
  return undefined
}

export const srcRectOps = (
  session: Session,
  slideIndex: number,
  fitWidthPx: number | undefined,
  items: EditPictureSrcRectsOp['items'],
): TxnRequest['ops'] => {
  const scale = fitWidthPx ? fitWidthPx / (session.opened.deck.size.cx / EMU_PER_PX_96) : 0
  const toEmu = (px: number) => Math.round((px / scale) * EMU_PER_PX_96)
  return items.flatMap((item): TxnRequest['ops'] => {
    const target = { slide: slideIndex, el: item.sourceId }
    const box =
      item.boxPx && scale
        ? {
            x: toEmu(item.boxPx.x),
            y: toEmu(item.boxPx.y),
            cx: toEmu(item.boxPx.w),
            cy: toEmu(item.boxPx.h),
          }
        : null
    if (!item.groupId) {
      return [{ op: 'setPictureSrcRect', target, srcRect: item.srcRect, ...(box ? { box } : {}) }]
    }
    // a member: crop and frame go into its own bytes inside the group, the frame in its own axes
    return [
      {
        op: 'setPictureSrcRect',
        target,
        group: item.groupId,
        srcRect: item.srcRect,
        ...(item.frame ? { frame: item.frame } : {}),
      },
    ]
  })
}

/** What a copy or duplicate takes: top-level elements, or members of the group being edited */
export const clipboardItems = (
  session: Session,
  op: { slideIndex: number; sourceIds: string[]; groupId?: string },
): ElementClipboardItem[] => {
  const slide = session.opened.deck.slides[op.slideIndex]
  if (!slide) return []
  if (op.groupId) {
    const { groupId } = op
    // a member copied with a group it sits in is already in that group's copy
    const picked = op.sourceIds.flatMap((id) => findGroupChild(slide, groupId, id) ?? [])
    return picked
      .filter((m) => !picked.some((o) => o !== m && m.chain.includes(o.child)))
      .flatMap((m) => copyGroupMemberData(session.opened, slide, groupId, m.child.id) ?? [])
  }
  return op.sourceIds
    .map((id) => slide.elements.find((el) => el.id === id))
    .filter((el): el is NonNullable<typeof el> => !!el)
    .map((el) => copyElementData(session.opened, slide, el))
}

export const pastedElements = (
  session: Session,
  slideIndex: number,
  r: TxnResult,
): PastedElements | null => {
  const rec = r.records?.[0]
  const slide = rebuildSlide(session, slideIndex)
  if (!slide || !rec?.created) return null
  const groupId = (rec.after as { group?: string } | undefined)?.group
  return { slide, sourceIds: rec.created, ...(groupId ? { groupId } : {}) }
}

/** One pointer gesture over several elements is one history step */
export function transformGesture(
  session: Session,
  clientId: number,
  scope: string,
  ops: TxnRequest['ops'],
  preview: boolean | undefined,
): boolean {
  // Validate before the preview bookkeeping: a refused first preview must not open a gesture
  if (runTxn(session.opened, { dryRun: true, ops }).failures?.length) return false
  return withTransformHistory(session, clientId, scope, preview, () =>
    preview && !session.readOnly
      ? runTxn(session.opened, { ops })
      : journaledTxn(session, 'edit', { ops }),
  ).applied
}
