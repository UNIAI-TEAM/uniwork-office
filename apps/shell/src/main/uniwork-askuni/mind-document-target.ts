import type { MindDocumentWire } from './mind-document-client'
import type { MindTarget } from './mind-document-service'

/** a bound path's document and its organization, 'hidden' for another account's copy, null else */
export type MindDocBinding =
  { workspaceId: string; documentId: string; orgId: string } | 'hidden' | null

const ID = /^[A-Za-z0-9_-]{1,128}$/

/**
 * What the server of `orgId` can do for a document's panel: `update_required` when it does not
 * publish `mind_document`, `mind_disabled` when it says no. An answer that cannot be read refuses
 * nothing here, so that the routes give theirs.
 */
export async function mindServerRefusal(
  wire: Pick<MindDocumentWire, 'send'>,
  orgId: string,
  holds: () => boolean,
): Promise<string | null> {
  if (!ID.test(orgId)) return null
  const answer = await wire.send({
    method: 'GET',
    route: `/orgs/${orgId}/office/capabilities`,
    holds,
  })
  if (!answer.ok) return answer.code === 'network' ? null : answer.code
  if (answer.status !== 200) return null
  let flag: unknown
  try {
    const body: unknown = JSON.parse(answer.body)
    if (!body || typeof body !== 'object') return null
    flag = (body as { mind_document?: unknown }).mind_document
  } catch {
    return null
  }
  if (flag === undefined) return 'update_required'
  return flag === true ? null : 'mind_disabled'
}

/** the mount of a UniWork document: everything under it is that document's and nothing else's */
export function documentMindTarget(
  binding: { documentId: string; orgId: string },
  refusal: () => Promise<string | null>,
): MindTarget | { code: string } {
  const { documentId } = binding
  if (!ID.test(documentId)) return { code: 'forbidden' }
  return {
    key: `document:${documentId}`,
    outgoing: (call) => ({
      route: `/documents/${documentId}/mind${call.path ? `/${call.path}` : ''}${call.query}`,
      ...(call.body ? { body: JSON.stringify(call.body) } : {}),
    }),
    refusal,
  }
}
