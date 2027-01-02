import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import type { FromInspector, ToInspector } from './inspector-protocol'
import { parseFromInspector } from './inspector-validate'
import { DraftPreview } from './DraftPreview'
import { useI18n } from '../i18n/locale'
import { cap } from '../capabilities'

/** keep in sync with web/modules/html/public/preview.html */
const PREVIEW_HELLO_NS = 'uniwork.office.html.preview'

const SANDBOX = 'allow-scripts allow-forms allow-popups allow-modals'
/** a popup or a form post would carry the page's data past its policy */
const GUARDED_SANDBOX = 'allow-scripts allow-modals'

function randomKey(): string {
  const bytes = new Uint8Array(12)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

export interface PreviewFrameHandle {
  post(msg: ToInspector): void
  /** the iframe element holds the host's focus: a real keystroke inside the page, not a forged message */
  hasFocus(): boolean
}

interface Props {
  /** html-preview:// URL bound to this view; null until the main process reports it */
  url: string | null
  /** bump to reload the frame after the buffer was pushed to the main process */
  nonce: number
  zoom: number
  /**
   * A source view (read-only and locked): the page never runs its scripts. Desktop loads the same
   * preview document in an empty sandbox; the web bridge falls back to its script-free copy.
   */
  scriptsOff?: boolean
  /** the copy in the frame is guarded from the web (UNI-3062): it gets no popups and no forms */
  guarded?: boolean
  onMessage: (msg: FromInspector) => void
  /** fires for every document the frame loads, link navigations included */
  onLoad?: () => void
  /** page the AI is still writing: mirrored over the frame until it lands */
  draft?: string | null
  /** the Find key pressed in that mirror, which has no script to report it as the frame does */
  onDraftFindKey?: () => void
}

/**
 * The document runs in a sandboxed frame with an opaque origin: its scripts, styles and
 * pictures run and load (CDN libraries over https must render), but the html-preview:// policy
 * blocks fetch/XHR, nested frames, workers and form posts, and the app itself is out of reach.
 * A page that uses a blocked feature gets the PreviewLimitNote above the frame. Reloads go
 * through the src attribute because the frame's window is cross-origin to us; the inspector
 * talks back over postMessage.
 *
 * Web frame, scripts on (`htmlApi.connectPreview`): the same sandbox flags plus
 * `credentialless`; `url` is the bundle's preview.html, served with a policy of its own
 * (opaque even when opened directly, no network to any API, no form posts). On each load of a
 * new src the bridge hands the copy to that document with a MessagePort; inspector traffic uses
 * only that port. The one window message read is `hello` from the preview document itself: a
 * page that reloads itself (location.reload(), meta refresh) loads preview.html again with the
 * same per-src key (`k` in its URL) and says hello, and only then gets a fresh copy and port. A
 * page can read its own URL, so it can say hello too; that only re-sends it the copy it already
 * holds and a new port (it can drop its own preview to the static fallback, nothing more).
 *
 * Web frame, static (cap 'htmlPreviewScripts' off, or preview.html never answered): the bridge
 * hands over a copy without scripts, handlers or remote loads (`onStaticPreview`), shown through
 * srcdoc in a frame with an empty sandbox (no scripts, no same-origin, no forms, no popups) and
 * `credentialless`. No inspector runs there, so keys pressed while focus is inside it (Ctrl+F1, F12,
 * ...) never reach the app: a known gap of the static preview, not covered by the key relay.
 *
 * Every inspector message goes through the strict parser (inspector-validate.ts): the page's
 * own scripts share the inspector's realm and can forge anything it sends.
 */
export const PreviewFrame = forwardRef<PreviewFrameHandle, Props>(function PreviewFrame(
  { url, nonce, zoom, scriptsOff, guarded, onMessage, onLoad, draft, onDraftFindKey },
  ref,
) {
  const frameRef = useRef<HTMLIFrameElement>(null)
  const { t } = useI18n()
  const onMessageRef = useRef(onMessage)
  onMessageRef.current = onMessage
  const connectPreview = window.htmlApi?.connectPreview
  // `k`: random per src, read back by preview.html to prove a hello comes from this frame's load
  const key = useMemo(() => randomKey(), [url, nonce])
  const src = useMemo(
    () => (url ? `${url}?v=${nonce}${connectPreview ? `&k=${key}` : ''}` : 'about:blank'),
    [url, nonce, key, connectPreview],
  )
  // preview.html did not boot (host without its policy): static from then on
  const [fallback, setFallback] = useState(false)
  const staticMode = !cap('htmlPreviewScripts') || fallback || (!!scriptsOff && !!connectPreview)
  const portMode = !staticMode && !!connectPreview
  // no srcdoc before the first copy: an empty one filled at once is two racing loads, and the
  // browser (seen in Edge and Chrome) then mostly paints nothing
  const [staticDoc, setStaticDoc] = useState<string>()
  const channelRef = useRef<{ post(msg: unknown): void; close(): void } | null>(null)
  const connectedSrcRef = useRef<string | null>(null)

  useEffect(() => {
    if (!staticMode) return
    return window.htmlApi.onStaticPreview?.(setStaticDoc)
  }, [staticMode])

  const connect = () => {
    channelRef.current?.close()
    const win = frameRef.current?.contentWindow
    channelRef.current = win
      ? connectPreview!(win, {
          onMessage: (data) => {
            const msg = parseFromInspector(data)
            if (msg) onMessageRef.current(msg)
          },
          onFailed: () => {
            console.warn('[html] the preview did not start; showing the static preview')
            setFallback(true)
          },
        })
      : null
  }
  const connectRef = useRef(connect)
  connectRef.current = connect

  useEffect(() => {
    // web, scripts on: the port carries the inspector traffic; the only window message read is the
    // preview document's `hello` after it loaded again (a page-initiated reload), see above
    if (!connectPreview || !portMode) return
    const listener = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow) return
      const data = event.data as { ns?: unknown; type?: unknown; k?: unknown } | null
      if (!data || data.ns !== PREVIEW_HELLO_NS || data.type !== 'hello' || data.k !== key) return
      // the first document of this src is connected by its load event (below)
      if (connectedSrcRef.current !== src) return
      connectRef.current()
    }
    window.addEventListener('message', listener)
    return () => window.removeEventListener('message', listener)
  }, [connectPreview, portMode, key, src])

  useEffect(() => {
    if (connectPreview) return
    const listener = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow) return
      const msg = parseFromInspector(event.data)
      if (msg) onMessageRef.current(msg)
    }
    window.addEventListener('message', listener)
    return () => window.removeEventListener('message', listener)
  }, [connectPreview])

  useEffect(
    () => () => {
      channelRef.current?.close()
      channelRef.current = null
    },
    [],
  )

  const handleLoad = () => {
    // once per src: a later load is the page navigating itself; it gets the copy only when its
    // preview document says hello with this src's key (a reload), never after a link navigation
    if (portMode && url && connectedSrcRef.current !== src) {
      connectedSrcRef.current = src
      connect()
    }
    onLoad?.()
  }

  useImperativeHandle(ref, () => ({
    post(msg) {
      if (portMode) channelRef.current?.post(msg)
      else frameRef.current?.contentWindow?.postMessage(msg, '*')
    },
    hasFocus: () => !!frameRef.current && document.activeElement === frameRef.current,
  }))

  return (
    <div className="preview-host" style={{ zoom: zoom / 100 }}>
      {staticMode ? (
        <iframe
          ref={frameRef}
          className="preview-frame"
          title={t('viewPreview')}
          srcDoc={staticDoc}
          onLoad={onLoad}
          sandbox=""
          // not in React's attribute list yet: passed through as is
          {...{ credentialless: '' }}
          referrerPolicy="no-referrer"
        />
      ) : (
        <iframe
          // Sandbox flags are read when a navigation starts, and React applies an update in prop
          // order (src, then sandbox): re-flagging a live frame would load the page under the old
          // allow-scripts flags. A scripts-off frame is therefore a new element, born with its flags.
          key={scriptsOff ? 'scripts-off' : guarded ? 'guarded' : 'scripts-on'}
          ref={frameRef}
          className="preview-frame"
          title={t('viewPreview')}
          src={src}
          onLoad={handleLoad}
          sandbox={scriptsOff ? '' : guarded ? GUARDED_SANDBOX : SANDBOX}
          // web: no cookies or storage of the app in the preview (desktop: no-op)
          {...(portMode ? { credentialless: '' } : {})}
          referrerPolicy="no-referrer"
        />
      )}
      {draft != null && <DraftPreview html={draft} onFindKey={onDraftFindKey} />}
    </div>
  )
})
