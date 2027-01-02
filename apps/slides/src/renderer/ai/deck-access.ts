/**
 * The open deck as the slide tools reach it, with the panel's own generators (style, outline,
 * page) behind it. Both AI panels run the same tools on this.
 */
import {
  IPC_STREAM_SILENCE_TIMEOUT_MS,
  type ImageUrlRegistry,
  type WriterCall,
} from '@genoffice/agent-core'
import {
  cloudToolsEnabled,
  imageGenerationAvailable,
  mediaAnalysisAvailable,
} from '@genoffice/ai-provider/browser'
import type { RenderSlide } from '@genoffice/pptx-render'
import { cap, platform } from '../capabilities'
import { t as tGlobal } from '../i18n/locale'
import type { AiSettings, AttachmentMeta } from '../../shared/ipc'
import { ATTACHMENT_IMAGE_EXTS } from '../../shared/ipc'
import {
  deckOutlineWriter,
  deckStyleWriter,
  oneShotStreamRequest,
  slidePageWriter,
  writerRefusalIsFinal,
} from './llm-request'
import { extractJsonObject, parseOutlineJson } from './outline-json'
import type { mergeQcPages } from './slide-qc'
import type { ClarifyQuestion, DeckAccess, DeckProgressEvent } from './slides-skill'

export interface DeckAccessEnv {
  readonly fitWidthPx: number
  /** the chat transport's session, whose run a writer joins; a Mind turn is named instead */
  readonly sessionId?: string | undefined
  mindTurn?(): string | undefined
  settings(): AiSettings
  signedIn(): boolean
  readOnly(): boolean
  slides(): RenderSlide[]
  current(): number
  selectedIds(): string[]
  applySlide(slideIndex: number, updated: RenderSlide): void
  applyDeck(slides: RenderSlide[], goTo?: number): void
  /** a generated deck was saved at a path of its own */
  pathChanged(path: string): void
  /** a page on its way into the deck: the turn's undo step waits for it */
  intoDeck<T>(write: Promise<T>): Promise<T>
  /** asked as a generation starts; what it answers hears where the pages landed */
  landing?():
    | ((
        mode: Parameters<typeof mergeQcPages>[1],
        landed: Parameters<typeof mergeQcPages>[2],
      ) => void)
    | undefined
  askClarification(questions: ClarifyQuestion[]): Promise<{ answers: string; cancelled?: boolean }>
  progress(event: DeckProgressEvent): void
  /** the files of this chat, earlier questions included */
  chatFiles(): AttachmentMeta[]
  /** the text files the model has read */
  readPaths(): ReadonlySet<string>
  /** the addresses the image tools may take; without one the server is the guard */
  imageUrls?: ImageUrlRegistry | undefined
  /** the host puts a picture given as bytes into the deck */
  bytePictures?: boolean
}

export function createDeckAccess(env: DeckAccessEnv): DeckAccess {
  // Send one LLM request, aggregating streaming deltas into complete text. Shared by in-tool per-page/planning.
  // - On timeout/user stop (signal abort) call aiStreamCancel to cancel the main-process stream, leaving no orphan requests.
  // errKind marks failure categories a retry cannot help (timeout/empty output/user stop)
  type LlmResult = {
    ok: boolean
    text?: string
    error?: string
    errKind?: 'timeout' | 'empty' | 'stopped'
    /** a UniWork AI failure: the server's code (writerRefusalIsFinal ends the retries) */
    uniworkCode?: string
  }
  const runLlmAttempt = (
    settings: AiSettings,
    system: string,
    user: string,
    timeoutMs: number,
    signal?: AbortSignal,
    maxTokens?: number,
    writer?: WriterCall,
  ): Promise<LlmResult> =>
    new Promise((resolve) => {
      if (signal?.aborted) {
        resolve({ ok: false, error: tGlobal('aiErrStopped'), errKind: 'stopped' })
        return
      }
      const requestId = crypto.randomUUID()
      let buf = ''
      let settled = false
      const finish = (r: LlmResult, cancelUpstream = false) => {
        if (settled) return
        settled = true
        clearTimeout(to)
        signal?.removeEventListener('abort', onAbort)
        unsub()
        // On timeout/abort the main-process stream keeps running; it must be cancelled explicitly or orphan streams eat proxy concurrency
        if (cancelUpstream) void window.slidesApi.aiStreamCancel(requestId)
        resolve(r)
      }
      const onAbort = () =>
        finish({ ok: false, error: tGlobal('aiErrStopped'), errKind: 'stopped' }, true)
      // Silence watchdog, not a total-duration cap: long generations legitimately run
      // for many minutes, and the main process re-arms us with keepalive pings on wire
      // activity. Firing means the turn is dead (main stall / lost chunks).
      let to: ReturnType<typeof setTimeout> | undefined
      const armTimeout = () => {
        clearTimeout(to)
        to = setTimeout(
          () =>
            finish(
              {
                ok: false,
                error: tGlobal('aiErrTimeout', { ms: timeoutMs }),
                errKind: 'timeout',
              },
              true,
            ),
          timeoutMs,
        )
      }
      armTimeout()
      const unsub = window.slidesApi.onAiStream((chunk) => {
        if (chunk.requestId !== requestId) return
        armTimeout() // any chunk (including pings) proves the turn is alive
        if (chunk.type === 'delta') buf += chunk.text ?? ''
        else if (chunk.type === 'done')
          finish(
            buf.trim()
              ? { ok: true, text: buf }
              : { ok: false, text: buf, error: tGlobal('aiErrEmptyOutput'), errKind: 'empty' },
          )
        else if (chunk.type === 'error')
          finish({
            ok: false,
            error: chunk.error ?? tGlobal('aiErrUnknown'),
            // Empty gateway streams surface as errors now (ai-provider stream.ts
            // tags them with this suffix); keep classifying them as empty output
            // so retry ladders fail fast instead of burning billed attempts
            ...(chunk.error?.includes('(empty stream)') ? { errKind: 'empty' as const } : {}),
            ...(chunk.uniworkCode ? { uniworkCode: chunk.uniworkCode } : {}),
          })
      })
      signal?.addEventListener('abort', onAbort, { once: true })
      // a UniWork AI writer joins the chat session (its run)
      const args = {
        requestId,
        settings,
        system,
        user,
        maxTokens,
        sessionId: env.sessionId,
      }
      // If invoke itself rejects (IPC-layer failure), fail immediately instead of waiting out the timeout
      window.slidesApi.aiStream(oneShotStreamRequest(args, writer)).catch((e) =>
        finish({
          ok: false,
          error: tGlobal('aiErrRequestFailed', {
            msg: e instanceof Error ? e.message : String(e),
          }),
        }),
      )
    })
  const runLlmOnce = (
    system: string,
    user: string,
    timeoutMs = IPC_STREAM_SILENCE_TIMEOUT_MS,
    signal?: AbortSignal,
    maxTokens?: number,
    writer?: WriterCall,
  ): Promise<LlmResult> => {
    // a document Mind's turn is named on its writers' calls, whenever it is known
    const mindTurn = env.mindTurn?.()
    return runLlmAttempt(
      env.settings(),
      system,
      user,
      timeoutMs,
      signal,
      maxTokens,
      writer && mindTurn ? { ...writer, mindTurn } : writer,
    )
  }

  const access: DeckAccess = {
    readOnly: () => env.readOnly(),
    // every turn runs on UniWork AI
    uniworkAi: () => true,
    // the web frame cannot fetch an image URL into the deck or keep style templates
    pictureTools: () => platform() !== 'web',
    ...(env.imageUrls ? { imageUrls: env.imageUrls } : {}),
    bytePictures: () => env.bytePictures === true,
    getSlides: () => env.slides(),
    getCurrent: () => env.current(),
    getSelectedIds: () => env.selectedIds(),
    applySlide: (i, updated) => env.applySlide(i, updated),
    applyDeck: (all, goTo) => env.applyDeck(all, goTo),
    landGeneratedPages: async (
      pageMarkers: string[],
      mode?: 'replace' | 'append' | 'insert_at',
      deckName?: string,
      insertAt?: number,
    ) => {
      const landed = env.landing?.()
      // asked again here: the pages took a while to write, and an edit lock may have arrived
      if (env.readOnly()) return { ok: false, error: tGlobal('aiViewOnlyNotice') }
      try {
        const res = await env.intoDeck(
          window.slidesApi.landGeneratedPages(
            pageMarkers,
            env.fitWidthPx,
            mode,
            insertAt,
            deckName,
          ),
        )
        if (res && 'slides' in res && Array.isArray(res.slides)) {
          const appendedFrom =
            'appendedFrom' in res && typeof res.appendedFrom === 'number' ? res.appendedFrom : 0
          const insertedIndex =
            'insertedIndex' in res && typeof res.insertedIndex === 'number'
              ? res.insertedIndex
              : undefined
          const fallbackReason =
            'fallbackReason' in res && typeof res.fallbackReason === 'string'
              ? res.fallbackReason
              : undefined
          const imageFailures =
            'imageFailures' in res && Array.isArray(res.imageFailures)
              ? res.imageFailures
              : undefined
          env.applyDeck(res.slides, insertedIndex ?? appendedFrom)
          // When the draft lands successfully, path is the real path; notify App to update the title bar
          if (res.path) env.pathChanged(res.path)
          landed?.(mode ?? 'replace', {
            pages: res.slides.length,
            appendedFrom,
            ...(insertedIndex !== undefined ? { insertedIndex } : {}),
          })
          return {
            ok: true,
            pages: res.slides.length,
            appendedFrom,
            insertedIndex,
            fallbackReason,
            imageFailures,
          }
        }
        return {
          ok: false,
          error:
            'error' in (res || {})
              ? (res as { error: string }).error
              : tGlobal('aiErrGenerateFailed'),
        }
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) }
      }
    },
    regenerateSlide: async (slideIndex: number, marker: string) => {
      const landed = env.landing?.()
      if (env.readOnly()) return { ok: false, error: tGlobal('aiViewOnlyNotice') }
      try {
        const res = await env.intoDeck(
          window.slidesApi.landGeneratedPages([marker], env.fitWidthPx, 'replace_at', slideIndex),
        )
        if (res && 'slides' in res && Array.isArray(res.slides)) {
          env.applyDeck(res.slides, slideIndex)
          if (res.path) env.pathChanged(res.path)
          landed?.('replace_at', { pages: res.slides.length, insertedIndex: slideIndex })
          return {
            ok: true,
            imageFailures:
              'imageFailures' in res && Array.isArray(res.imageFailures)
                ? res.imageFailures
                : undefined,
          }
        }
        return {
          ok: false,
          error:
            'error' in (res || {}) ? (res as { error: string }).error : tGlobal('aiErrRegenFailed'),
        }
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) }
      }
    },
    askClarification: (questions: ClarifyQuestion[]) => env.askClarification(questions),
    isCloudPageGenEnabled: async () => {
      // Cloud page generation runs on the UniWork cloud slide model, so it is
      // gated by the cloud-tools setting plus the main-process status (always
      // off: slides are not a UniWork cloud tool) — the chat provider does not
      // gate it. A failing cloud run falls back to the local pipeline mid-run.
      const cur = env.settings()
      if (!cloudToolsEnabled(cur)) return false
      try {
        return !!(await window.slidesApi.cloudGenStatus())?.enabled
      } catch {
        return false
      }
    },
    // Local single-page generation (no cloud page service needed): one LLM request through the
    // app's own AI transport writes a structured JSON slide spec, and the main process builds
    // it directly into a one-slide pptx with pptx-engine primitives — no HTML intermediate.
    generatePageLocal: async (args) => {
      const W = args.canvasW
      const H = args.canvasH
      const sys =
        'You are a professional slide visual designer. Output exactly ONE JSON object describing one slide; no explanations/markdown/code fences.\n' +
        '\n' +
        '## Canvas\n' +
        `${W}x${H} px, origin top-left. All x/y/w/h are integers in px. Nothing may cross the canvas edges; negative coordinates forbidden. Elements paint in array order: background/decor shapes first, then images, text last (text must never end up underneath a shape).\n` +
        '\n' +
        '## Format\n' +
        '{"background":"#RRGGBB","elements":[...]}\n' +
        'Element types:\n' +
        '- Shape: {"type":"shape","shape":"roundRect","x":80,"y":120,"w":360,"h":200,"fill":"#RRGGBB or #RRGGBBAA (AA=alpha, 00 transparent)","stroke":{"color":"#RRGGBB","widthPt":1},"paragraphs":[...optional label text, vertically centered...]}\n' +
        '  Allowed shape values: rect, roundRect, ellipse, triangle, rightArrow, leftArrow, upArrow, downArrow, chevron, diamond, parallelogram, trapezoid, hexagon, pentagon, pie, donut, star5, heart, cloud, line, lineArrow. line/lineArrow draw the diagonal of their box from top-left to bottom-right and need a stroke (a horizontal rule = a box with h:1).\n' +
        '- Text: {"type":"text","x":80,"y":60,"w":800,"h":90,"valign":"top","paragraphs":[{"align":"left","lineSpacingPct":110,"spaceAfterPt":6,"bullet":false,"runs":[{"text":"...","sizePt":18,"bold":true,"italic":false,"color":"#RRGGBB","font":"Font Name"}]}]}\n' +
        '  A paragraph may mix runs of different weight/color/size (e.g. a big number run + a small unit run in one line).\n' +
        '- Image: {"type":"image","url":"https://...","x":660,"y":80,"w":540,"h":560} — center-cropped to fill its box (object-fit: cover).\n' +
        '\n' +
        '## Hard layout rules\n' +
        '- Text boxes have ZERO inner padding: the box top-left is exactly where the first glyph starts. Size every box from its content: one line is about sizePt*1.8 px tall at lineSpacingPct 110; a CJK character is about sizePt*1.35 px wide, a Latin character about sizePt*0.7 px. Text wraps at the box width — count the wrapped lines and make the box tall enough, plus one spare line.\n' +
        '- Text must never overflow its box or overlap other text. Keep >=8px between text and card edges, >=20px between a big title and its subtitle, >=5px between stacked text blocks in the same column — self-check every pair before output.\n' +
        '- Font sizes in pt: big titles 32-48, subtitles 18-24, body 12-15, hero KPI numbers up to 80.\n' +
        '- Spread content across the whole page; do not cram it into the top half leaving large blank areas; make text and images as large as the layout allows.\n' +
        '\n' +
        '## Visuals and assets\n' +
        '- Photos may only use URLs from the "available images" list, at most as many image elements as URLs. With no available images, fill with typography/color blocks/shapes — never fake photos.\n' +
        "- Use a photo only when it genuinely matches this page's content and improves it — an irrelevant or generic stock photo is worse than none. When in doubt, skip the image and compose with typography/color blocks/shapes instead.\n" +
        '- At most 3 image elements on one page; one strong, relevant image beats several weak ones.\n' +
        '- Icon-like decoration uses the allowed shapes only (at most 4-5 per page, strongly content-related). **Never use emoji**.\n' +
        '- Data visuals: compose bars/rings/timelines from rect/donut/line shapes with sizes proportional to the real values from the brief.\n' +
        '- Solid colors only (alpha allowed) — no gradients. **No placeholders of any kind**: all copy comes from the brief’s real content.\n' +
        '\n' +
        '## Anti-AI design rules (violation = unacceptable)\n' +
        '- No thin vertical accent bar on the left of cards, no colored bar on top of cards, no small bar left of titles — express hierarchy with background color/font weight/size contrast.\n' +
        '- One primary + one secondary accent color for the whole page; even when comparing multiple entities, do not give each a different color (no rainbow cards).\n' +
        '- No decorative corner blocks/short lines; decorative elements must be consistent in position and style across the deck.\n' +
        '- Do not turn every page into a "shape + bold subtitle + description" list; the cover must not be a flat one-line title + subtitle layout — it needs a visual anchor (large color block/geometric composition/huge number/hero image).'
      const imgBlock = args.images.length
        ? `\nAvailable image URLs (put them into image elements; do not invent placeholder blocks):\n${args.images.map((u, i) => `${i + 1}. ${u}`).join('\n')}`
        : ''
      const ctxBlock = args.context
        ? `\n\nReference material (all real names/figures/facts come from here; do not invent):\n${args.context.slice(0, 4000)}`
        : ''
      const skeletonBlock = args.skeleton ? `\n\n${args.skeleton}` : ''
      const userMsg =
        `This is the deck's unified style (this page must follow it strictly to stay consistent across pages):\n${args.style}\n\n` +
        (args.topic ? `Deck topic: ${args.topic}\n` : '') +
        `Deck-wide narrative Core Hook: ${args.coreHook}\n\n` +
        `Now design page ${args.pageIndex}/${args.totalPages}.\n` +
        `Title: ${args.title}\nLayout: ${args.layout}\nContent brief (use real data/facts): ${args.brief}${imgBlock}${ctxBlock}${skeletonBlock}\n\n` +
        "Return only this page's spec JSON."
      // One repair round: feed the exact validation error back so the model can fix its JSON
      let lastErr = ''
      for (let attempt = 0; attempt < 2; attempt++) {
        if (args.signal?.aborted) break
        const msg =
          attempt === 0
            ? userMsg
            : `${userMsg}\n\nYour previous output was rejected: ${lastErr}. Output the corrected JSON object only.`
        // Text-heavy spec JSON can exceed the default 8192 tokens; single-page requests get a higher cap
        const writer = slidePageWriter(args, attempt === 0 ? undefined : lastErr)
        const r = await runLlmOnce(sys, msg, 120000, args.signal, 16384, writer)
        if (!r.ok || !r.text) {
          lastErr = r.error ?? tGlobal('aiErrEmptyOutput')
          // a refusal the same request cannot get past is not a repair note: stop here
          // (generate_deck reads its code: run_limit_reached ends the deck's page loop)
          if (writerRefusalIsFinal(r.uniworkCode)) {
            return {
              ok: false,
              error: lastErr,
              ...(r.uniworkCode ? { code: r.uniworkCode } : {}),
            }
          }
          continue
        }
        try {
          const res = await window.slidesApi.localGeneratePage({ specJson: r.text })
          if (res?.ok && res.marker) return res
          lastErr = res?.error ?? tGlobal('aiErrUnknown')
        } catch (e) {
          lastErr = e instanceof Error ? e.message : String(e)
        }
      }
      return { ok: false, error: lastErr || tGlobal('aiErrUnknown') }
    },
    // Cloud single-page generation (gsk slide_generate): the cloud service owns HTML writing +
    // pptx conversion; the deck-level style/outline stay local.
    generatePageCloud: async (args) => {
      // a stop that already fired must not start (and bill) another page
      if (args.signal?.aborted) return { ok: false, error: tGlobal('aiErrStopped') }
      // Forward the panel's stop signal: the main process aborts the in-flight
      // cloud request instead of letting it run (and bill) to completion
      const cancelCloud = () => void window.slidesApi.cloudPageCancel().catch(() => {})
      args.signal?.addEventListener('abort', cancelCloud, { once: true })
      try {
        const briefParts = [args.brief]
        if (args.layout) briefParts.push(`Layout intent: ${args.layout}`)
        if (args.context)
          briefParts.push(
            `Reference material (all real names/figures/facts come from here; do not invent):\n${args.context.slice(0, 4000)}`,
          )
        // The cloud service owns its own page prompt; the template chrome rides
        // in as part of the style so its pages pin the same geometry
        const styleSkill = args.skeleton ? `${args.style}\n\n${args.skeleton}` : args.style
        const res = await window.slidesApi.cloudGeneratePage({
          brief: briefParts.join('\n\n'),
          title: args.title,
          styleSkill,
          deckContext: {
            ...(args.topic ? { topic: args.topic } : {}),
            core_hook: args.coreHook,
            page_index: args.pageIndex,
            total_pages: args.totalPages,
          },
          images: args.images.map((u) => ({ url: u })),
          width: args.canvasW,
          height: args.canvasH,
        })
        return res ?? { ok: false, error: tGlobal('aiErrUnknown') }
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) }
      } finally {
        args.signal?.removeEventListener('abort', cancelCloud)
      }
    },
    // ── In-tool planning: given topic+page count, the LLM produces a structured outline (batched recursion scheduled by the skill).
    // Fixes "missing pages at the input side" at the root: the main agent doesn't hand-write dozens of pages of pages JSON.
    // In-tool independent Style Skill generation: one focused LLM call thinking only about the design system.
    generateStyleSkill: async (a) => {
      const sys =
        'You are a professional deck visual designer. Given the presentation topic and style preferences, produce a complete Style Skill (visual style guide). Output strictly in the structure below, only the Style Skill content, no explanations/markdown/code fences.\n\n' +
        'Color rules (must use concrete hex values)\n' +
        '  Main background: #hex\n' +
        '  Per-page-type backgrounds:\n    cover: #hex\n    content: #hex\n    data: #hex\n    closing: #hex\n' +
        '  (Background selection principles, highest priority first):\n' +
        '   1) Style preference first: when a tone is explicit (dark theme, a brand color family, a certain texture), the background must honor it — do not fall back to a safe light color.\n' +
        "   2) Then topic mood: serve the content's emotion and tone (serious/playful/artistic/tech/traditional); different topics should have clearly different backgrounds. Dark colors, brand colors, and saturated light colors are all legitimate choices.\n" +
        '   3) Light neutral backgrounds are only a fallback: use only when the topic is neutral and the style expresses no clear preference.\n' +
        '   Constraints: content pages share one background within a deck; the main background and main text color must have sufficient contrast (light text on dark, dark text on light).\n' +
        '  Main text color: #hex\n  Primary accent: #hex\n  Secondary accent: #hex\n' +
        '  (Iron rule: one accent color system across the whole deck — even when comparing multiple companies/products/options, do not assign each entity a different color; distinguish entities by name and typography. Never exceed the primary + secondary accents)\n' +
        '  Card background: #hex\n  Border color: #hex\n\n' +
        'Fonts\n  CJK title font: [font name]\n  Latin title font: [font name]\n  Body font: [font name]\n  Title size: [range]px\n  Body size: [range]px\n\n' +
        'Layout variants per page type (list at least 2 variants each, format: variant name: description)\n' +
        '  cover variants:\n    cover_full_image_overlay: full-bleed photo background + dark overlay, centered white title, bottom metadata bar\n    cover_split_color: two color blocks side by side (60/40)\n    cover_typography_hero: pure typography, no photo, huge title (100px+)\n    cover_dark_minimal: dark background, centered large title + a little accent color\n    cover_magazine: magazine-style title taking 60% + partial imagery\n    cover_split_image: title on the left half + hero image on the right half\n' +
        '  content variants:\n    left_text_right_image | three_column_cards | hero_big_number | two_column_comparison | timeline_horizontal | full_image_text_overlay (give each a one-line description)\n' +
        '  data variants:\n    kpi_cards_row: horizontal KPI cards\n    chart_with_insight: chart left + insight right\n    two_by_two_grid: 2x2 quadrants\n' +
        '  closing variants:\n    closing_cta: centered title + contact info\n    closing_thank_you: full-bleed thank-you page\n\n' +
        'Overall style: [one sentence describing the overall design language]'
      const q = a.questionnaire ? `\nUser questionnaire answers: ${a.questionnaire}` : ''
      const hint = a.styleHint ? `\nStyle preference: ${a.styleHint}` : ''
      const userMsg = `Topic and style preferences: ${a.topic}${hint}${q}\nOutput the Style Skill.`
      const writer = deckStyleWriter(a)
      const r = await runLlmOnce(sys, userMsg, undefined, a.signal, undefined, writer)
      return r.ok && r.text
        ? { ok: true, styleSkill: r.text.trim() }
        : { ok: false, error: r.error ?? tGlobal('aiErrEmptyOutput') }
    },
    planDeckOutline: async (a) => {
      // style is already produced independently by generateStyleSkill; this function only outputs core_hook + per-page outlines (layout chosen per the Style Skill).
      const sys =
        'You are a professional deck planner. Given the confirmed design style, plan the content page by page. Output only one JSON object, no explanations/markdown/code fences.\n' +
        'Format: {"core_hook":"...","pages":[{"title":"","type":"cover|content|data|closing","brief":"","layout":"","image_queries":[]}]}\n' +
        '\n' +
        '## core_hook\n' +
        "The deck's narrative anchor: one sentence, with tension, containing a number or counter-intuitive contrast, at most 20 characters.\n" +
        '\n' +
        "## layout (choose from the Style Skill's per-page-type variant library; content pages within one deck must not repeat the same variant)\n" +
        'cover: cover_typography_hero (huge pure typography) | cover_dark_minimal (dark background, centered large title) | cover_split_color (side-by-side color blocks) | cover_full_image_overlay (full-bleed photo + dark overlay) | cover_magazine (magazine-style large title + partial imagery) | cover_split_image (text left, image right)\n' +
        'content: left_text_right_image | three_column_cards | hero_big_number | two_column_comparison | timeline_horizontal | full_image_text_overlay\n' +
        'data: kpi_cards_row | chart_with_insight | two_by_two_grid\n' +
        'closing: closing_cta | closing_thank_you\n' +
        'Selection criteria: 3 parallel points → three_column_cards; a key number → hero_big_number; comparison/categories → two_column_comparison/two_by_two_grid; sequence → timeline_horizontal; image+text → left_text_right_image/full_image_text_overlay; metrics → kpi_cards_row.\n' +
        '\n' +
        '## brief\n' +
        'Describe in detail what goes in each region of the layout; prefer real data/facts from the reference material, no "XX%" placeholders; cover gives main/sub titles and mood; data gives metric names + concrete values + changes.\n' +
        '\n' +
        '## image_queries\n' +
        'Array: one entry per photo slot on the page. If the reference material contains ready image URLs (starting with http), use them directly; otherwise put English image-search keywords (describing a concrete scene, e.g. "summer palace kunming lake", not generic words like "park") — the system auto-searches and fills real URLs back. Travel/product/people/brand pages get images by default; give [] only when the page truly needs no photos (fill with typography/icons; never count on CSS-drawn fake images).'
      const styleBlock = a.styleSkill
        ? `\n[Confirmed design style Style Skill; choose layout accordingly while planning]:\n${a.styleSkill}`
        : ''
      const contHint = a.continueFrom
        ? `\nThis continues the earlier plan starting at page ${a.startPage}, ${a.count} pages in total; stay narratively coherent with what came before. Core Hook: ${a.continueFrom.coreHook}. Return only these ${a.count} pages' pages (core_hook identical to before).`
        : `\nPlan ${a.count} pages in total.`
      const userMsg = `Topic: ${a.topic}${a.context ? `\nReference material/requirements: ${a.context}` : ''}${styleBlock}${contHint}\nOutput the JSON.`
      // On parse failure, silently re-request once with the same args (prompt unchanged); local quote/trailing-comma fixes run first.
      const parseOutline = (text: string) => {
        const obj = parseOutlineJson(text)
        if (obj) return { ok: true as const, outline: obj }
        // Keep the native parse error for log correlation (e.g. position 671)
        let detail = 'output is not valid JSON'
        try {
          JSON.parse(extractJsonObject(text))
        } catch (e) {
          detail = e instanceof Error ? e.message : String(e)
        }
        return { ok: false as const, error: 'outline JSON parse failed: ' + detail }
      }
      const maxAttempts = 2
      let lastErr = tGlobal('aiErrEmptyOutput')
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        if (a.signal?.aborted) return { ok: false, error: tGlobal('aiErrStopped') }
        const writer = deckOutlineWriter(a)
        const r = await runLlmOnce(sys, userMsg, undefined, a.signal, undefined, writer)
        if (!r.ok || !r.text) {
          lastErr = r.error ?? tGlobal('aiErrEmptyOutput')
          // Empty output/timeout doesn't burn another attempt; request-level errors may retry,
          // except a UniWork AI refusal the same request cannot get past
          if (r.errKind === 'timeout' || r.errKind === 'empty' || r.errKind === 'stopped') break
          if (writerRefusalIsFinal(r.uniworkCode)) break
          continue
        }
        const parsed = parseOutline(r.text)
        if (parsed.ok) return parsed
        lastErr = parsed.error
      }
      return { ok: false, error: lastErr }
    },
    fitWidthPx: env.fitWidthPx,
    onProgress: (event: DeckProgressEvent) => env.progress(event),
    searchImages: async (query: string, maxResults: number) => {
      try {
        const r = await window.slidesApi.imageSearch(query, maxResults)
        return r.images.map((im) => im.imageUrl).filter(Boolean)
      } catch {
        return []
      }
    },
    saveStyleTemplate: async (name, data) => {
      try {
        return await window.slidesApi.saveStyleTemplate(name, data)
      } catch {
        return { ok: false, error: String('') }
      }
    },
    listStyleTemplates: async () => {
      try {
        return await window.slidesApi.listStyleTemplates()
      } catch {
        return []
      }
    },
    loadStyleTemplate: async (name) => {
      try {
        return await window.slidesApi.loadStyleTemplate(name)
      } catch {
        return { ok: false, error: String('') }
      }
    },
    imageGenAvailable: () =>
      cap('imageGeneration') && imageGenerationAvailable(env.settings(), env.signedIn()),
    mediaAnalysisAvailable: () => mediaAnalysisAvailable(env.settings(), env.signedIn()),
    unreadTextAttachments: () =>
      env
        .chatFiles()
        .filter((a) => !ATTACHMENT_IMAGE_EXTS.has(a.ext) && !env.readPaths().has(a.path))
        .map((a) => a.name),
    resolveAttachmentImage: async (name) => {
      const images = env.chatFiles().filter((a) => ATTACHMENT_IMAGE_EXTS.has(a.ext))
      const match =
        images.find((a) => a.name === name) ??
        images.find((a) => a.name.toLowerCase() === name.toLowerCase())
      if (!match) {
        const names = images.map((a) => a.name)
        return {
          ok: false as const,
          error: names.length
            ? `No image attachment named "${name}". Available image attachments: ${names.join(', ')}`
            : 'This conversation has no image attachments.',
        }
      }
      try {
        const r = await window.desktop.readAttachmentImage(match.path)
        if (!r.ok || !r.base64)
          return {
            ok: false as const,
            error: `Failed to read attachment "${match.name}"${r.error ? `: ${r.error}` : ''}`,
          }
        return { ok: true as const, base64: r.base64, ext: match.ext }
      } catch {
        return { ok: false as const, error: `Failed to read attachment "${match.name}"` }
      }
    },
  }
  return access
}
