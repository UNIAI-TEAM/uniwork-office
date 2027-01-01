/** Session handlers: Slide-level operations: new deck, add/delete/move slides, layouts, size, transitions, animations. */
import {
  BUILTIN_LAYOUT_PREFIX,
  builtinLayoutInfos,
  animClassOf,
  animPresetOf,
  animTargets,
  cNvPrIdsInXml,
  createBlankPptx,
  elementSpid,
  ensureBuiltinLayout,
  getSections,
  normalizeSections,
  getSlideAdvanceTime,
  getSlideAnimations,
  getSlideTransition,
  listSlideLayouts,
  narrationSpids,
  openPptx,
  setSlideSize,
  shouldOfferBuiltinLayouts,
  type Slide,
  type SlideAnimation,
} from '@genoffice/pptx-engine'
import { runTxn } from '@genoffice/pptx-ops'
import { tm } from '../../main/i18n-main'
import type {
  AddBlankSlideOp,
  AddSlideOp,
  AddSlideWithLayoutOp,
  DeleteSlidesOp,
  DuplicateSlidesOp,
  AnimEffectKind,
  AnimationItem,
  MoveSlideOp,
  MoveSlidesOp,
  RemoveSectionSlidesOp,
  OpenResult,
  SaveRecordingOp,
  SetAdvanceTimesOp,
  SetAnimationsOp,
  SetSlideHiddenOp,
  SetSlidesHiddenOp,
  SetSlideLayoutOp,
  SetSlideSizeOp,
  SetTransitionOp,
  ShapeKey,
  ShowTiming,
} from '../../shared/ipc'
import type { HandlerContext } from '../host-io'
import { buildAllRenderSlides, buildSlideUpdate, deckDefaultFont, rebuildSlide } from '../render'
import { planSlideDuplicates, planSlideMoves } from '../../shared/slide-selection'
import { createSession, markMetaDirty, pushHistory, sessions, type Session } from '../state'
import { journaledTxn, sessionTxn } from '../txn'

// 'builtin:<key>' virtual paths get injected into the package on first use
const resolveLayoutPath = (session: Session, layoutPath?: string): string | undefined => {
  if (!layoutPath?.startsWith(BUILTIN_LAYOUT_PREFIX)) return layoutPath
  return (
    ensureBuiltinLayout(
      session.opened.archive,
      session.opened.deck.size,
      layoutPath.slice(BUILTIN_LAYOUT_PREFIX.length),
    ) ?? undefined
  )
}

/** Deleting a slide also replaces the slides that linked to it; the window must redraw those. */
const replacedSlides = (session: Session, previous: Session['opened']['deck']['slides']) => {
  const kept = new Set(previous)
  return session.opened.deck.slides.flatMap((s, i) => (kept.has(s) ? [] : [i]))
}

/** The effects the app lists: its gallery, pane and player know these and no others. */
const LISTED: Record<AnimEffectKind, true> = {
  appear: true,
  fade: true,
  flyIn: true,
  wipe: true,
  wipeDown: true,
  splitIn: true,
  bounce: true,
  flipIn: true,
  zoom: true,
  pulse: true,
  spin: true,
  grow: true,
  teeter: true,
  disappear: true,
  fadeOut: true,
  flyOut: true,
  wipeOut: true,
  shrink: true,
  zoomOut: true,
  motionPath: true,
  mediaPlay: true,
  mediaPause: true,
  mediaStop: true,
}

const isListed = (effect: string): effect is AnimEffectKind => effect in LISTED

/** What stands in for an effect of the file that the app does not list: one of the same class. */
function standIn(effect: SlideAnimation['effect']): AnimEffectKind {
  const kind = animClassOf(effect)
  return kind === 'exit' ? 'fadeOut' : kind === 'emphasis' ? 'pulse' : 'fade'
}

function listedEffect(a: SlideAnimation): Pick<AnimationItem, 'effect' | 'heldEffect' | 'preset'> {
  if (isListed(a.effect)) return { effect: a.effect }
  const def = animPresetOf(a.effect, a.variant)
  return {
    effect: standIn(a.effect),
    heldEffect: a.effect,
    ...(def ? { preset: { id: def.id, cls: def.cls, sub: def.sub } } : {}),
  }
}

/** A row the user left as its stand-in is written as the effect of the file again. */
function effectOfFile({ heldEffect, ...item }: SetAnimationsOp['items'][number]) {
  return heldEffect && item.effect === standIn(heldEffect) ? { ...item, effect: heldEffect } : item
}

/** An effect read from the file as a setAnimations item; null when what it names is gone. */
function fileItem(slide: Slide) {
  const targets = animTargets(slide)
  const ref = (spid: number) => {
    const target = targets.get(spid)
    if (target) {
      const top = target.groups[0]
      return top ? { id: `nv:${spid}`, groupId: top.id } : { id: target.el.id, groupId: undefined }
    }
    // a member the model leaves out (a hidden one) is named through its group
    const holder = slide.elements.find(
      (el) => el.type === 'group' && cNvPrIdsInXml(el.anchor.originalXml).has(spid),
    )
    return holder ? { id: `nv:${spid}`, groupId: holder.id } : null
  }
  return (a: ReturnType<typeof getSlideAnimations>[number]) => {
    const { spid, triggerSpid, preset: _preset, mediaKind: _media, ...rest } = a
    const on = ref(spid)
    const by = triggerSpid == null ? null : ref(triggerSpid)
    if (!on || (triggerSpid != null && !by)) return null
    return {
      ...rest,
      sourceId: on.id,
      ...(on.groupId ? { groupId: on.groupId } : {}),
      ...(by ? { triggerId: by.id } : {}),
      ...(by?.groupId ? { triggerGroupId: by.groupId } : {}),
    }
  }
}

/**
 * Which item of the new list each row of the old one became; -1 for a row deleted. Rows
 * are matched by target and effect first, then by target alone for one given another effect.
 */
function matchRows(
  rows: Array<{ sourceId: string; paragraph?: number; effect: string }>,
  items: Array<{ sourceId: string; paragraph?: number; effect: string }>,
): number[] {
  const found = rows.map(() => -1)
  const taken = new Set<number>()
  for (const sameEffect of [true, false]) {
    rows.forEach((row, r) => {
      if (found[r]! >= 0) return
      const i = items.findIndex(
        (item, k) =>
          !taken.has(k) &&
          item.sourceId === row.sourceId &&
          item.paragraph === row.paragraph &&
          (!sameEffect || item.effect === row.effect),
      )
      if (i < 0) return
      found[r] = i
      taken.add(i)
    })
  }
  return found
}

/**
 * The app's new list with the effects it has no row for: those on a member of a group go back
 * after the row they followed, and the click-a-shape effects come last, so that none is lost.
 */
function withUnlistedEffects(slide: Slide | undefined, listed: SetAnimationsOp['items']) {
  const items = listed.map(effectOfFile)
  if (!slide) return items
  const toItem = fileItem(slide)
  const topLevel = new Map<number, string>()
  for (const el of slide.elements) {
    const spid = elementSpid(el)
    if (spid != null && !topLevel.has(spid)) topLevel.set(spid, el.id)
  }
  type Item = (typeof items)[number] | NonNullable<ReturnType<typeof toItem>>
  const rows: Array<{ sourceId: string; paragraph?: number; effect: string }> = []
  const hidden: Array<{ follows: number; item: Item }> = []
  const triggered: Item[] = []
  for (const a of getSlideAnimations(slide)) {
    const sourceId = topLevel.get(a.spid)
    if (a.triggerSpid == null && sourceId !== undefined) {
      rows.push({ sourceId, paragraph: a.paragraph, effect: a.effect })
      continue
    }
    const item = toItem(a)
    if (!item) continue
    if (a.triggerSpid != null) triggered.push(item)
    else hidden.push({ follows: rows.length, item })
  }
  const now = matchRows(rows, items)
  const before = new Map<number, Item[]>()
  for (const { follows, item } of hidden) {
    // after the nearest row before it that is still there, else before the nearest one after
    const prev = [...now.slice(0, follows)].reverse().find((i) => i >= 0)
    const at = prev !== undefined ? prev + 1 : (now.slice(follows).find((i) => i >= 0) ?? 0)
    before.set(at, [...(before.get(at) ?? []), item])
  }
  const out: Item[] = items.flatMap((item, i) => [...(before.get(i) ?? []), item])
  return [...out, ...(before.get(items.length) ?? []), ...triggered]
}

export const slideHandlers = {
  'slides:new-blank': async (
    ctx: HandlerContext,
    fitWidthPx: number,
    size?: unknown,
  ): Promise<OpenResult> => {
    const opened = await openPptx(await createBlankPptx())
    // the renderer's saved default size; anything a .pptx cannot store keeps the template
    const side = (v: unknown): v is number =>
      typeof v === 'number' && Number.isInteger(v) && v >= 914400 && v <= 51206400
    const s = size as { cx?: unknown; cy?: unknown } | undefined
    if (s && side(s.cx) && side(s.cy)) setSlideSize(opened, s.cx, s.cy)
    createSession(ctx.clientId, { path: '', opened, fitWidthPx })
    return {
      path: '',
      slides: buildAllRenderSlides(opened, fitWidthPx),
      size: { cx: opened.deck.size.cx, cy: opened.deck.size.cy },
      defaultFont: deckDefaultFont(opened),
    }
  },

  'slides:add-slide': (ctx: HandlerContext, op: AddSlideOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const before = session.opened.deck.slides.map((s) => s.path)
    const r = sessionTxn(session, {
      ops: [
        {
          op: 'duplicateSlide',
          target: { slide: op.sourceIndex },
          ...(op.clearText ? { clearText: true } : {}),
        },
      ],
    })
    if (!r) return null
    session.fitWidthPx = op.fitWidthPx
    markMetaDirty(session)
    return {
      ...buildSlideUpdate(session, before),
      index: op.sourceIndex + 1,
    }
  },

  'slides:add-blank-slide': (ctx: HandlerContext, op: AddBlankSlideOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const before = session.opened.deck.slides.map((s) => s.path)
    const r = sessionTxn(session, {
      ops: [
        { op: 'addBlankSlide', target: { slide: op.sourceIndex } },
        // ops are validated against the pre-transaction deck, so move the existing
        // source slide down past the new one rather than targeting the new index
        ...(op.before
          ? [{ op: 'moveSlide', target: { slide: op.sourceIndex }, to: op.sourceIndex + 1 }]
          : []),
      ],
    })
    if (!r) return null
    session.fitWidthPx = op.fitWidthPx
    // Always: the blank slide is parsed fresh, so neither structureDirty nor an
    // element dirty flag is set and the insert would otherwise be unsaveable.
    markMetaDirty(session)
    return {
      ...buildSlideUpdate(session, before),
      index: op.before ? op.sourceIndex : op.sourceIndex + 1,
    }
  },

  'slides:get-layouts': (ctx: HandlerContext) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const layouts = listSlideLayouts(session.opened.archive)
    // Decks whose own layouts carry no placeholders (AI-generated single blank layout)
    // get the built-in standard set, injected into the package on first use
    if (shouldOfferBuiltinLayouts(layouts)) {
      layouts.push(
        ...builtinLayoutInfos(session.opened.deck.size, new Set(layouts.map((l) => l.name))),
      )
    }
    return { layouts, size: { ...session.opened.deck.size } }
  },

  'slides:add-slide-with-layout': (ctx: HandlerContext, op: AddSlideWithLayoutOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const before = session.opened.deck.slides.map((s) => s.path)
    // 'builtin:' resolution may inject a layout part — do it before the undo snapshot
    // is taken so a failed insert still rolls back to a consistent package
    pushHistory(session)
    const layoutPath = resolveLayoutPath(session, op.layoutPath)
    const r = layoutPath
      ? journaledTxn(session, 'edit', {
          ops: [{ op: 'addSlideWithLayout', target: { slide: op.sourceIndex }, layoutPath }],
        })
      : null
    if (!r?.applied) {
      session.undoStack.pop()
      return null
    }
    session.fitWidthPx = op.fitWidthPx
    markMetaDirty(session)
    return {
      ...buildSlideUpdate(session, before),
      index: op.sourceIndex + 1,
    }
  },

  'slides:set-slide-layout': (ctx: HandlerContext, op: SetSlideLayoutOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    pushHistory(session)
    const layoutPath = resolveLayoutPath(session, op.layoutPath)
    // A named layout that fails to resolve is an error; an absent layoutPath means reset
    const r =
      op.layoutPath && !layoutPath
        ? null
        : journaledTxn(session, 'edit', {
            ops: [
              {
                op: 'setSlideLayout',
                target: { slide: op.slideIndex },
                ...(layoutPath ? { layoutPath } : {}),
              },
            ],
          })
    if (!r?.applied) {
      session.undoStack.pop()
      return null
    }
    return rebuildSlide(session, op.slideIndex)
  },

  'slides:set-slide-size': (ctx: HandlerContext, op: SetSlideSizeOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const r = sessionTxn(session, { ops: [{ op: 'setSlideSize', cx: op.cx, cy: op.cy }] })
    if (!r) return null
    markMetaDirty(session)
    return buildAllRenderSlides(session.opened, session.fitWidthPx)
  },

  'slides:get-slide-size': (ctx: HandlerContext) => {
    const session = sessions.get(ctx.clientId)
    return session ? { ...session.opened.deck.size } : null
  },

  'slides:delete-slide': (ctx: HandlerContext, slideIndex: number) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const previous = [...session.opened.deck.slides]
    const before = previous.map((s) => s.path)
    const r = sessionTxn(session, { ops: [{ op: 'deleteSlide', target: { slide: slideIndex } }] })
    if (!r) return null
    markMetaDirty(session)
    return buildSlideUpdate(session, before, replacedSlides(session, previous))
  },

  // Drag to reorder slides (sldIdLst + deck.slides + section membership)
  'slides:move-slide': (ctx: HandlerContext, op: MoveSlideOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const before = session.opened.deck.slides.map((s) => s.path)
    const r = sessionTxn(session, {
      ops: [{ op: 'moveSlide', target: { slide: op.fromIndex }, to: op.toIndex }],
    })
    if (!r) return null
    markMetaDirty(session)
    return {
      ...buildSlideUpdate(session, before),
      sections: getSections(session.opened),
    }
  },

  'slides:set-hidden': (ctx: HandlerContext, op: SetSlideHiddenOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const r = sessionTxn(session, {
      ops: [{ op: 'setHidden', target: { slide: op.slideIndex }, hidden: op.hidden }],
    })
    return r ? rebuildSlide(session, op.slideIndex) : null
  },

  'slides:set-transition': (ctx: HandlerContext, op: SetTransitionOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return false
    const slides = session.opened.deck.slides
    const idxs =
      op.slideIndex === -1 ? slides.map((_, i) => i) : slides[op.slideIndex] ? [op.slideIndex] : []
    if (idxs.length === 0) return false
    const r = sessionTxn(session, {
      ops: idxs.map((i) => ({ op: 'setTransition', target: { slide: i }, kind: op.kind })),
    })
    return r !== null
  },

  'slides:get-transition': (ctx: HandlerContext, slideIndex: number) => {
    const session = sessions.get(ctx.clientId)
    const slide = session?.opened.deck.slides[slideIndex]
    return slide ? getSlideTransition(slide) : 'none'
  },

  'slides:get-show-timing': (ctx: HandlerContext, slideIndex: number): ShowTiming => {
    const slide = sessions.get(ctx.clientId)?.opened.deck.slides[slideIndex]
    if (!slide) return { advanceMs: null, narrationIds: [] }
    const narration = new Set(narrationSpids(slide))
    return {
      advanceMs: getSlideAdvanceTime(slide),
      narrationIds: slide.elements
        .filter((el) => narration.has(elementSpid(el) ?? -1))
        .map((el) => el.id),
    }
  },

  // Rehearsal timing save: batch-write each page's auto-advance time (<p:transition advTm>, ms)
  'slides:set-advance-times': (ctx: HandlerContext, op: SetAdvanceTimesOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return false
    const slides = session.opened.deck.slides
    const targets = op.times.filter((t) => slides[t.slideIndex])
    if (targets.length === 0) return false
    const r = sessionTxn(session, {
      ops: targets.map((t) => ({
        op: 'setAdvanceTime',
        target: { slide: t.slideIndex },
        ms: t.ms,
      })),
    })
    return r !== null
  },

  // ── Slide Show > Record: narration per slide plus its advance time, one undo step ──
  'slides:save-recording': (ctx: HandlerContext, op: SaveRecordingOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const slides = session.opened.deck.slides
    const before = slides.map((s) => s.path)
    const recorded = op.slides.filter((s) => slides[s.slideIndex])
    if (recorded.length === 0) return null
    const r = sessionTxn(session, {
      ops: recorded.flatMap((s) => [
        {
          op: 'addNarration' as const,
          target: { slide: s.slideIndex },
          bytes: s.wavBase64,
          ext: 'wav',
          durationMs: s.durationMs,
        },
        { op: 'setAdvanceTime' as const, target: { slide: s.slideIndex }, ms: s.advanceMs },
      ]),
    })
    return r
      ? buildSlideUpdate(
          session,
          before,
          recorded.map((s) => s.slideIndex),
        )
      : null
  },

  'slides:clear-narration': (ctx: HandlerContext, slideIndexes: number[]) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const slides = session.opened.deck.slides
    const before = slides.map((s) => s.path)
    const targets = slideIndexes.filter((i) => slides[i] && narrationSpids(slides[i]).length > 0)
    if (targets.length === 0) return null
    const r = sessionTxn(session, {
      ops: targets.map((i) => ({ op: 'clearNarration' as const, target: { slide: i } })),
    })
    return r ? buildSlideUpdate(session, before, targets) : null
  },

  'slides:microphone-access': async (ctx: HandlerContext) => {
    return ctx.host.microphoneAccess ? ctx.host.microphoneAccess() : true
  },

  // ── Shape animations (<p:timing>; the spid <-> temporary element id mapping happens here) ──
  'slides:get-animations': (ctx: HandlerContext, slideIndex: number): AnimationItem[] => {
    const session = sessions.get(ctx.clientId)
    const slide = session?.opened.deck.slides[slideIndex]
    if (!slide) return []
    const bySpid = new Map<number, (typeof slide.elements)[number]>()
    for (const el of slide.elements) {
      const spid = elementSpid(el)
      if (spid != null && !bySpid.has(spid)) bySpid.set(spid, el)
    }
    const typeLabel: Record<string, string> = {
      text: tm('labelTextBox'),
      shape: tm('labelShape'),
      picture: tm('labelPicture'),
      group: tm('labelGroup'),
      table: tm('labelTable'),
      chart: tm('labelChart'),
      passthrough: tm('labelObject'),
    }
    const out: AnimationItem[] = []
    for (const a of getSlideAnimations(slide)) {
      // started by a click on a shape: the app has no row for these, and set-animations keeps them
      if (a.triggerSpid != null) continue
      const el = bySpid.get(a.spid)
      if (!el) continue // Leftover animations whose target shape was deleted are not echoed back
      out.push({
        sourceId: el.id,
        targetName: el.name || typeLabel[el.type] || tm('labelObject'),
        ...listedEffect(a),
        trigger: a.trigger,
        durationMs: a.durationMs,
        delayMs: a.delayMs,
        ...(a.presetXml ? { presetXml: a.presetXml, preset: a.preset } : {}),
        ...(a.variant ? { variant: a.variant } : {}),
        ...(a.pathPreset != null ? { pathPreset: a.pathPreset } : {}),
        ...(a.pathLocked ? { pathLocked: true } : {}),
        // a modelled directional effect carries its own direction; a top wipe must not
        // come back to the player as a bare 'wipe' and play bottom-up
        ...(a.direction != null ? { direction: a.direction } : {}),
        ...(a.motionPath != null ? { motionPath: a.motionPath } : {}),
        ...(a.paragraph != null ? { paragraph: a.paragraph } : {}),
      })
    }
    return out
  },

  // Pairing keys for Morph transitions: sourceId changes on every reparse, so match across pages by cNvPr id/name
  'slides:get-shape-keys': (ctx: HandlerContext, slideIndex: number): ShapeKey[] => {
    const session = sessions.get(ctx.clientId)
    const slide = session?.opened.deck.slides[slideIndex]
    if (!slide) return []
    return slide.elements.map((el) => ({
      sourceId: el.id,
      spid: elementSpid(el),
      name: el.name ?? '',
    }))
  },

  'slides:set-animations': (ctx: HandlerContext, op: SetAnimationsOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return false
    const r = sessionTxn(session, {
      ops: [
        {
          op: 'setAnimations',
          target: { slide: op.slideIndex },
          items: withUnlistedEffects(session.opened.deck.slides[op.slideIndex], op.items),
        },
      ],
    })
    return r !== null
  },
  // Highest index first: every op is validated against the pre-transaction deck
  // and applied in sequence, so the remaining indexes stay valid.
  'slides:delete-slides': (ctx: HandlerContext, op: DeleteSlidesOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const previous = [...session.opened.deck.slides]
    const before = previous.map((s) => s.path)
    const indexes = [...new Set(op.slideIndexes)].sort((a, b) => b - a)
    if (!indexes.length || indexes.length >= session.opened.deck.slides.length) return null
    const r = sessionTxn(session, {
      ops: indexes.map((i) => ({ op: 'deleteSlide' as const, target: { slide: i } })),
    })
    if (!r) return null
    markMetaDirty(session)
    return buildSlideUpdate(session, before, replacedSlides(session, previous))
  },

  'slides:duplicate-slides': (ctx: HandlerContext, op: DuplicateSlidesOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const steps = planSlideDuplicates(op.slideIndexes)
    if (!steps.length) return null
    const before = session.opened.deck.slides.map((s) => s.path)
    const r = sessionTxn(session, {
      ops: steps.map((st) =>
        'duplicate' in st
          ? { op: 'duplicateSlide' as const, target: { slide: st.duplicate } }
          : { op: 'moveSlide' as const, target: { slide: st.from }, to: st.to },
      ),
    })
    if (!r) return null
    session.fitWidthPx = op.fitWidthPx
    // Not just for multi-slide plans: a single duplicate is parsed fresh too and
    // would otherwise leave the deck changed but reported clean.
    markMetaDirty(session)
    return {
      ...buildSlideUpdate(session, before),
      index: Math.max(...op.slideIndexes) + 1,
    }
  },

  'slides:set-slides-hidden': (ctx: HandlerContext, op: SetSlidesHiddenOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session || !op.slideIndexes.length) return null
    const before = session.opened.deck.slides.map((s) => s.path)
    const r = sessionTxn(session, {
      ops: op.slideIndexes.map((i) => ({
        op: 'setHidden' as const,
        target: { slide: i },
        hidden: op.hidden,
      })),
    })
    return r ? buildSlideUpdate(session, before, op.slideIndexes) : null
  },

  'slides:move-slides': (ctx: HandlerContext, op: MoveSlidesOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const before = session.opened.deck.slides.map((s) => s.path)
    const steps = planSlideMoves(session.opened.deck.slides.length, op.slideIndexes, op.insertAt)
    if (!steps.length) return null
    const r = sessionTxn(session, {
      ops: steps.map((st) => ({ op: 'moveSlide' as const, target: { slide: st.from }, to: st.to })),
    })
    if (!r) return null
    markMetaDirty(session)
    return {
      ...buildSlideUpdate(session, before),
      sections: getSections(session.opened),
    }
  },

  // Section header + its slides in one undo step. Slides go highest index first so the
  // numeric targets stay valid as the deck shrinks; the deck keeps at least one slide.
  'slides:remove-section-slides': (ctx: HandlerContext, op: RemoveSectionSlidesOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const previous = [...session.opened.deck.slides]
    const before = previous.map((s) => s.path)
    const total = session.opened.deck.slides.length
    const { lead, sections } = normalizeSections(getSections(session.opened), total)
    const indices = op.id == null ? lead : sections.find((s) => s.id === op.id)?.slideIndices
    if (!indices || indices.length >= total) return null
    const ops: Parameters<typeof runTxn>[1]['ops'] = [...indices]
      .reverse()
      .map((i) => ({ op: 'deleteSlide', target: { slide: i } }))
    if (op.id != null) ops.push({ op: 'removeSection', id: op.id })
    if (!ops.length) return null
    const r = sessionTxn(session, { ops })
    if (!r) return null
    markMetaDirty(session)
    return {
      ...buildSlideUpdate(session, before, replacedSlides(session, previous)),
      sections: getSections(session.opened),
    }
  },
}
