/**
 * The desktop side of a file blocked from the web (UNI-3062, ../shared/web-block.ts). The
 * guarded text carries its own policy; what no policy in the markup covers is held here: WebRTC
 * of the views that show the page, and every request of the windows that print or export it.
 */
import { session, type Session, type WebContents } from 'electron'
import { readGuard, safeSite, type PreviewGuard } from '../shared/web-block'

/** editing view id -> the guard of the copy it last pushed */
const previewGuards = new Map<number, PreviewGuard>()

export const previewGuardOf = (ownerId: number): PreviewGuard | undefined =>
  previewGuards.get(ownerId)

export const forgetPreviewGuard = (ownerId: number): void => void previewGuards.delete(ownerId)

/** Electron sets this per view, not per frame: the editor itself makes no WebRTC connection */
export function applyWebRtcPolicy(contents: WebContents, guarded: boolean): void {
  contents.setWebRTCIPHandlingPolicy(guarded ? 'disable_non_proxied_udp' : 'default')
}

/** the view pushed a copy: keep its guard, and set WebRTC of every view that shows the copy */
export function setPreviewGuard(
  owner: WebContents,
  raw: unknown,
  presentViews: () => WebContents[],
): void {
  const guard = readGuard(raw)
  const was = previewGuards.has(owner.id)
  if (guard) previewGuards.set(owner.id, guard)
  else previewGuards.delete(owner.id)
  if (!!guard === was) return
  for (const view of [owner, ...presentViews()]) applyWebRtcPolicy(view, !!guard)
}

/** what each export window may load; `file`: the one page it was given */
const exportWindows = new Map<number, { sites: ReadonlySet<string>; file?: string }>()
let guardedSession: Session | null = null

function mayRequest(details: {
  url: string
  resourceType: string
  webContentsId?: number
}): boolean {
  const held =
    details.webContentsId === undefined ? undefined : exportWindows.get(details.webContentsId)
  if (!held) return false
  if (/^(data|blob|html-asset):/i.test(details.url)) return true
  // the first page is the one the export wrote; a file elsewhere may be a share on another host
  if (/^file:/i.test(details.url)) {
    if (details.resourceType !== 'mainFrame') return false
    held.file ??= details.url
    return held.file === details.url
  }
  const site = safeSite(details.url)
  return !!site && held.sites.has(site)
}

/** one session in memory for every guarded print or export, with the document's files served to it */
export function exportSession(
  serveAsset: (request: Request) => Response | Promise<Response>,
): Session {
  if (guardedSession) return guardedSession
  const made = session.fromPartition('html-guarded-export')
  made.protocol.handle('html-asset', serveAsset)
  made.webRequest.onBeforeRequest((details, respond) => respond({ cancel: !mayRequest(details) }))
  made.setPermissionRequestHandler((_contents, _permission, done) => done(false))
  guardedSession = made
  return made
}

/** before the window loads the page: what it may reach, and that it stays on the page */
export function guardExportContents(contents: WebContents, guard: PreviewGuard): void {
  const { id } = contents
  exportWindows.set(id, { sites: new Set(guard.sites) })
  applyWebRtcPolicy(contents, true)
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-navigate', (event) => event.preventDefault())
  contents.once('destroyed', () => exportWindows.delete(id))
}
