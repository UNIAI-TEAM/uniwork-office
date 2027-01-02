/** Session handlers: Objects: arrange, lock, groups, ink, links, SmartArt and pictures. */
import { sessionPlatform } from '../platform'
import { Session, pushHistory, sessions, showDeck } from '../state'
import { journaledTxn, sessionTxn } from '../txn'
import { rebuildSlide } from '../render'
import { TxnRequest } from '@genoffice/pptx-ops'
import {
  AddInkOp,
  AddInkToSlidesOp,
  AddSmartArtOp,
  EditGroupMemberOp,
  EditPictureSrcRectsOp,
  ElementTarget,
  FormatPictureOp,
  InkPartOp,
  InkStrokeOp,
  MoveObjectOp,
  PictureTargetRef,
  RenameObjectOp,
  ReplaceInkOp,
  SetActionsOp,
  SetAltTextOp,
  SetObjectOrderOp,
  SetObjectsHiddenOp,
  SetObjectsLockedOp,
  SetTextEffectsOp,
  SlideObjectChildRow,
  SlideObjectRow,
  SmartArtEditOp,
} from '../../shared/ipc'
import { EMU_PER_PX_96 } from '@genoffice/pptx-render'
import {
  GroupElement,
  GroupMemberRow,
  SlideElement,
  elementAltText,
  elementNvProps,
  findGroupMember,
  getElementActions,
  getSlideActions,
  groupMemberRows,
  isAspectLockedXml,
  imageExtensionSupported,
  pictureEffectBase,
  realDiagramLayout,
} from '@genoffice/pptx-engine'
import { elementDurableId, matchesElementRef } from '@genoffice/pptx-engine/identity'
import { safeExternalUrl } from '@genoffice/electron-utils/safe-external-url'
import { DECK_LINK_PROTOCOLS } from '../../shared/run-link'
import { base64ToBytes, bytesToBase64 } from '../bytes'
import { memberPlace, srcRectOps } from '../groups'
import { pictureNaturalSize } from '../../main/picture-frame'
import type { HandlerContext } from '../host-io'

const reorderTo = (ctx: HandlerContext, slideIndex: number, to: string[]) => {
  const session = sessions.get(ctx.clientId)
  const elements = session?.opened.deck.slides[slideIndex]?.elements
  if (!session || !elements) return null
  const from = elements.map((el) => el.id)
  if (to.length !== from.length || !from.every((id) => to.includes(id))) return null
  const ops = orderOps(slideIndex, from, to)
  if (ops.length === 0) return null
  return sessionTxn(session, { ops }) ? rebuildSlide(session, slideIndex) : null
}

// one step back or forward at a time, all in one transaction: one undo step
const orderOps = (slideIndex: number, from: readonly string[], to: readonly string[]) => {
  const order = [...from]
  const ops: TxnRequest['ops'] = []
  to.forEach((id, want) => {
    const at = order.indexOf(id)
    for (let i = at; i > want; i--) {
      ops.push({ op: 'reorderElement', target: { slide: slideIndex, el: id }, dir: 'backward' })
    }
    order.splice(at, 1)
    order.splice(want, 0, id)
  })
  return ops
}

// Both reparse the slide, so the answer names the object's new id
const reparsedEdit = (ctx: HandlerContext, slideIndex: number, op: TxnRequest['ops'][number]) => {
  const session = sessions.get(ctx.clientId)
  if (!session) return null
  const r = sessionTxn(session, { ops: [op] })
  const rebuilt = r && rebuildSlide(session, slideIndex)
  return rebuilt
    ? { slide: rebuilt, sourceId: (r.records![0]!.after as { elementId: string }).elementId }
    : null
}

const inkPictureOp = (
  session: Session,
  slideIndex: number,
  fitWidthPx: number,
  ink: Omit<AddInkOp, 'slideIndex' | 'fitWidthPx'>,
  seq: number,
) => {
  const scale = fitWidthPx / (session.opened.deck.size.cx / EMU_PER_PX_96)
  const toEmu = (px: number) => Math.round((px / scale) * EMU_PER_PX_96)
  return {
    op: 'addPicture' as const,
    target: { slide: slideIndex },
    bytes: base64ToBytes(ink.base64),
    ext: 'png',
    offset: {
      x: toEmu(ink.xPx),
      y: toEmu(ink.yPx),
      cx: Math.max(1, toEmu(ink.wPx)),
      cy: Math.max(1, toEmu(ink.hPx)),
    },
    name: `aislides-ink ${Date.now().toString(36)}${seq.toString(36)}`,
    descr: ink.payload,
  }
}

const inkStrokeOp = (
  session: Session,
  slideIndex: number,
  fitWidthPx: number,
  ink: InkStrokeOp,
) => {
  const scale = fitWidthPx / (session.opened.deck.size.cx / EMU_PER_PX_96)
  return {
    op: 'addInk' as const,
    target: { slide: slideIndex },
    points: ink.points.map((px) => Math.round((px / scale) * EMU_PER_PX_96)),
    color: ink.color,
    tool: ink.tool,
    ...(ink.brush ? { brush: ink.brush } : {}),
    picture: base64ToBytes(ink.base64),
  }
}

export const inkPartOp = (
  session: Pick<Session, 'opened'>,
  slideIndex: number,
  fitWidthPx: number,
  ink: InkPartOp,
) => {
  const scale = fitWidthPx / (session.opened.deck.size.cx / EMU_PER_PX_96)
  return {
    op: 'addInk' as const,
    target: { slide: slideIndex },
    strokes: ink.strokes.map((s) => ({
      ...s,
      points: s.points.map((px) => Math.round((px / scale) * EMU_PER_PX_96)),
    })),
    picture: base64ToBytes(ink.base64),
  }
}

export const objectHandlers = {
  'slides:list-objects': (ctx: HandlerContext, slideIndex: number): SlideObjectRow[] => {
    const slide = sessions.get(ctx.clientId)?.opened.deck.slides[slideIndex]
    if (!slide) return []
    // read from the group's bytes: the model leaves a hidden member out
    const rowsOf = (list: GroupMemberRow[], models: SlideElement[]): SlideObjectChildRow[] =>
      [...list].reverse().map((m) => {
        const model = models.find((c) => String(c.nvId ?? '') === m.nvId)
        return {
          sourceId: model?.id ?? `nv:${m.nvId}`,
          nvId: m.nvId,
          kind: model?.type ?? m.kind,
          name: m.name,
          hidden: m.hidden,
          locked: m.locked,
          ...(m.children
            ? {
                children: rowsOf(
                  m.children,
                  model?.type === 'group' ? (model as GroupElement).children : [],
                ),
              }
            : {}),
        }
      })
    const members = (el: SlideElement): SlideObjectChildRow[] | undefined =>
      el.type === 'group'
        ? rowsOf(groupMemberRows(el.anchor.originalXml), (el as GroupElement).children)
        : undefined
    return [...slide.elements].reverse().map((el) => {
      const children = members(el)
      const key = elementDurableId(el)
      return {
        sourceId: el.id,
        kind: el.type,
        ...elementNvProps(el),
        ...(key ? { key } : {}),
        ...(children ? { children } : {}),
      }
    })
  },

  // Like hiding: every lock reparses the slide, so the objects are followed by position
  'slides:set-objects-locked': (ctx: HandlerContext, op: SetObjectsLockedOp) => {
    const session = sessions.get(ctx.clientId)
    const elements = session?.opened.deck.slides[op.slideIndex]?.elements
    if (!session || !elements) return null
    const positions = op.sourceIds
      .map((id) => elements.findIndex((el) => el.id === id))
      .filter(
        (at) =>
          at >= 0 &&
          (op.aspect
            ? isAspectLockedXml(elements[at]!.anchor.originalXml)
            : elementNvProps(elements[at]!).locked) !== op.locked,
      )
    if (positions.length === 0) return null
    pushHistory(session)
    let applied = 0
    for (const at of positions) {
      const el = session.opened.deck.slides[op.slideIndex]?.elements[at]
      if (!el) continue
      const r = journaledTxn(session, 'edit', {
        ops: [
          {
            op: op.aspect ? 'setElementAspectLock' : 'setElementLocked',
            target: { slide: op.slideIndex, el: el.id },
            locked: op.locked,
          },
        ],
      })
      if (r.applied) applied += 1
    }
    if (applied === 0) {
      session.undoStack.pop()
      return null
    }
    return rebuildSlide(session, op.slideIndex)
  },

  'slides:set-object-order': (ctx: HandlerContext, op: SetObjectOrderOp) =>
    reorderTo(ctx, op.slideIndex, op.sourceIds),

  'slides:move-object': (ctx: HandlerContext, op: MoveObjectOp) => {
    const elements = sessions.get(ctx.clientId)?.opened.deck.slides[op.slideIndex]?.elements
    if (!elements) return null
    const to = elements.map((el) => el.id).filter((id) => id !== op.sourceId)
    if (to.length === elements.length) return null
    to.splice(Math.max(0, Math.min(to.length, op.toIndex)), 0, op.sourceId)
    return reorderTo(ctx, op.slideIndex, to)
  },

  'slides:edit-group-member': (ctx: HandlerContext, op: EditGroupMemberOp) => {
    const session = sessions.get(ctx.clientId)
    const edit = op.edit as { name?: string; hidden?: boolean; locked?: boolean; to?: number }
    const kind =
      typeof edit?.name === 'string'
        ? { op: 'setElementName', name: edit.name }
        : typeof edit?.hidden === 'boolean'
          ? { op: 'setElementHidden', hidden: edit.hidden }
          : typeof edit?.locked === 'boolean'
            ? { op: 'setElementLocked', locked: edit.locked }
            : typeof edit?.to === 'number'
              ? { op: 'reorderElement', to: edit.to }
              : null
    const elements = () => session?.opened.deck.slides[op.slideIndex]?.elements ?? []
    const top = elements().find((x) => matchesElementRef(x, op.groupId))
    if (!session || !kind || !top || !Array.isArray(op.members) || !op.members.length) return null
    // every op re-reads the slide and renews its ids: the group and its members go by what lasts
    const group = elementDurableId(top) ?? op.groupId
    const nvIdOf = (el: SlideElement, id: string): string | undefined => {
      for (const child of (el as { children?: SlideElement[] }).children ?? []) {
        const found = child.id === id ? child.nvId : nvIdOf(child, id)
        if (found != null) return String(found)
      }
      return undefined
    }
    const r = sessionTxn(session, {
      ops: op.members.map((member) => ({
        ...kind,
        target: { slide: op.slideIndex, el: nvIdOf(top, member) ?? member },
        group,
      })),
    })
    const rebuilt = r && rebuildSlide(session, op.slideIndex)
    const after = elements().find((x) => matchesElementRef(x, group))
    return rebuilt && after ? { slide: rebuilt, groupId: after.id } : null
  },

  // Every op reparses the slide and renews its element ids, so the objects are
  // followed by position; one history entry covers the whole pick
  'slides:set-objects-hidden': (ctx: HandlerContext, op: SetObjectsHiddenOp) => {
    const session = sessions.get(ctx.clientId)
    const elements = session?.opened.deck.slides[op.slideIndex]?.elements
    if (!session || !elements) return null
    const positions = op.sourceIds
      .map((id) => elements.findIndex((el) => el.id === id))
      .filter((at) => at >= 0 && elementNvProps(elements[at]!).hidden !== op.hidden)
    if (positions.length === 0) return null
    pushHistory(session)
    let applied = 0
    for (const at of positions) {
      const el = session.opened.deck.slides[op.slideIndex]?.elements[at]
      if (!el) continue
      const r = journaledTxn(session, 'edit', {
        ops: [
          {
            op: 'setElementHidden',
            target: { slide: op.slideIndex, el: el.id },
            hidden: op.hidden,
          },
        ],
      })
      if (r.applied) applied += 1
    }
    if (applied === 0) {
      session.undoStack.pop()
      return null
    }
    return rebuildSlide(session, op.slideIndex)
  },

  'slides:rename-object': (ctx: HandlerContext, op: RenameObjectOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const r = sessionTxn(session, {
      ops: [
        { op: 'setElementName', target: { slide: op.slideIndex, el: op.sourceId }, name: op.name },
      ],
    })
    if (!r) return null
    const rebuilt = rebuildSlide(session, op.slideIndex)
    return rebuilt
      ? { slide: rebuilt, sourceId: (r.records![0]!.after as { elementId: string }).elementId }
      : null
  },

  'slides:set-alt-text': (ctx: HandlerContext, op: SetAltTextOp) =>
    reparsedEdit(ctx, op.slideIndex, {
      op: 'setElementAltText',
      target: { slide: op.slideIndex, el: op.sourceId },
      text: op.text,
    }),

  'slides:get-alt-text': (ctx: HandlerContext, op: { slideIndex: number; sourceId: string }) => {
    const el = sessions
      .get(ctx.clientId)
      ?.opened.deck.slides[op.slideIndex]?.elements.find((x) => x.id === op.sourceId)
    return el ? elementAltText(el) : ''
  },

  'slides:reroute-connectors': (
    ctx: HandlerContext,
    op: { slideIndex: number; targets: ElementTarget[] },
  ) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const r = sessionTxn(session, {
      // a connector joined to nothing does not hold back the others
      ...(op.targets.length > 1 ? { isolation: 'per_op' as const } : {}),
      ops: op.targets.map((t) => ({
        op: 'rerouteConnectors',
        target: { slide: op.slideIndex, el: t.sourceId },
        ...(t.groupId ? { group: t.groupId } : {}),
      })),
    })
    return r ? rebuildSlide(session, op.slideIndex) : null
  },

  'slides:set-text-effects': (ctx: HandlerContext, op: SetTextEffectsOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const { shadow, glow, reflection, warp, camera, bevel, extrusion } = op.effects
    const font = { shadow, glow, reflection }
    const runs = shadow !== undefined || glow !== undefined || reflection !== undefined
    const props = {
      ...(warp !== undefined ? { warp } : {}),
      ...(camera !== undefined || bevel !== undefined || extrusion !== undefined
        ? {
            text3d: {
              ...(camera !== undefined ? { camera } : {}),
              ...(bevel !== undefined ? { bevel } : {}),
              ...(extrusion !== undefined ? { extrusion } : {}),
            },
          }
        : {}),
    }
    const body = Object.keys(props).length > 0
    const r = sessionTxn(session, {
      isolation: 'per_op' as const,
      ops: op.targets.flatMap((t) => {
        const at = {
          target: { slide: op.slideIndex, el: t.sourceId },
          ...(t.groupId ? { group: t.groupId } : {}),
        }
        return [
          ...(runs ? [{ op: 'setFont', ...at, font }] : []),
          ...(body ? [{ op: 'setTextBodyProps', ...at, props }] : []),
        ]
      }),
    })
    return r ? rebuildSlide(session, op.slideIndex) : null
  },

  'slides:replace-ink': (ctx: HandlerContext, op: ReplaceInkOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session?.opened.deck.slides[op.slideIndex] || !op.remove.length) return null
    const r = sessionTxn(session, {
      ops: [
        ...op.remove.map((id) => ({
          op: 'deleteElement' as const,
          target: { slide: op.slideIndex, el: id },
        })),
        ...op.add.map((ink, i) => inkPictureOp(session, op.slideIndex, op.fitWidthPx, ink, i)),
        ...(op.strokes ?? []).map((ink) => inkStrokeOp(session, op.slideIndex, op.fitWidthPx, ink)),
      ],
    })
    if (!r) return null
    session.fitWidthPx = op.fitWidthPx
    return rebuildSlide(session, op.slideIndex)
  },

  'slides:add-ink-to-slides': (ctx: HandlerContext, op: AddInkToSlidesOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const ops = op.slides
      .filter((s) => session.opened.deck.slides[s.slideIndex] && s.ink.strokes.length)
      .map((s) => inkPartOp(session, s.slideIndex, op.fitWidthPx, s.ink))
    if (!ops.length || !sessionTxn(session, { ops })) return null
    session.fitWidthPx = op.fitWidthPx
    return session.opened.deck.slides.map((_, i) => rebuildSlide(session, i))
  },

  'slides:delete-ink': (
    ctx: HandlerContext,
    targets: Array<{ slideIndex: number; sourceIds: string[] }>,
  ) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const ops = targets.flatMap((t) =>
      t.sourceIds.map((id) => ({
        op: 'deleteElement' as const,
        target: { slide: t.slideIndex, el: id },
      })),
    )
    if (!ops.length || !sessionTxn(session, { ops })) return null
    return session.opened.deck.slides.map((_, i) => rebuildSlide(session, i))
  },

  'slides:get-actions': (
    ctx: HandlerContext,
    slideIndex: number,
    sourceId: string,
    groupId?: string,
  ) => {
    const session = sessions.get(ctx.clientId)
    const slide = session?.opened.deck.slides[slideIndex]
    if (!session || !slide) return {}
    if (groupId) return getElementActions(session.opened, slideIndex, sourceId, groupId)
    const el = slide.elements.find((x) => matchesElementRef(x, sourceId))
    return el ? getElementActions(session.opened, slideIndex, el.id) : {}
  },

  'slides:set-actions': (ctx: HandlerContext, op: SetActionsOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    // A javascript:/file: target must never be saved into the package as a URL link;
    // a link to a file is one the show asks about before it opens anything.
    for (const action of [op.click, op.hover]) {
      const link = action?.link
      if (
        link?.kind === 'url' &&
        safeExternalUrl(link.url, { allowedProtocols: DECK_LINK_PROTOCOLS }) === null
      ) {
        return null
      }
      if (
        (link?.kind === 'file' || link?.kind === 'presentation') &&
        sessionPlatform().actionFilePath?.(link.target, session.path ?? null) === null
      ) {
        return null
      }
    }
    const elements = () => session.opened.deck.slides[op.slideIndex]?.elements ?? []
    const topId = op.groupId ?? op.sourceId
    const top = elements().find((x) => matchesElementRef(x, topId))
    if (!top) return null
    const ref = elementDurableId(top) ?? topId
    // a member is found again by its place in the group: the re-read gives every object a new id
    const place = op.groupId ? memberPlace(top, op.sourceId) : []
    if (!place) return null
    const r = sessionTxn(session, {
      ops: [
        {
          op: 'setAction',
          target: { slide: op.slideIndex, el: op.sourceId },
          ...(op.groupId ? { group: op.groupId } : {}),
          ...(op.click !== undefined ? { click: op.click } : {}),
          ...(op.hover !== undefined ? { hover: op.hover } : {}),
        },
      ],
    })
    const rebuilt = r && rebuildSlide(session, op.slideIndex)
    if (!rebuilt) return null
    const topAfter = elements().find((x) => matchesElementRef(x, ref))
    let after = topAfter
    for (const i of place) after = (after as { children?: SlideElement[] })?.children?.[i]
    return {
      slide: rebuilt,
      sourceId: after?.id ?? op.sourceId,
      ...(op.groupId && topAfter ? { groupId: topAfter.id } : {}),
    }
  },

  'slides:get-slide-actions': (ctx: HandlerContext, slideIndex: number) => {
    const session = showDeck(ctx.clientId)
    if (!session) return []
    return getSlideActions(session.opened, slideIndex).map(({ elementId, ...actions }) => ({
      sourceId: elementId,
      ...actions,
    }))
  },

  'slides:convert-to-smartart': (
    ctx: HandlerContext,
    op: { slideIndex: number; sourceId: string; layout: AddSmartArtOp['layout'] },
  ) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const r = sessionTxn(session, {
      ops: [
        {
          op: 'convertToSmartArt',
          target: { slide: op.slideIndex, el: op.sourceId },
          layout: op.layout,
          // a layout with a real diagram behind it is written as one
          ...(realDiagramLayout(op.layout) ? { real: true } : {}),
        },
      ],
    })
    const created = r?.records?.[0]?.created?.[0]
    const slide = created ? rebuildSlide(session, op.slideIndex) : null
    return slide && created ? { slide, sourceId: created } : null
  },

  // The SmartArt Design tab's edits of a real diagram, each one op in its own undo step
  'slides:smartart-edit': (ctx: HandlerContext, op: SmartArtEditOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const target = { slide: op.slideIndex, el: op.sourceId }
    const { edit } = op
    const r = sessionTxn(session, {
      ops: [
        edit.kind === 'node'
          ? {
              op: 'editSmartArtNode',
              target,
              action: edit.action,
              node: edit.node,
              ...(edit.id ? { id: edit.id } : {}),
              ...(edit.text !== undefined ? { text: edit.text } : {}),
              ...(edit.keepChildren ? { keepChildren: true } : {}),
            }
          : edit.kind === 'layout'
            ? { op: 'setSmartArtLayout', target, layout: edit.layout }
            : edit.kind === 'colors'
              ? { op: 'setSmartArtColors', target, colors: edit.colors }
              : edit.kind === 'recolorPictures'
                ? { op: 'setSmartArtColors', target, recolorPictures: edit.on }
                : edit.kind === 'style'
                  ? { op: 'setSmartArtStyle', target, style: edit.style }
                  : edit.kind === 'direction'
                    ? { op: 'setSmartArtDirection', target, rtl: edit.rtl }
                    : edit.kind === 'branch'
                      ? { op: 'setSmartArtBranch', target, node: edit.node, branch: edit.branch }
                      : edit.kind === 'reset'
                        ? { op: 'resetSmartArt', target }
                        : edit.kind === 'picture'
                          ? {
                              op: 'setSmartArtPicture',
                              target,
                              ...(edit.node ? { node: edit.node } : {}),
                              ...(edit.remove
                                ? { remove: true }
                                : {
                                    bytes: base64ToBytes(edit.base64 ?? ''),
                                    ext: edit.ext,
                                  }),
                            }
                          : { op: 'convertSmartArt', target, to: edit.to },
      ],
    })
    const record = r?.records?.[0]
    const after = record?.after as { elementId?: string; node?: number[] } | undefined
    const sourceId = record?.created?.[0] ?? after?.elementId
    const slide = sourceId ? rebuildSlide(session, op.slideIndex) : null
    return slide && sourceId
      ? { slide, sourceId, ...(after?.node ? { node: after.node } : {}) }
      : null
  },

  'slides:format-picture': (ctx: HandlerContext, op: FormatPictureOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    let patch = op.patch
    if (op.sizeFromImage && patch.size) {
      const { opened } = session
      const el = opened.deck.slides[op.slideIndex]?.elements.find((x) => x.id === op.sourceId)
      const natural =
        el?.type === 'picture'
          ? pictureNaturalSize(
              opened.archive.readBytes(el.mediaRef),
              (bytes) => sessionPlatform().imageSize?.(bytes) ?? null,
              sessionPlatform().gunzip,
            )
          : null
      if (natural) {
        const cy = Math.round((patch.size.cx * natural.height) / natural.width)
        patch = { ...patch, size: { cx: patch.size.cx, cy } }
      }
    }
    const targets = op.targets ?? [{ sourceId: op.sourceId }]
    const r = sessionTxn(session, {
      ops: [
        {
          op: 'formatPicture',
          target: { slide: op.slideIndex, el: targets[0]!.sourceId },
          targets: targets.map((t) => ({
            el: t.sourceId,
            ...(t.groupId ? { group: t.groupId } : {}),
            ...(t.baked ? { baked: t.baked } : {}),
            ...(t.imageEffects !== undefined ? { imageEffects: t.imageEffects } : {}),
          })),
          patch,
        },
      ],
    })
    const rebuilt = r && rebuildSlide(session, op.slideIndex)
    if (!rebuilt) return null
    const after = r.records![0]!.after as {
      elementId: string
      targets: Array<{ elementId: string; groupId?: string }>
    }
    return {
      slide: rebuilt,
      sourceId: after.elementId,
      targets: after.targets.map((t) => ({
        sourceId: t.elementId,
        ...(t.groupId ? { groupId: t.groupId } : {}),
      })),
    }
  },

  // The image a picture's effects are worked out from, and the effects it has now
  'slides:picture-effect-source': (ctx: HandlerContext, op: PictureTargetRef) => {
    const session = sessions.get(ctx.clientId)
    const slide = session?.opened.deck.slides[op.slideIndex]
    if (!session || !slide) return null
    const el = op.groupId
      ? findGroupMember(slide, op.groupId, op.sourceId)?.chain.at(-1)
      : slide.elements.find((x) => x.id === op.sourceId)
    if (!el || el.type !== 'picture') return null
    const base = pictureEffectBase(el)
    const bytes = session.opened.archive.readBytes(base.path)
    const ext = base.path.split('.').pop()!.toLowerCase()
    if (!bytes || !imageExtensionSupported(ext)) return null
    return {
      base64: bytesToBase64(bytes),
      ext,
      effects: base.burnIn ? null : (el.imgEffects ?? null),
    }
  },

  'slides:edit-picture-src-rects': (ctx: HandlerContext, op: EditPictureSrcRectsOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session || !Array.isArray(op.items) || op.items.length === 0) return null
    const r = sessionTxn(session, {
      ops: srcRectOps(session, op.slideIndex, op.fitWidthPx, op.items),
    })
    return r ? rebuildSlide(session, op.slideIndex) : null
  },
}
