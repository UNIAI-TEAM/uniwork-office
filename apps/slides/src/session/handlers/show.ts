/** Session handlers: Transitions, show setup, custom shows and show sounds. */
import {
  Slide,
  getSlideAdvanceTime,
  getSlideTransition,
  getSlideTransitionOptions,
  readActionSoundBytes,
  readCustomShows,
  readShowSetup,
  readSlideSoundBytes,
  readSlideTransitionSoundBytes,
  readSlideTransitionSoundXml,
} from '@genoffice/pptx-engine'
import {
  SetTransitionOptionsOp,
  SetTransitionSoundOp,
  ShowSetup,
  StoredCustomShow,
  TransitionInfo,
  TransitionSound,
} from '../../shared/ipc'
import {
  deckRead,
  linkedDecks,
  markMetaDirty,
  pendingLinkedDecks,
  sessions,
  showDeck,
} from '../state'
import { sessionTxn } from '../txn'
import type { HandlerContext } from '../host-io'

// left out for a slide without one
export const transitionSound = (slide: Slide): { sound?: TransitionSound } => {
  const sound = readSlideTransitionSoundXml(slide.bodySuffix)
  if (sound.kind === 'none') return {}
  return {
    sound:
      sound.kind === 'file'
        ? { kind: 'file', name: sound.name, loop: sound.loop }
        : { kind: 'stop' },
  }
}

const transitionInfo = (slide: Slide): TransitionInfo => ({
  kind: getSlideTransition(slide),
  ...getSlideTransitionOptions(slide),
  advanceMs: getSlideAdvanceTime(slide),
  ...transitionSound(slide),
})

// Double-click playback: read the media bytes of an audio/video element (embedded converts to dataUrl, external links return as-is)
const AV_MIME: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  // Chromium refuses to even load video/quicktime, but demuxes QuickTime bytes
  // fine through the ISO-BMFF path when served as video/mp4
  mov: 'video/mp4',
  webm: 'video/webm',
  avi: 'video/x-msvideo',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
}

export const showHandlers = {
  'slides:set-transition-sound': (ctx: HandlerContext, op: SetTransitionSoundOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session?.opened.deck.slides[op.slideIndex]) return false
    const r = sessionTxn(session, {
      ops: [
        {
          op: 'setTransitionSound',
          target: { slide: op.slideIndex },
          ...(op.sound !== undefined ? { sound: op.sound } : { loop: op.loop }),
        },
      ],
    })
    return r !== null
  },

  'slides:get-transition-sound-url': (ctx: HandlerContext, slideIndex: number) => {
    const session = showDeck(ctx.clientId)
    const bytes = session && readSlideTransitionSoundBytes(session.opened, slideIndex)
    return bytes ? `data:audio/wav;base64,${Buffer.from(bytes).toString('base64')}` : null
  },

  'slides:get-transition-info': (
    ctx: HandlerContext,
    slideIndex: number,
    show?: true,
  ): TransitionInfo => {
    const slide = deckRead(ctx.clientId, show)?.opened.deck.slides[slideIndex]
    return slide
      ? transitionInfo(slide)
      : { kind: 'none', variant: null, durationMs: null, advanceOnClick: true, advanceMs: null }
  },

  'slides:set-transition-options': (ctx: HandlerContext, op: SetTransitionOptionsOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session?.opened.deck.slides[op.slideIndex]) return false
    const target = { slide: op.slideIndex }
    const { variant, durationMs, advanceOnClick, advanceMs } = op
    const r = sessionTxn(session, {
      ops: [
        ...(variant !== undefined || durationMs !== undefined || advanceOnClick !== undefined
          ? [{ op: 'setTransitionOptions', target, variant, durationMs, advanceOnClick }]
          : []),
        ...(advanceMs !== undefined ? [{ op: 'setAdvanceTime', target, ms: advanceMs }] : []),
      ],
    })
    return r !== null
  },

  'slides:apply-transition-to-all': (ctx: HandlerContext, slideIndex: number) => {
    const session = sessions.get(ctx.clientId)
    if (!session?.opened.deck.slides[slideIndex]) return false
    // no other slide to give it to: nothing is written, and the caller is told so
    if (session.opened.deck.slides.length < 2) return false
    // copied as the file has it, so a direction the model does not list stays what it is
    const r = sessionTxn(session, {
      ops: session.opened.deck.slides.flatMap((_, i) =>
        i === slideIndex ? [] : [{ op: 'copyTransition', target: { slide: i }, from: slideIndex }],
      ),
    })
    return r !== null
  },

  'slides:get-show-setup': (ctx: HandlerContext) => {
    const session = sessions.get(ctx.clientId)
    return session ? readShowSetup(session.opened) : null
  },

  'slides:set-show-setup': (ctx: HandlerContext, setup: ShowSetup) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return false
    const r = sessionTxn(session, { ops: [{ op: 'setShowSetup', setup }] })
    if (!r) return false
    markMetaDirty(session)
    return true
  },

  'slides:get-custom-shows': (ctx: HandlerContext) => {
    const session = sessions.get(ctx.clientId)
    return session ? readCustomShows(session.opened) : []
  },

  'slides:set-custom-shows': (ctx: HandlerContext, shows: StoredCustomShow[]) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return false
    const r = sessionTxn(session, { ops: [{ op: 'setCustomShows', shows }] })
    if (!r) return false
    markMetaDirty(session)
    return true
  },

  'slides:get-effect-sound-url': (ctx: HandlerContext, slideIndex: number, rId: string) => {
    const session = showDeck(ctx.clientId)
    const sound = session && readSlideSoundBytes(session.opened, slideIndex, rId)
    if (!sound) return null
    const mime = AV_MIME[sound.ext] ?? 'audio/wav'
    return `data:${mime};base64,${Buffer.from(sound.bytes).toString('base64')}`
  },

  'slides:get-action-sound-url': (ctx: HandlerContext, slideIndex: number, rId: string) => {
    const session = showDeck(ctx.clientId)
    const bytes = session && readActionSoundBytes(session.opened, slideIndex, rId)
    return bytes ? `data:audio/wav;base64,${Buffer.from(bytes).toString('base64')}` : null
  },

  'slides:activate-linked-deck': (ctx: HandlerContext) => {
    const linked = pendingLinkedDecks.get(ctx.clientId)
    if (!linked) return false
    pendingLinkedDecks.delete(ctx.clientId)
    linkedDecks.set(ctx.clientId, [...(linkedDecks.get(ctx.clientId) ?? []), linked])
    return true
  },

  'slides:close-linked-deck': (ctx: HandlerContext, pendingOnly?: boolean) => {
    pendingLinkedDecks.delete(ctx.clientId)
    const frames = linkedDecks.get(ctx.clientId)
    if (pendingOnly || !frames) return
    if (frames.length <= 1) linkedDecks.delete(ctx.clientId)
    else linkedDecks.set(ctx.clientId, frames.slice(0, -1))
  },
}
