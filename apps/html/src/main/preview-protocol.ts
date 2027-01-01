import {
  DOCX_MEDIA_SCHEME_PRIVILEGE,
  SLIDE_MEDIA_SCHEME_PRIVILEGE,
  RENDERER_SCHEME_PRIVILEGE,
} from '@genoffice/electron-utils'
import { protocol } from 'electron'
import { ASSET_SCHEME, PREVIEW_SCHEME, buildPreviewDocument } from './preview-document'

export { assetBaseHref, previewUrlFor } from './preview-document'

/** Must run before app ready, and only once per process, so the renderer scheme
 * rides along. Both html schemes are secure: a secure preview document loading
 * stylesheets and scripts from a non-secure scheme would be blocked as mixed content. */
export function registerPrivilegedSchemes(): void {
  protocol.registerSchemesAsPrivileged([
    RENDERER_SCHEME_PRIVILEGE,
    DOCX_MEDIA_SCHEME_PRIVILEGE,
    SLIDE_MEDIA_SCHEME_PRIVILEGE,
    {
      scheme: PREVIEW_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
    },
    {
      scheme: ASSET_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true,
      },
    },
  ])
}

/**
 * Policy of the preview document, the desktop twin of the web preview's own policy
 * (web/docs/build/modules.ts, html `documents`): the page's scripts, styles and pictures run
 * and load as before, but nothing talks to the network (connect-src), nothing embeds another
 * page (frame-src), no form leaves the preview. No 'self': relative assets arrive through
 * html-asset://, the one extra source the web side does not need.
 */
export const PREVIEW_CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' https: html-asset:",
  "style-src 'unsafe-inline' https: html-asset:",
  'img-src data: blob: https: html-asset:',
  'font-src data: https: html-asset:',
  'media-src data: blob: https: html-asset:',
  "connect-src 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
  "object-src 'none'",
  'base-uri https: html-asset:',
  "form-action 'none'",
].join('; ')

function previewHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    ...extra,
    'Cache-Control': 'no-store',
    'Content-Security-Policy': PREVIEW_CONTENT_SECURITY_POLICY,
  }
}

/**
 * The same policy on an html-asset:// response (the scheme the preview loads its pictures,
 * styles and scripts from; an .svg or .js link can also be navigated to as a document). Body,
 * status and the file's own headers are kept; only the policy is added.
 */
export function withPreviewPolicy(response: Response): Response {
  const headers = new Headers(response.headers)
  headers.set('Content-Security-Policy', PREVIEW_CONTENT_SECURITY_POLICY)
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

/** An empty refusal (400/404/403) of a preview scheme, with the policy. */
export function previewRefusal(status: number): Response {
  return new Response(null, { status, headers: previewHeaders() })
}

export function registerPreviewProtocol(
  resolve: (
    webContentsId: number,
  ) => { text: string; baseHref: string | null; bytes?: Uint8Array } | null,
): void {
  protocol.handle(PREVIEW_SCHEME, (request) => {
    let host: string
    try {
      host = new URL(request.url).host
    } catch {
      return new Response(null, { status: 400, headers: previewHeaders() })
    }
    const match = /^view-(\d+)$/.exec(host)
    const entry = match ? resolve(Number(match[1])) : null
    if (!entry) return new Response(null, { status: 404, headers: previewHeaders() })
    const body = entry.bytes ?? buildPreviewDocument(entry.text, entry.baseHref)
    return new Response(body as BodyInit, {
      headers: previewHeaders({ 'Content-Type': 'text/html; charset=utf-8' }),
    })
  })
}
