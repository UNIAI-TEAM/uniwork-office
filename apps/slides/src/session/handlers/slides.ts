import { transitionSound } from './show'
/** Session handlers: Slide-level operations: new deck, add/delete/move slides, layouts, size, transitions, animations. */
import { animSchemeColors } from '@genoffice/pptx-engine/anim-behaviors'
import { animEffectSound, setViewSettings } from '@genoffice/pptx-engine'
import { diagramPartOf } from '../../main/anim-targets'
import { deckRead, showDeck } from '../state'
import {
  AnimTarget,
  getSlideTransitionOptions,
  mediaCallSpids,
  readThemeScheme,
} from '@genoffice/pptx-engine'
import { RenderSlide, buildRenderSlide } from '@genoffice/pptx-render'
import { makeMediaResolver } from '../render'
import { getFontMetrics } from '../platform'
import { parProgram, presetProgram } from '@genoffice/pptx-engine/anim-behaviors'
import { animBuildOf, animTextStyles, animTextVariants } from '../../main/anim-text'
import { animRefs } from '../../main/anim-targets'
import {
  BUILTIN_LAYOUT_PREFIX,
  builtinLayoutInfos,
  animTargets,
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

// an effect that names theme colours is played with the deck's own
const animColorsOf = (
  a: SlideAnimation,
  scheme: Record<string, string> | undefined,
): Pick<AnimationItem, 'schemeColors'> => {
  const program = (a.presetXml && parProgram(a.presetXml)) || presetProgram(a.effect, a.variant)
  const schemeColors = program && scheme ? animSchemeColors(program, scheme) : undefined
  return schemeColors ? { schemeColors } : {}
}

export const slideHandlers = {
  'slides:new-blank': async (
    ctx: HandlerContext,
    fitWidthPx: number,
    size?: unknown,
    grid?: unknown,
  ): Promise<OpenResult> => {
    const opened = await openPptx(await createBlankPptx())
    // the renderer's saved default size; anything a .pptx cannot store keeps the template
    const side = (v: unknown): v is number =>
      typeof v === 'number' && Number.isInteger(v) && v >= 914400 && v <= 51206400
    const s = size as { cx?: unknown; cy?: unknown } | undefined
    if (s && side(s.cx) && side(s.cy)) setSlideSize(opened, s.cx, s.cy)
    // the renderer's saved Grid and Guides default; written before the session exists, so the deck opens clean
    const g = grid as { snapToGrid?: unknown; gridSpacingEmu?: unknown } | undefined
    if (g && typeof g.snapToGrid === 'boolean' && typeof g.gridSpacingEmu === 'number') {
      setViewSettings(opened, { snapToGrid: g.snapToGrid, gridSpacing: g.gridSpacingEmu })
    }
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
      ops: idxs.map((i) => ({
        op: 'setTransition',
        target: { slide: i },
        kind: op.kind,
        ...(op.variant ? { variant: op.variant } : {}),
      })),
    })
    return r !== null
  },

  'slides:get-transition': (ctx: HandlerContext, slideIndex: number) => {
    const session = showDeck(ctx.clientId)
    const slide = session?.opened.deck.slides[slideIndex]
    return slide ? getSlideTransition(slide) : 'none'
  },

  'slides:get-show-timing': (ctx: HandlerContext, slideIndex: number): ShowTiming => {
    const slide = showDeck(ctx.clientId)?.opened.deck.slides[slideIndex]
    if (!slide) return { advanceMs: null, narrationIds: [] }
    const narration = new Set(narrationSpids(slide))
    const targets = animTargets(slide)
    const called = mediaCallSpids(slide).flatMap((spid) => targets.get(spid)?.el.id ?? [])
    const { advanceOnClick, ...transition } = getSlideTransitionOptions(slide)
    return {
      advanceOnClick,
      transition,
      ...transitionSound(slide),
      advanceMs: getSlideAdvanceTime(slide),
      narrationIds: slide.elements
        .filter((el) => narration.has(elementSpid(el) ?? -1))
        .map((el) => el.id),
      ...(called.length ? { mediaCallIds: called } : {}),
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
  'slides:get-animations': (
    ctx: HandlerContext,
    slideIndex: number,
    show?: true,
  ): AnimationItem[] => {
    const session = deckRead(ctx.clientId, show)
    const slide = session?.opened.deck.slides[slideIndex]
    if (!slide) return []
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
    const scheme = readThemeScheme(session.opened)?.colors
    const render = (alone: Slide): RenderSlide =>
      buildRenderSlide(alone, session.opened.deck.size, {
        fitWidthPx: session.fitWidthPx,
        media: makeMediaResolver(session.opened, slide.path),
        metrics: getFontMetrics(),
        slideNo: slideIndex + 1,
        now: new Date(),
      })
    const animTextOf = (
      a: SlideAnimation,
      { el, groups }: AnimTarget,
    ): Pick<AnimationItem, 'buildUnits' | 'buildSteps' | 'buildBody' | 'textVariants'> => {
      const program = (a.presetXml && parProgram(a.presetXml)) || presetProgram(a.effect, a.variant)
      if (!program) return {}
      const top = groups[0]
      const build = program.build
        ? animBuildOf(slide, el, a.paragraph, program.build.unit, render, top)
        : undefined
      const variants = animTextVariants(
        slide,
        el,
        a.paragraph,
        animTextStyles(program),
        render,
        top,
      )
      return {
        ...(build &&
        (build.units > 1 || (build.units === 1 && (build.body || program.build!.stepMs === 0)))
          ? {
              buildUnits: build.units,
              ...(build.steps !== build.units - 1 ? { buildSteps: build.steps } : {}),
              ...(build.body ? { buildBody: true } : {}),
            }
          : {}),
        ...(variants.length ? { textVariants: variants } : {}),
      }
    }
    const refOf = animRefs(slide, (el) => el.name || typeLabel[el.type] || tm('labelObject'))
    for (const a of getSlideAnimations(slide)) {
      const ref = refOf(a.spid)
      if (!ref) continue // Leftover animations whose target shape was deleted are not echoed back
      const by = a.triggerSpid != null ? refOf(a.triggerSpid) : undefined
      // nothing can start an effect whose trigger shape is gone
      if (a.triggerSpid != null && !by) continue
      const part = ref.target && diagramPartOf(ref.target.el, a.presetXml)
      const sound = animEffectSound(a.presetXml)
      const name = ref.name || tm('labelObject')
      out.push({
        sourceId: ref.id,
        ...(ref.groupId ? { groupId: ref.groupId } : {}),
        ...(part ? { partIds: part.ids } : {}),
        ...(sound ? { sound } : {}),
        targetName: part?.text ? `${name}: ${part.text}` : name,
        effect: a.effect,
        trigger: a.trigger,
        durationMs: a.durationMs,
        delayMs: a.delayMs,
        // a modelled directional effect carries its own direction; a top wipe must not
        // come back to the player as a bare 'wipe' and play bottom-up
        ...(a.direction != null ? { direction: a.direction } : {}),
        ...(a.variant ? { variant: a.variant } : {}),
        ...(a.motionPath != null ? { motionPath: a.motionPath } : {}),
        ...(a.pathPreset != null ? { pathPreset: a.pathPreset } : {}),
        ...(a.pathLocked ? { pathLocked: true } : {}),
        ...(a.paragraph != null ? { paragraph: a.paragraph } : {}),
        ...(a.presetXml != null ? { presetXml: a.presetXml, preset: a.preset } : {}),
        ...animColorsOf(a, scheme),
        ...(ref.target ? animTextOf(a, ref.target) : {}),
        ...(by
          ? {
              triggerId: by.id,
              ...(by.groupId ? { triggerGroupId: by.groupId } : {}),
              triggerName: by.name || tm('labelObject'),
            }
          : {}),
      })
    }
    return out
  },

  // Pairing keys for Morph transitions: sourceId changes on every reparse, so match across pages by cNvPr id/name
  'slides:get-shape-keys': (ctx: HandlerContext, slideIndex: number, show?: true): ShapeKey[] => {
    const session = deckRead(ctx.clientId, show)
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
      ops: [{ op: 'setAnimations', target: { slide: op.slideIndex }, items: op.items }],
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
