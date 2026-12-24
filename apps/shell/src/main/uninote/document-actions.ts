import { createUniworkShareClient } from '../uniwork-docs/share-client'
import { createDocHistoryClient } from '../uniwork-docs/doc-history-client'
import { createUniworkCommentsClient } from '../uniwork-docs/comments'
import {
  createUniworkSend,
  METADATA_TIMEOUT_MS,
  uniworkId,
  type UniworkDocsClientOptions,
} from '../uniwork-docs/client'
import { parseOrgMembers } from '../uniwork-docs/parse'
import { UniworkDocError } from '../uniwork-docs/errors'
import type { NoteRef, NativeNote } from './client'

const invalid = (): never => {
  throw new UniworkDocError('malformed_response')
}
const forbidden = (): never => {
  throw new UniworkDocError('forbidden')
}

export function createNoteActions(
  opts: UniworkDocsClientOptions,
  ref: NoteRef,
  details: () => Promise<NativeNote['actions']>,
) {
  const binding = { documentId: ref.documentId },
    id = binding.documentId
  uniworkId(id)
  uniworkId(ref.workspaceId)
  const share = createUniworkShareClient(opts),
    versions = createDocHistoryClient(opts)
  const comments = createUniworkCommentsClient(opts)
  const send = createUniworkSend(opts)
  // A grant names only the principal id. An unreadable member list leaves the ids.
  const memberNames = () =>
    send({
      method: 'GET',
      route: '/workspaces/' + uniworkId(ref.workspaceId) + '/members',
      timeoutMs: opts.metadataTimeoutMs ?? METADATA_TIMEOUT_MS,
      read: async (res) =>
        new Map(
          parseOrgMembers(await res.json()).members.map((m) => [m.userId, m.displayName] as const),
        ),
    }).catch(() => new Map<string, string>())
  const queryText = (q: unknown) =>
    typeof q === 'string' && q.trim().length > 0 && q.length <= 128 ? q.trim() : invalid()
  const find = async (q: string) =>
    (await share.listShareCandidates(id, { q, limit: 30 })).items
      .filter((c) => c.principalType === 'user' && !c.directLevel && c.name)
      .map((c) => ({ id: c.principalId, name: c.name, secondary: c.secondary }))
  return {
    details,
    async access() {
      const d = await details()
      if (!d.share) return forbidden()
      const a = await share.getDocumentShares(id)
      if (a.homeWorkspace && a.homeWorkspace.workspaceId !== ref.workspaceId) return invalid()
      const grants =
        (d.level === 'manage' && a.myLevel === 'manage' ? a.shares : undefined)?.filter(
          (s) => s.active,
        ) ?? null
      const names = grants?.length ? await memberNames() : null
      return {
        details: d,
        level: a.myLevel,
        workspace: a.homeWorkspace?.workspaceName ?? null,
        workspaceLevel: a.homeWorkspace?.level ?? null,
        grants:
          grants?.map((s) => ({
            id: s.id,
            principal: (s.principalType === 'user' && names?.get(s.principalId)) || s.principalId,
            level: s.level,
          })) ?? null,
      }
    },
    async people(input: unknown) {
      const q = queryText(input)
      if (!(await details()).invite) return forbidden()
      return find(q)
    },
    async invite(input: { query: string; person: string }) {
      if (!input || typeof input.person !== 'string') return invalid()
      uniworkId(input.person)
      const q = queryText(input.query)
      if (!(await details()).invite || !(await find(q)).some((c) => c.id === input.person))
        return forbidden()
      // A direct invite never downgrades an existing grant or changes a group.
      const ack = await share.updateDocumentAccess(id, {
        items: [
          { principalType: 'user', principalId: input.person, level: 'view', onExisting: 'keep' },
        ],
      })
      if (
        ack.dryRun ||
        ack.results.length !== 1 ||
        ack.results[0]?.index !== 0 ||
        !['granted', 'kept', 'unchanged'].includes(ack.results[0].status)
      )
        return invalid()
      return ack.results[0].status
    },
    async discussion() {
      const d = await details()
      const r = await comments.list(binding, { path: '', kind: 'discussion' })
      if (
        r.unchanged ||
        r.comments.some((c) => c.document_id !== id || (c.kind ?? c.type) !== 'discussion')
      )
        return invalid()
      const items = r.comments
        .filter((c) => !c.deleted_at)
        .map((c) => ({
          id: c.id,
          parent: c.parent_id ?? null,
          body: c.body,
          author:
            typeof c.author === 'object' &&
            c.author &&
            'display_name' in c.author &&
            typeof c.author.display_name === 'string'
              ? c.author.display_name
              : null,
        }))
      return { details: d, items }
    },
    async post(value: unknown) {
      // The server stores the text trimmed; compare the receipt with the same text.
      const body = typeof value === 'string' ? value.trim() : ''
      if (!body || body.length > 4000) return invalid()
      if (!(await details()).post) return forbidden()
      const { comment: c } = await comments.create(binding, {
        path: '',
        kind: 'discussion',
        body,
      })
      if (
        c.document_id !== id ||
        (c.kind ?? c.type) !== 'discussion' ||
        c.parent_id ||
        c.body !== body
      )
        return invalid()
      return c.id
    },
    async history(cursor?: string) {
      if (
        cursor !== undefined &&
        (typeof cursor !== 'string' || !cursor.length || cursor.length > 1024)
      )
        return invalid()
      await details()
      const r = await versions.listVersions(id, { cursor })
      if (
        r.versions.some((v) => v.document_id !== id || v.version < 1) ||
        (r.next_cursor && r.next_cursor === cursor)
      )
        return invalid()
      return {
        items: r.versions.map((v) => ({
          number: v.version,
          label: v.label,
          created: v.created_at,
        })),
        next: r.next_cursor,
      }
    },
  }
}
