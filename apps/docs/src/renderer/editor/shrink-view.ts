import type { Node as PmNode } from '@tiptap/pm/model'
import { Plugin, type PluginKey, type PluginView } from '@tiptap/pm/state'
import { DecorationSet, type Decoration, type EditorView } from '@tiptap/pm/view'
import { isPhasedContentPending, PHASED_CONTENT_SETTLED_EVENT } from '../phased-content'
import { noteFloatTransaction, SettledParagraphCache } from './settled-measure'

/** App commits the document stylesheet or the per-block widths/columns/spacing. */
export const DOC_CSS_COMMITTED_EVENT = 'genoffice:doc-css'
export const WRAP_WIDTHS_COMMITTED_EVENT = 'genoffice:wrap-widths'

const MEASURE_RETRY_MAX = 10
const MEASURE_SIGS_MAX = 12

type Reason = 'layout' | 'font' | 'resume'
type Listener = (reason: Reason) => void

/** Both rules measure the same editor. Share its external wakeups, but never
 * its paragraph results, convergence history, or decoration transactions. */
const signalsByView = new WeakMap<EditorView, ReturnType<typeof observeLayout>>()

function observeLayout(view: EditorView) {
  const doc = view.dom.ownerDocument
  const listeners = new Set<Listener>()
  const notify = (reason: Reason) => {
    for (const fn of [...listeners]) {
      if (!listeners.has(fn)) continue
      try {
        fn(reason)
      } catch (error) {
        // Separate DOM listeners reported errors without starving the other rule.
        queueMicrotask(() => {
          throw error
        })
      }
    }
  }
  const onLayout = () => notify('layout')
  const onFonts = () => notify('font')
  const events = [
    DOC_CSS_COMMITTED_EVENT,
    WRAP_WIDTHS_COMMITTED_EVENT,
    PHASED_CONTENT_SETTLED_EVENT,
  ]
  for (const event of events) doc.addEventListener(event, onLayout)
  doc.fonts?.addEventListener('loadingdone', onFonts)
  // During PDF/print parking, wait for the exporter's finally block to
  // remove the class. No geometry reads or frame polling per printed chunk.
  let parked: MutationObserver | undefined
  const deferIfParked = () => {
    const root = view.dom.closest('.app.pv-exporting')
    if (!root) return false
    if (!parked) {
      parked = new MutationObserver(() => {
        if (view.dom.closest('.app.pv-exporting')) return
        parked?.disconnect()
        parked = undefined
        notify('resume')
      })
      parked.observe(root, { attributes: true, attributeFilter: ['class'] })
    }
    return true
  }
  let width = -1
  const resize =
    typeof ResizeObserver === 'undefined'
      ? undefined
      : new ResizeObserver(() => {
          if (!listeners.size) return
          if (deferIfParked()) {
            width = -1
            onLayout()
            return
          }
          const w = view.dom.offsetWidth
          if (w === width) return
          width = w
          onLayout()
        })
  resize?.observe(view.dom)
  return {
    listeners,
    deferIfParked,
    close() {
      if (listeners.size) return
      for (const event of events) doc.removeEventListener(event, onLayout)
      doc.fonts?.removeEventListener('loadingdone', onFonts)
      resize?.disconnect()
      parked?.disconnect()
      signalsByView.delete(view)
    },
  }
}

interface Rule<T> {
  name: string
  enabled(): boolean
  onFontLoad?(): void
  candidate(node: PmNode): boolean
  shift(result: T[], delta: number): T[]
  measureParagraph(node: PmNode, pos: number, el: HTMLElement): T[] | null
  signature(result: T): number[]
  decorate(result: T): Decoration
}

export function shrinkView<T>(
  view: EditorView,
  key: PluginKey<DecorationSet>,
  rule: Rule<T>,
): PluginView {
  const signals = signalsByView.get(view) ?? observeLayout(view)
  signalsByView.set(view, signals)
  const cache = new SettledParagraphCache(rule.shift, (r) => !r.length)
  const seen = new Set<string>()
  let last = ''
  let frozen = false
  let retries = 0
  let frame = 0
  let live = true
  function restart() {
    seen.clear()
    frozen = false
    last = ''
  }
  function retry() {
    if (retries >= MEASURE_RETRY_MAX) return
    retries++
    frame = requestAnimationFrame(measure)
  }
  function measure() {
    if (frame) cancelAnimationFrame(frame)
    frame = 0
    if (!live || isPhasedContentPending()) return
    if (signals.deferIfParked()) {
      retries = 0
      return
    }
    const state = view.state
    const old = key.getState(state)
    const dispatch = (decos: Decoration[]) => {
      if (live && view.state === state)
        view.dispatch(state.tr.setMeta(key, decos).setMeta('addToHistory', false))
    }
    if (!rule.enabled()) {
      if (old && old !== DecorationSet.empty) dispatch([])
      return
    }
    if (!view.dom.isConnected) return retry()

    const results: T[] = []
    let dom: Map<PmNode, HTMLElement> | undefined
    let measurable = false
    state.doc.descendants((node, pos) => {
      if (!node.isTextblock) return true
      if (rule.candidate(node)) {
        if (!dom) {
          cache.beginPass(view)
          dom = SettledParagraphCache.topLevelDom(view)
        }
        const r = cache.measure(
          view,
          node,
          pos,
          (el) => rule.measureParagraph(node, pos, el),
          dom.get(node),
        )
        if (r) {
          measurable = true
          results.push(...r)
        }
      }
      return false
    })
    if (!dom) cache.clear()
    else if (!measurable) return retry()
    retries = 0
    const sig = JSON.stringify(results.map(rule.signature))
    if (sig === last || frozen) return
    if (seen.has(sig) || seen.size >= MEASURE_SIGS_MAX) {
      frozen = true
      console.warn(`[docs] ${rule.name} layout did not converge; keeping current decorations`)
      return
    }
    seen.add(sig)
    last = sig
    if (results.length || (old && old !== DecorationSet.empty)) dispatch(results.map(rule.decorate))
  }
  const wake: Listener = (reason) => {
    if (reason === 'resume') {
      // The class mutation is delivered before paint. Wait for the same
      // frame phase as a connected retry before reading natural line boxes.
      if (!frame) frame = requestAnimationFrame(measure)
      return
    }
    if (reason === 'font') rule.onFontLoad?.()
    cache.clear()
    restart()
    measure()
  }
  function destroy() {
    live = false
    if (frame) cancelAnimationFrame(frame)
    signals.listeners.delete(wake)
    signals.close()
  }
  signals.listeners.add(wake)
  try {
    measure()
  } catch (error) {
    destroy()
    throw error
  }
  return {
    update(current, prev) {
      if (current.state.doc !== prev.doc) {
        // Reuse untouched PM nodes' settled results, rebased to their new positions.
        restart()
      } else if (key.getState(current.state) === key.getState(prev)) return
      measure()
    },
    destroy,
  }
}

export function shrinkPlugin(
  key: PluginKey<DecorationSet>,
  makeView: (view: EditorView) => PluginView,
) {
  return new Plugin<DecorationSet>({
    key,
    state: {
      init: () => DecorationSet.empty,
      apply(tr, old) {
        noteFloatTransaction(tr)
        const meta = tr.getMeta(key) as Decoration[] | undefined
        // create() consumes entries. Pagination reads the original transaction meta.
        return meta
          ? meta.length
            ? DecorationSet.create(tr.doc, [...meta])
            : DecorationSet.empty
          : old.map(tr.mapping, tr.doc)
      },
    },
    props: {
      decorations(state) {
        return this.getState(state)
      },
    },
    view: makeView,
  })
}
