import type { UniworkWorkspaceRef } from '../../shared/home-api'
import type { WorkWebTarget } from '../../shared/uniwork-work-api'

/** the web target of one page, or null when its workspace's slugs are not known */
export function pageWebTarget(
  workspaces: readonly UniworkWorkspaceRef[],
  workspaceId: string,
  documentId: string,
): WorkWebTarget | null {
  const ws = workspaces.find((w) => w.id === workspaceId)
  if (!ws?.slug || !ws.orgSlug) return null
  return { kind: 'document', orgSlug: ws.orgSlug, wsSlug: ws.slug, id: documentId }
}

/** Open an existing managed page in Office. Its web URL is still useful for Copy link. */
export async function openNativePage(
  workspaceId: string,
  documentId: string,
): Promise<boolean> {
  try {
    return await window.aiOffice.uniworkOpenNote(workspaceId, documentId)
  } catch {
    return false
  }
}
