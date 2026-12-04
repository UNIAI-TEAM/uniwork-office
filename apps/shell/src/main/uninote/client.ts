import { isDeepStrictEqual } from 'node:util'
import {
  createUniworkSend,
  METADATA_TIMEOUT_MS,
  uniworkId,
  type UniworkDocsClientOptions,
} from '../uniwork-docs/client'
import { UniworkDocError } from '../uniwork-docs/errors'
import { isDecimalString } from '../uniwork-docs/formats'

export interface NoteRef {
  workspaceId: string
  documentId: string
}
export interface PageJson {
  type: 'doc'
  content?: unknown[]
}
export interface NativeNote {
  id: string
  workspaceId: string
  revision: string
  title: string
  content: PageJson
  editable: boolean
}

function validImageName(name: unknown): name is string {
  if (typeof name !== 'string' || !name.length || name.length > 255) return false
  for (const char of name) {
    if (char === '/' || char === '\\' || char.charCodeAt(0) < 32) return false
  }
  return true
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
// Only a ULID survives the web editor's closed schema for images and mentions.
function editorId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9A-HJKMNP-TV-Z]{26}$/i.test(value)
}
function isPageJson(value: unknown): value is PageJson {
  return (
    object(value) &&
    value.type === 'doc' &&
    (value.content === undefined || Array.isArray(value.content))
  )
}

function parseNote(value: unknown, ref: NoteRef): NativeNote {
  const d = object(value) ? value.document : null
  if (!object(d) || d.id !== ref.documentId || d.workspace_id !== ref.workspaceId)
    throw new UniworkDocError('malformed_response')
  if (d.kind !== 'page') throw new UniworkDocError('unsupported_format')
  if (
    d.admin_scope === true &&
    !['view', 'comment', 'edit', 'manage'].some((level) => level === d.my_level)
  )
    throw new UniworkDocError('forbidden')
  if (!isDecimalString(d.revision) || typeof d.title !== 'string')
    throw new UniworkDocError('malformed_response')
  // The API omits content for a new, never-written page. Never coerce a malformed
  // non-empty page into an empty writable document or convert it through HTML.
  const content =
    d.content === undefined || d.content === null ? { type: 'doc', content: [] } : d.content
  if (!isPageJson(content)) throw new UniworkDocError('malformed_response')
  return {
    id: ref.documentId,
    workspaceId: ref.workspaceId,
    revision: d.revision,
    title: d.title,
    content,
    editable: (d.my_level === 'edit' || d.my_level === 'manage') && !d.shelved_at && !d.archived_at,
  }
}

/** Main-process transport for one fixed desktop page. No renderer-selected URL, token or target ID. */
export function createNativeNoteClient(options: UniworkDocsClientOptions, reference: NoteRef) {
  const ref = { ...reference }
  uniworkId(ref.workspaceId)
  const route = '/documents/' + uniworkId(ref.documentId)
  const send = createUniworkSend(options)
  const timeoutMs = options.metadataTimeoutMs ?? METADATA_TIMEOUT_MS
  const imageTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
  const maxImage = 10 * 1024 * 1024
  const invalid = (): never => {
    throw new UniworkDocError('malformed_response')
  }
  const read = async (response: Response) => parseNote(await response.json(), ref)
  return {
    get: () => send({ method: 'GET', route, read, timeoutMs }),
    membership: () =>
      send({
        method: 'GET',
        route: '/workspaces/' + uniworkId(ref.workspaceId) + '/me',
        timeoutMs,
        read: async (res) => {
          const raw = await res.json()
          return typeof raw?.membership?.role === 'string' ? raw.membership.role : null
        },
      }),
    mentions(q: string, include: boolean) {
      if (typeof q !== 'string' || q.length > 128) return invalid()
      const query = new URLSearchParams()
      if (q.trim()) query.set('q', q.trim())
      if (include === true) query.set('include', 'no_access')
      return send({
        method: 'GET',
        route: route + '/mention-candidates',
        query,
        timeoutMs,
        read: async (res) => {
          const raw = await res.json()
          if (!Array.isArray(raw?.candidates)) return invalid()
          return raw.candidates
            .filter((c: unknown) => object(c) && editorId(c.user_id))
            .map((c: Record<string, unknown>) => ({
              user_id: c.user_id,
              display_name: typeof c.display_name === 'string' ? c.display_name : '',
              can_view: c.can_view !== false,
              email: typeof c.email === 'string' ? c.email : undefined,
            }))
        },
      })
    },
    asset(id: string) {
      return send({
        method: 'GET',
        route: route + '/assets/' + uniworkId(id),
        timeoutMs,
        read: async (res) => {
          const mime = res.headers.get('Content-Type')?.split(';')[0]?.trim() || ''
          if (
            !imageTypes.has(mime) ||
            Number(res.headers.get('content-length')) > maxImage ||
            !res.body
          )
            return invalid()
          const reader = res.body.getReader(),
            parts: Uint8Array[] = []
          let total = 0
          for (;;) {
            const next = await reader.read()
            if (next.done) break
            total += next.value.length
            if (total > maxImage) {
              await reader.cancel()
              return invalid()
            }
            parts.push(next.value)
          }
          return { mime, bytes: Buffer.concat(parts, total) }
        },
      })
    },
    upload(input: { bytes: ArrayBuffer; mime: string; name: string; id: string }) {
      if (
        !input ||
        !(input.bytes instanceof ArrayBuffer) ||
        !input.bytes.byteLength ||
        input.bytes.byteLength > maxImage ||
        !imageTypes.has(input.mime) ||
        !validImageName(input.name)
      )
        return invalid()
      const form = new FormData()
      form.set('file', new Blob([input.bytes], { type: input.mime }), input.name)
      return send({
        method: 'POST',
        route: route + '/assets',
        form,
        idempotencyKey: uniworkId(input.id),
        timeoutMs,
        read: async (res) => {
          const asset = await res.json()
          if (!object(asset) || asset.document_id !== ref.documentId || !editorId(asset.id))
            return invalid()
          return {
            assetId: uniworkId(asset.id),
            width: typeof asset.width === 'number' ? asset.width : undefined,
            height: typeof asset.height === 'number' ? asset.height : undefined,
          }
        },
      })
    },
    // lockId comes from the main-process edit tenure, not a renderer claim.
    async save(
      input: { revision: string; content: PageJson; title?: string; key: string },
      lockId: string,
    ) {
      if (
        !isDecimalString(input.revision) ||
        !isPageJson(input.content) ||
        typeof input.key !== 'string' ||
        !/^[A-Za-z0-9_-]{1,128}$/.test(input.key) ||
        (input.title !== undefined && typeof input.title !== 'string')
      )
        throw new UniworkDocError('malformed_response')
      if (!lockId) throw new UniworkDocError('edit_locked')
      uniworkId(lockId)
      const result = await send({
        method: 'PATCH',
        route,
        read: async (response) => {
          const raw = await response.json()
          if (!isPageJson(raw?.document?.content)) return invalid()
          return parseNote(raw, ref)
        },
        timeoutMs,
        idempotencyKey: input.key,
        json: {
          revision: input.revision,
          content: input.content,
          edit_lock_id: lockId,
          ...(input.title === undefined ? {} : { title: input.title }),
        },
      })
      if (
        BigInt(result.revision) <= BigInt(input.revision) ||
        !isDeepStrictEqual(input.content, result.content) ||
        (input.title !== undefined && result.title !== input.title.trim())
      )
        throw new UniworkDocError('malformed_response')
      return result
    },
  }
}
