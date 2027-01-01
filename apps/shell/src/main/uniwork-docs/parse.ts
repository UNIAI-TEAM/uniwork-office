import type {
  UniworkArchiveImpact,
  UniworkDocFormat,
  UniworkDocShelveResult,
  UniworkDocSummary,
  UniworkEntryKind,
  UniworkFolderNode,
  UniworkOtherItem,
  UniworkOtherPage,
  UniworkOtherSource,
  UniworkSourceFile,
  UniworkSourceListPage,
  UniworkStar,
  UniworkSystemKind,
} from '../../shared/home-api'
import { UniworkDocError } from './errors'
import { formatForMime, formatForName, isDecimalString, legacyOfFile } from './formats'
import { legacyTargetFormat } from './legacy-cloud'

/**
 * Strict readers for the server's snake_case DTOs (documents, uploads,
 * commit, launch exchange). A missing or mistyped field fails closed with
 * `malformed_response`; nothing is guessed.
 */

export interface DocumentDetail {
  id: string
  organizationId: string
  workspaceId: string
  title: string
  /** decimal string, never a JS number */
  revision: string
  currentVersion: number
  myLevel: string | null
  /** `archived_at`: present while the document sits in the trash */
  archivedAt: string | null
  /** UNI-1961: `shelved_at`: present while the document sits in Archive (Lưu trữ) */
  shelvedAt?: string
  /** G5-12: the folder or page holding the document; null = at the root, absent = not sent */
  parentId?: string | null
  file: {
    filename: string
    mimeType: string
    version: number
    /**
     * G8-12: the server version id of the current bytes (`file.version_id`),
     * the comments anchor base; absent when the server sent none
     */
    versionId?: string
    checksumSha256: string
    sizeBytes: number
  }
}

export interface DocumentListResult {
  documents: UniworkDocSummary[]
  nextCursor: string | null
}

/**
 * The properties panel of one document (S17). Names are never in
 * `GET /documents/{id}`: only ids ride here; the service resolves display
 * names separately and the renderer shows "—" for what stays unknown.
 */
export interface DocumentProperties {
  id: string
  workspaceId: string
  title: string
  ownerId: string | null
  /** D `owner_kind`; only a person owner resolves to a name */
  ownerKind: string | null
  /** `shelved_at`: set while the document sits in Archive (Lưu trữ) */
  shelvedAt: string | null
  /** `admin_scope`: reached as a workspace admin, not through a grant */
  adminScope: boolean
  /** `archived_at`: set while the document sits in the trash */
  archivedAt: string | null
  createdById: string | null
  createdByKind: string | null
  createdAt: string | null
  updatedById: string | null
  updatedByKind: string | null
  updatedAt: string | null
  myLevel: string | null
  currentVersion: number | null
}

export interface UploadReceipt {
  uploadId: string
  checksumSha256: string
  sizeBytes: number
  claimExpiresAt: string
}

export interface CommitReceipt {
  documentId: string
  revision: string
  versionId: string
  version: number
  checksumSha256: string | null
}

export interface LaunchDescriptor {
  receiptId: string
  redeemedAt: string
  id: string
  organizationId: string
  workspaceId: string
  title: string
  operation: 'view' | 'edit'
  version: number
  revision: string
  downloadPath: string
  /**
   * G8-08: the comment a launch ticket named (contract §2.9), when the server
   * kept one. The shell sends `comments.reveal` for it once the editor is ready.
   */
  commentId?: string
}

const HEX64 = /^[0-9a-f]{64}$/

/**
 * S18 action flags off one effective level (view|edit|manage) and an
 * `archived_at`. Absent/unknown fields leave the flag false, so the renderer
 * offers no action it cannot prove the person has.
 */
export function actionFlags(
  myLevel: string | null,
  archivedAt: string | null,
): { canEdit: boolean; canManage: boolean; archived: boolean } {
  return {
    canEdit: myLevel === 'edit' || myLevel === 'manage',
    canManage: myLevel === 'manage',
    archived: typeof archivedAt === 'string' && archivedAt.length > 0,
  }
}

function summaryFlags(row: Record<string, unknown>): {
  canEdit: boolean
  canManage: boolean
  archived: boolean
} {
  return actionFlags(
    typeof row.my_level === 'string' ? row.my_level : null,
    typeof row.archived_at === 'string' ? row.archived_at : null,
  )
}

/**
 * The format of a document row: D's `file.mime_type` / `file.filename` first -
 * every kind=file document carries the block, and the title is the one name
 * that may not carry an extension (a blank document keeps the name the person
 * typed, while its first version's file is `untitled.docx`). The title's
 * extension is only the fallback for a row that omits `file` (`omitempty`).
 */
function formatOf(doc: Record<string, unknown>, title: string): UniworkDocFormat | null {
  const file = isRecord(doc.file) ? doc.file : null
  if (file) {
    if (typeof file.mime_type === 'string') {
      const byMime = formatForMime(file.mime_type)
      if (byMime) return byMime
    }
    if (typeof file.filename === 'string') {
      const byName = formatForName(file.filename)
      if (byName) return byName
    }
  }
  const byTitle = formatForName(title)
  if (byTitle) return byTitle
  // UNI-2212: a live .doc / .xls / .ppt opens (converted) as the editor of its OOXML counterpart,
  // so its row is an openable one of that format instead of an unsupported file type
  const legacy = legacyOfFile(
    {
      mimeType: file && typeof file.mime_type === 'string' ? file.mime_type : '',
      filename: file && typeof file.filename === 'string' ? file.filename : '',
    },
    title,
  )
  return legacy ? legacyTargetFormat(legacy) : null
}

/** FD-11: the three entry kinds; a row of any other kind is skipped, never guessed */
function kindOf(value: unknown): UniworkEntryKind | null {
  return value === 'folder' || value === 'file' || value === 'page' ? value : null
}

/**
 * MYFOLDER-01 / SAVE-01: `system_kind` is a loose enum and omitempty. Only the
 * known `my_folder` marker is kept; an unknown value the server adds later is
 * dropped (the row stays an ordinary entry, never a malformed one).
 */
function systemKindOf(value: unknown): UniworkSystemKind | undefined {
  return value === 'my_folder' ? 'my_folder' : undefined
}

/**
 * UNI-2066: `is_empty` marks a folder with nothing the caller can see in it. Only a real
 * boolean is kept; anything else reads as unknown (absent) so a card never says "empty" on a guess.
 */
function isEmptyOf(value: unknown): { isEmpty: boolean } | Record<string, never> {
  return typeof value === 'boolean' ? { isEmpty: value } : {}
}

/**
 * FD-11: `parent_id` as the renderer's `parentId`. Absent, `null` and `''` all
 * mean the workspace root; a malformed one fails closed.
 */
function parentIdOf(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string' || value.length > 128) bad()
  return value
}

/**
 * FD-11: the ancestors a search row carries, root first (D cuts the list at
 * the first ancestor the caller cannot read). Absent on every other route.
 */
function pathOf(row: Record<string, unknown>): { id: string; title: string }[] | undefined {
  const path = row.path
  if (path === undefined || path === null) return undefined
  if (!Array.isArray(path)) bad()
  const ancestors: { id: string; title: string }[] = []
  for (const value of path) {
    const node = record(value)
    ancestors.push({ id: str(node.id, 128), title: str(node.title) })
  }
  return ancestors
}

/**
 * DESKTOP-HOME: `visibility` is a loose enum (`private` | `workspace` |
 * `restricted`); unknown or absent values are dropped at parse.
 */
function visibilityOf(value: unknown): UniworkDocSummary['visibility'] {
  return value === 'private' || value === 'workspace' || value === 'restricted' ? value : undefined
}

/**
 * DESKTOP-HOME: `my_level` on list rows (`view` | `comment` | `edit` |
 * `manage`); unknown or absent values are dropped at parse.
 */
function rowMyLevelOf(value: unknown): UniworkDocSummary['myLevel'] {
  return value === 'view' || value === 'comment' || value === 'edit' || value === 'manage'
    ? value
    : undefined
}

/** a non-negative whole share count, or null */
function shareCountOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null
}

/**
 * UNI-1958 row 1: list-row `share_scope`. Lenient like `visibilityOf`: a
 * missing, null, partial or mistyped block (or a negative / fractional count)
 * is absent, never an error, and the row is kept.
 */
function shareScopeOf(value: unknown): UniworkDocSummary['shareScope'] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const scope = value as Record<string, unknown>
  const users = shareCountOf(scope.users)
  const workspaces = shareCountOf(scope.workspaces)
  if (
    users === null ||
    workspaces === null ||
    typeof scope.home_workspace !== 'boolean' ||
    typeof scope.organization !== 'boolean' ||
    typeof scope.public_link !== 'boolean'
  ) {
    return undefined
  }
  return {
    homeWorkspace: scope.home_workspace,
    users,
    workspaces,
    organization: scope.organization,
    publicLink: scope.public_link,
  }
}

/**
 * UNI-3045: `workspace` names the workspace of a row from another one than was asked, and only to
 * a person who is in it.
 */
function otherWorkspaceName(
  row: Record<string, unknown>,
  asked: string,
): { workspaceName?: string; workspaceSlug?: string } {
  const named = row.workspace
  if (!named || typeof named !== 'object') return {}
  const { id, name, slug } = named as Record<string, unknown>
  if (id !== row.workspace_id || id === asked || typeof name !== 'string') return {}
  const workspaceName = name.trim().slice(0, 200)
  if (!workspaceName) return {}
  const workspaceSlug = typeof slug === 'string' ? slug.trim().slice(0, 100) : ''
  return workspaceSlug ? { workspaceName, workspaceSlug } : { workspaceName }
}

/** one list row as the renderer's summary (title is the only name the server sends) */
function summaryRow(
  row: Record<string, unknown>,
  workspaceId: string,
  kind: UniworkEntryKind,
): UniworkDocSummary {
  const title = str(row.title)
  const path = pathOf(row)
  const visibility = visibilityOf(row.visibility)
  const myLevel = rowMyLevelOf(row.my_level)
  const shareScope = shareScopeOf(row.share_scope)
  const updatedById = optId(row.updated_by) ?? undefined
  return {
    id: str(row.id, 128),
    workspaceId:
      typeof row.workspace_id === 'string' && row.workspace_id ? row.workspace_id : workspaceId,
    title,
    // a folder has no document format, whatever its name ends in: only the
    // row's own file block (or a file/page title) decides that
    format: kind === 'folder' ? null : formatOf(row, title),
    updatedAt: str(row.updated_at, 64),
    ...(updatedById ? { updatedById } : {}),
    ...(visibility ? { visibility } : {}),
    ...(myLevel ? { myLevel } : {}),
    ...(shareScope ? { shareScope } : {}),
    ...summaryFlags(row),
    kind,
    parentId: parentIdOf(row.parent_id),
    ...(path ? { path } : {}),
    ...(systemKindOf(row.system_kind) ? { systemKind: 'my_folder' as const } : {}),
    ...isEmptyOf(row.is_empty),
    ...editLockOf(row.edit_lock),
    ...shelvedFieldsOf(row),
    ...doclistFieldsOf(row),
    ...fileSizeOf(row, kind),
    ...otherWorkspaceName(row, workspaceId),
    ...(row.origin === 'upload' || row.origin === 'created' ? { origin: row.origin } : {}),
  }
}

/**
 * UNI-1961: the web's Size column reads a file row's `size_bytes`; a page or
 * folder, a zero, and a mistyped value show no size (never a guess).
 */
function fileSizeOf(
  row: Record<string, unknown>,
  kind: UniworkEntryKind,
): { sizeBytes: number } | Record<string, never> {
  const size = row.size_bytes
  return kind === 'file' && typeof size === 'number' && Number.isSafeInteger(size) && size > 0
    ? { sizeBytes: size }
    : {}
}

/** EL-1(b): optional list-row `edit_lock` summary. Malformed objects are dropped, not the row. */
function editLockOf(
  raw: unknown,
): { editLock: import('../../shared/home-api').UniworkDocEditLock } | Record<string, never> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const row = raw as Record<string, unknown>
  const holderName =
    typeof row.holder_name === 'string' && row.holder_name.trim() && row.holder_name.length <= 256
      ? row.holder_name
      : null
  const since = typeof row.since === 'string' && row.since.length <= 64 ? row.since : null
  const expiresAt =
    typeof row.expires_at === 'string' && row.expires_at.length <= 64 ? row.expires_at : null
  const offline =
    typeof row.offline_hold_until === 'string' && row.offline_hold_until.length <= 64
      ? row.offline_hold_until
      : undefined
  return {
    editLock: {
      holderName,
      since,
      expiresAt,
      heldByMe: row.held_by_me === true,
      ...(offline ? { offlineHoldUntil: offline } : {}),
    },
  }
}

function bad(): never {
  throw new UniworkDocError('malformed_response')
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) bad()
  return value as Record<string, unknown>
}

function str(value: unknown, max = 1024): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > max) bad()
  return value
}

function nonNegInt(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) bad()
  return value
}

function revision(value: unknown): string {
  if (!isDecimalString(value)) bad()
  return value
}

function checksum(value: unknown): string {
  if (typeof value !== 'string') bad()
  const hex = value.startsWith('sha256:') ? value.slice(7) : value
  if (!HEX64.test(hex)) bad()
  return hex
}

export type DocumentCommentsLevel = 'view' | 'comment' | 'edit' | 'manage'

/**
 * Maps a server `my_level` field to `commentsLevel` (G8-18 / DOC-05):
 * `'view'`, `'comment'`, `'edit'`, and `'manage'` pass through; `null`,
 * `undefined`, or `""` stay `null`; any unknown non-empty string downgrades to
 * `'view'` (read-only, never more). A non-string value is `malformed_response`.
 */
export function commentsLevelOf(myLevel: unknown): DocumentCommentsLevel | null {
  if (myLevel === undefined || myLevel === null || myLevel === '') return null
  if (typeof myLevel !== 'string') bad()
  if (myLevel === 'view' || myLevel === 'comment' || myLevel === 'edit' || myLevel === 'manage') {
    return myLevel
  }
  return 'view'
}

export function parseDetail(raw: unknown): DocumentDetail {
  const doc = record(record(raw).document)
  if (doc.kind !== 'file') throw new UniworkDocError('unsupported_format')
  const file = record(doc.file)
  const myLevel = commentsLevelOf(doc.my_level)
  // G8-12: optional - a missing or odd one only leaves the comments base unknown
  const versionId = file.version_id
  const knownVersionId =
    typeof versionId === 'string' && versionId.length > 0 && versionId.length <= 128
  return {
    id: str(doc.id, 128),
    organizationId: str(doc.organization_id, 128),
    workspaceId: str(doc.workspace_id, 128),
    title: str(doc.title),
    revision: revision(doc.revision),
    currentVersion: nonNegInt(doc.current_version),
    myLevel,
    archivedAt: typeof doc.archived_at === 'string' && doc.archived_at ? doc.archived_at : null,
    ...(typeof doc.shelved_at === 'string' &&
    doc.shelved_at.length > 0 &&
    doc.shelved_at.length <= 64
      ? { shelvedAt: doc.shelved_at }
      : {}),
    ...(typeof doc.parent_id === 'string' && doc.parent_id.length > 0 && doc.parent_id.length <= 128
      ? { parentId: doc.parent_id }
      : doc.parent_id === null
        ? { parentId: null }
        : {}),
    file: {
      filename: str(file.filename),
      mimeType: typeof file.mime_type === 'string' ? file.mime_type : '',
      version: nonNegInt(file.version),
      ...(knownVersionId ? { versionId } : {}),
      checksumSha256: checksum(file.checksum_sha256),
      sizeBytes: nonNegInt(file.size_bytes),
    },
  }
}

/**
 * FD-11: one document's own fields, whatever its kind (a folder has no `file`
 * block, so `parseDetail` cannot read it). The rename and move flows read this
 * to learn the revision, the title to compare a move's answer with, the kind
 * for the name cap, and the level to gate the action on.
 */
export interface DocumentRef {
  id: string
  workspaceId: string
  title: string
  /** decimal string, never a JS number */
  revision: string
  kind: UniworkEntryKind
  parentId: string | null
  myLevel: string | null
  archivedAt: string | null
  format: UniworkDocFormat | null
  /** the document's `visibility` when the server sent a known one (SD-D2 first-save share rule) */
  visibility: UniworkDocSummary['visibility'] | null
  /** UNI-2078: `shelved_at` while the document sits in Archive (Lưu trữ); absent otherwise */
  shelvedAt?: string
  /** UNI-2078: `owner_kind` of an owned (work-product) document; absent for an ordinary one */
  ownerKind?: string
}

export function parseDocumentRef(raw: unknown): DocumentRef {
  const doc = record(record(raw).document)
  const kind = kindOf(doc.kind)
  if (!kind) bad()
  const title = str(doc.title)
  const myLevel = doc.my_level
  if (myLevel !== undefined && myLevel !== null && typeof myLevel !== 'string') bad()
  const shelvedAt = optId(doc.shelved_at, 64)
  const ownerKind = optId(doc.owner_kind, 64)
  return {
    id: str(doc.id, 128),
    workspaceId: str(doc.workspace_id, 128),
    title,
    revision: revision(doc.revision),
    kind,
    parentId: parentIdOf(doc.parent_id),
    myLevel: typeof myLevel === 'string' ? myLevel : null,
    archivedAt: typeof doc.archived_at === 'string' && doc.archived_at ? doc.archived_at : null,
    format: kind === 'folder' ? null : formatOf(doc, title),
    visibility: visibilityOf(doc.visibility) ?? null,
    ...(shelvedAt ? { shelvedAt } : {}),
    ...(ownerKind ? { ownerKind } : {}),
  }
}

export function parseDocumentList(raw: unknown, workspaceId: string): DocumentListResult {
  const body = record(raw)
  if (!Array.isArray(body.documents)) bad()
  const next = body.next_cursor
  if (next !== null && next !== undefined && typeof next !== 'string') bad()
  const documents: UniworkDocSummary[] = []
  for (const value of body.documents) {
    const row = record(value)
    // FD-11: the children route lists folders and pages too; a caller that
    // wants files only (the library list) filters on the carried `kind`
    const kind = kindOf(row.kind)
    if (!kind) continue
    documents.push(summaryRow(row, workspaceId, kind))
  }
  return { documents, nextCursor: typeof next === 'string' && next ? next : null }
}

/**
 * UNI-2047 B6: `POST /documents/{id}/favorite` answers `{favorite: {document_id, favorited_at, ...}}`
 * (the live row, created or already there). It fails closed on a missing time and on an answer for
 * another document, so a wrong body never reads as "starred".
 */
/** UNI-3045: the organization's stars; a row without an id or a time says nothing and is left out */
export function parseStars(raw: unknown): UniworkStar[] {
  const body = record(raw)
  if (!Array.isArray(body.favorites)) bad()
  return body.favorites.flatMap((value) => {
    const row = record(value)
    const { document_id: documentId, favorited_at: favoritedAt, workspace_id: workspaceId } = row
    return typeof documentId === 'string' &&
      documentId &&
      typeof favoritedAt === 'string' &&
      favoritedAt
      ? [
          {
            documentId,
            workspaceId: typeof workspaceId === 'string' ? workspaceId : '',
            favoritedAt,
          },
        ]
      : []
  })
}

export function parseDocumentFavorite(raw: unknown, documentId: string): { favoritedAt: string } {
  const favorite = record(record(raw).favorite)
  if (favorite.document_id !== documentId) bad()
  const favoritedAt = optTimestamp(favorite.favorited_at)
  if (!favoritedAt) bad()
  return { favoritedAt }
}

/**
 * UNI-1961: `GET /workspaces/{ws}/documents/sources`, read the way the web reads
 * it (D sources-schema.ts): the id, source, parent and name are required; every
 * other field takes its default when absent or mistyped. A body that is not a
 * list fails closed - an empty list would read as "no files".
 */
export function parseSourceList(raw: unknown): UniworkSourceListPage {
  const body = record(raw)
  if (!Array.isArray(body.items)) bad()
  const next = body.next_cursor
  if (next !== null && next !== undefined && typeof next !== 'string') bad()
  const items = body.items.map(sourceFile)
  return { items, nextCursor: typeof next === 'string' && next ? next : null }
}

function sourceFile(value: unknown): UniworkSourceFile {
  const row = record(value)
  const parent = record(row.parent)
  const text = (field: unknown, max = 1024) =>
    typeof field === 'string' && field.length <= max ? field : ''
  const owner = isRecord(row.owner) ? row.owner : null
  return {
    id: str(row.id, 128),
    source: str(row.source, 64),
    parent: { kind: str(parent.kind, 64), id: str(parent.id, 128), title: text(parent.title) },
    name: str(row.name),
    mimeType: text(row.mime_type, 255),
    extension: text(row.extension, 32),
    sizeBytes:
      typeof row.size_bytes === 'number' &&
      Number.isSafeInteger(row.size_bytes) &&
      row.size_bytes >= 0
        ? row.size_bytes
        : 0,
    updatedAt: text(row.updated_at, 64),
    owner:
      owner && typeof owner.id === 'string' && owner.id && typeof owner.name === 'string'
        ? { id: owner.id, name: owner.name }
        : null,
    canOpenInApp: row.can_open_in_app === true,
    canSave: row.can_save === true,
    ...(text(row.document_id, 128) ? { documentId: text(row.document_id, 128) } : {}),
    ...(row.kind === 'page' ? { kind: 'page' as const } : {}),
    ...unitOf(row.unit),
  }
}

function unitOf(value: unknown): Pick<UniworkSourceFile, 'unit'> {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.name !== 'string') return {}
  return { unit: { id: value.id, name: value.name } }
}

/**
 * UNI-3045: `GET /workspaces/{ws}/documents/from-other-workspaces`, read the way the web reads it
 * (D elsewhere-schema.ts): lenient row by row, a source or a shape the app does not know is left
 * out, and a body that is not a list fails closed.
 */
export function parseOtherWorkspaces(raw: unknown, workspaceId: string): UniworkOtherPage {
  const body = record(raw)
  if (!Array.isArray(body.items)) bad()
  const next = body.next_cursor
  if (next !== null && next !== undefined && typeof next !== 'string') bad()
  const items = body.items.flatMap((value) => otherItem(record(value), workspaceId) ?? [])
  return {
    items,
    nextCursor: typeof next === 'string' && next ? next : null,
    searchable: body.searchable === true,
  }
}

const OTHER_SOURCES: readonly UniworkOtherSource[] = ['chat', 'meeting', 'task', 'share']

function otherItem(row: Record<string, unknown>, workspaceId: string): UniworkOtherItem | null {
  const from = record(row.source)
  const source = OTHER_SOURCES.find((kind) => kind === from.kind)
  if (!source) return null
  const text = (field: unknown, max = 1024) =>
    typeof field === 'string' && field.length <= max ? field : ''
  const sent = isRecord(row.sent_by) ? row.sent_by : null
  const sentBy =
    sent && text(sent.id, 128) ? { id: text(sent.id, 128), name: text(sent.name, 256) } : null
  const level = text(row.my_level, 32) || 'view'
  const facts = { source, title: text(from.title), sentBy, sentAt: text(row.sent_at, 64), level }
  if (row.kind === 'document') {
    const doc = isRecord(row.document) ? row.document : null
    const kind = doc ? kindOf(doc.kind) : null
    if (!doc || !kind) return null
    // the list's level is the one that stands: it is what this way here grants
    return {
      kind: 'document',
      document: summaryRow({ ...doc, my_level: level }, workspaceId, kind),
      facts,
    }
  }
  // a file is served by the source routes of a chat or a task only
  const fileId = text(row.source_file_id, 128)
  // an id the download route does not take would show a row that only fails
  if (row.kind !== 'file' || (source !== 'chat' && source !== 'task')) return null
  if (!new RegExp(`^${source}:[A-Za-z0-9_-]{1,64}$`).test(fileId)) return null
  const file = sourceFile({
    id: fileId,
    source,
    parent: { kind: source === 'chat' ? 'chat_channel' : 'task', id: from.id, title: facts.title },
    name: row.name,
    mime_type: row.mime_type,
    extension: row.extension,
    size_bytes: row.size_bytes,
    updated_at: row.sent_at,
    owner: sentBy,
    can_open_in_app: row.can_open_in_app,
    can_save: row.can_save,
  })
  return { kind: 'file', file, facts }
}

export function parseUpload(raw: unknown): UploadReceipt {
  const body = record(raw)
  return {
    uploadId: str(body.upload_id, 128),
    checksumSha256: checksum(body.checksum_sha256),
    sizeBytes: nonNegInt(body.size_bytes),
    claimExpiresAt: str(body.claim_expires_at, 64),
  }
}

/** BIGUP-A1: one presigned part PUT the client sends directly to the storage */
export interface UploadSessionPartUrl {
  partNumber: number
  /** the server's method for the URL; always PUT today */
  method: string
  url: string
  /** headers the PUT must carry (empty with plain S3) */
  headers: Record<string, string>
  expiresAt: string
}

/** BIGUP-A1: one part the storage already holds (the server's ListParts view) */
export interface UploadSessionCompletedPart {
  partNumber: number
  etag: string
  size: number
}

/** BIGUP-A1: what the session is doing right now */
export type UploadSessionStatus = 'open' | 'validating' | 'completed'

/**
 * BIGUP-A1: the create/GET answer of an upload session. `status` and `parts`
 * are optional on the wire (the create answer carries neither): `status` is
 * absent until the first GET, and `parts` is present only while the session is
 * `open` - once the server validates the assembled object there is nothing
 * left to PUT. `parts` and `completedParts` are always arrays here, so callers
 * never branch on an absent field.
 */
export interface UploadSessionState {
  sessionId: string
  status: UploadSessionStatus | null
  partSize: number
  totalParts: number
  completedParts: UploadSessionCompletedPart[]
  parts: UploadSessionPartUrl[]
  expiresAt: string
}

/** one `{part_number, url, headers, expires_at}` row of the session answer */
function partUrl(value: unknown): UploadSessionPartUrl {
  const row = record(value)
  const headers = record(row.headers ?? {})
  const out: Record<string, string> = {}
  for (const [name, header] of Object.entries(headers)) {
    if (typeof header === 'string') out[name] = header
  }
  return {
    partNumber: nonNegInt(row.part_number),
    method: typeof row.method === 'string' && row.method ? row.method : 'PUT',
    url: str(row.url, 4096),
    headers: out,
    expiresAt: str(row.expires_at, 64),
  }
}

function completedPart(value: unknown): UploadSessionCompletedPart {
  const row = record(value)
  return {
    partNumber: nonNegInt(row.part_number),
    etag: str(row.etag, 256),
    size: nonNegInt(row.size ?? 0),
  }
}

function sessionStatus(value: unknown): UploadSessionStatus | null {
  if (value === undefined || value === null || value === '') return null
  if (value === 'open' || value === 'validating' || value === 'completed') return value
  bad()
}

export function parseUploadSession(raw: unknown): UploadSessionState {
  const body = record(raw)
  const parts = body.parts
  if (parts !== undefined && parts !== null && !Array.isArray(parts)) bad()
  const completed = body.completed_parts
  if (completed !== undefined && completed !== null && !Array.isArray(completed)) bad()
  return {
    sessionId: str(body.session_id, 128),
    status: sessionStatus(body.status),
    partSize: nonNegInt(body.part_size),
    totalParts: nonNegInt(body.total_parts),
    completedParts: (completed ?? []).map(completedPart),
    parts: (parts ?? []).map(partUrl),
    expiresAt: str(body.expires_at, 64),
  }
}

/**
 * BIGUP-A1: the `complete` answer, by the route family that opened the
 * session. The workspace route answers the created document (the
 * `POST .../documents/files` shape); the document route answers the staged
 * upload the existing `versions/commit` claims. The two are told apart by the
 * body itself (`upload_id` vs `document`), so the caller cannot mis-read one
 * as the other.
 */
export type UploadSessionComplete =
  { kind: 'document'; document: UniworkDocSummary } | { kind: 'upload'; upload: UploadReceipt }

export function parseUploadSessionComplete(raw: unknown): UploadSessionComplete {
  const body = record(raw)
  if (body.upload_id !== undefined) return { kind: 'upload', upload: parseUpload(raw) }
  return { kind: 'document', document: parseDocumentSummary(raw) }
}

export function parseCommit(raw: unknown): CommitReceipt {
  const body = record(raw)
  const doc = record(body.document)
  const version = record(body.version)
  const sum = version.checksum_sha256
  return {
    documentId: str(doc.id, 128),
    revision: revision(doc.revision),
    versionId: str(version.id, 128),
    version: nonNegInt(version.version_no ?? version.version),
    checksumSha256: sum === undefined || sum === null ? null : checksum(sum),
  }
}

/** the receipt of a looked-up commit that already committed (G5-07) */
export interface CommitLookupReceipt {
  versionId: string
  version: number
  /** decimal string, never a JS number */
  revision: string
}

/** what became of a commit intent (G5-07); `unknown` never carries a receipt */
export type CommitLookup =
  | { outcome: 'committed'; receipt: CommitLookupReceipt }
  | { outcome: 'in_flight' }
  | { outcome: 'not_committed' }
  | { outcome: 'unknown' }

/**
 * The commit-intent lookup body (GET .../versions/commit). `committed` needs
 * the produced version id, version number and the document revision as a
 * decimal string (bigint-safe); `unknown` is only ever carried by the 410
 * envelope, never a 200 body, so on a 200 it is malformed. Anything else is
 * `malformed_response`.
 */
export function parseCommitLookup(raw: unknown): CommitLookup {
  const body = record(raw)
  const outcome = body.outcome
  if (outcome === 'committed') {
    return {
      outcome,
      receipt: {
        versionId: str(body.version_id, 128),
        version: nonNegInt(body.version),
        revision: revision(body.revision),
      },
    }
  }
  if (outcome === 'in_flight' || outcome === 'not_committed') return { outcome }
  bad()
}

function isTimestamp(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 64 &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    !Number.isNaN(Date.parse(value))
  )
}

/**
 * The launch exchange receipt. The download path must be exactly the
 * first-party route for this document (plus `?version=N` for a historical
 * version): a storage URL or any other path is refused.
 */
export function parseExchange(raw: unknown): LaunchDescriptor {
  const body = record(raw)
  const doc = record(body.document)
  if (doc.kind !== 'file') bad()
  if (doc.operation !== 'view' && doc.operation !== 'edit') bad()
  for (const key of ['contract_version', 'protocol_version']) {
    if (doc[key] !== undefined && typeof doc[key] !== 'string') bad()
  }
  if (!isTimestamp(body.redeemed_at)) bad()
  const descriptor: LaunchDescriptor = {
    receiptId: str(body.receipt_id, 128),
    redeemedAt: body.redeemed_at,
    id: str(doc.id, 128),
    organizationId: str(doc.organization_id, 128),
    workspaceId: str(doc.workspace_id, 128),
    title: str(doc.title, 512),
    operation: doc.operation,
    version: nonNegInt(doc.version),
    revision: revision(doc.revision),
    downloadPath: str(doc.download_path, 512),
  }
  // the ticket may name a comment (contract §2.9); a malformed one is ignored
  // (the server drops it silently), a well-formed one reaches the editor reveal
  const commentId = body.comment_id
  if (commentId !== undefined && commentId !== null) {
    if (typeof commentId === 'string' && commentId.length > 0 && commentId.length <= 128) {
      descriptor.commentId = commentId
    }
  }
  const current = `/api/v1/documents/${encodeURIComponent(descriptor.id)}/download`
  const expected = descriptor.version > 0 ? `${current}?version=${descriptor.version}` : current
  if (descriptor.downloadPath !== expected) bad()
  return descriptor
}

function optTimestamp(value: unknown): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string' || !isTimestamp(value)) return null
  return value
}

function optId(value: unknown, max = 128): string | null {
  if (value === undefined || value === null || value === '') return null
  return typeof value === 'string' && value.length <= max ? value : null
}

/**
 * The properties of one document. Lenient where the field is optional on the
 * server: a missing id/time/version becomes null (the renderer prints "—"),
 * while a malformed core (id, workspace, title) still fails closed.
 */
export function parseProperties(raw: unknown): DocumentProperties {
  const doc = record(record(raw).document)
  const version = doc.current_version
  return {
    id: str(doc.id, 128),
    workspaceId: str(doc.workspace_id, 128),
    title: str(doc.title),
    ownerId: optId(doc.owner_id),
    ownerKind: optId(doc.owner_kind, 32),
    shelvedAt: optTimestamp(doc.shelved_at),
    adminScope: doc.admin_scope === true,
    archivedAt: optTimestamp(doc.archived_at),
    createdById: optId(doc.created_by),
    createdByKind: optId(doc.created_by_kind, 16),
    createdAt: optTimestamp(doc.created_at),
    updatedById: optId(doc.updated_by),
    updatedByKind: optId(doc.updated_by_kind, 16),
    updatedAt: optTimestamp(doc.updated_at),
    myLevel: optId(doc.my_level, 16),
    currentVersion:
      typeof version === 'number' && Number.isSafeInteger(version) && version >= 0 ? version : null,
  }
}

/**
 * GET /workspaces/{ws}/documents/shared-with-me (a list page like `documents`).
 * Files only unless `includePages` (UNI-1953: the Documents home lists a shared
 * UniNote too).
 */
export function parseSharedWithMe(
  raw: unknown,
  workspaceId: string,
  includePages = false,
): DocumentListResult {
  const body = record(raw)
  if (!Array.isArray(body.documents)) bad()
  const next = body.next_cursor
  if (next !== null && next !== undefined && typeof next !== 'string') bad()
  const documents: UniworkDocSummary[] = []
  for (const value of body.documents) {
    const row = record(value)
    // "shared with me" is the library: files; the Documents home asks for its pages and folders
    // too, as the web lists them
    if ((row.kind === 'page' || row.kind === 'folder') && includePages) {
      documents.push(summaryRow(row, workspaceId, row.kind))
      continue
    }
    if (row.kind !== 'file') continue
    documents.push(summaryRow(row, workspaceId, 'file'))
  }
  return { documents, nextCursor: typeof next === 'string' && next ? next : null }
}

/**
 * GET /workspaces/{ws}/me -> the caller's effective role. `role` is the only
 * field the S17 row needs; a malformed body fails closed, but a body that
 * simply omits the role (an older server) yields null rather than an error.
 */
export function parseMembershipRole(raw: unknown): string | null {
  const membership = record(raw).membership
  if (!isRecord(membership)) return null
  const role = membership.role
  return typeof role === 'string' && role.length > 0 ? role : null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export interface OrgMemberName {
  userId: string
  displayName: string
}

/** one page of GET /orgs/{slug}/members: rows plus D's opaque next cursor */
export interface OrgMemberPage {
  members: OrgMemberName[]
  /** `next_cursor`; null on the last page */
  nextCursor: string | null
}

/**
 * GET /orgs/{slug}/members -> one page of id + display name rows for the
 * properties panel, with the opaque cursor of the next page (null at the end).
 * A row without a usable id or name is skipped rather than failing the panel.
 */
export function parseOrgMembers(raw: unknown): OrgMemberPage {
  const body = record(raw)
  if (!Array.isArray(body.members)) bad()
  const next = body.next_cursor
  if (next !== null && next !== undefined && typeof next !== 'string') bad()
  const members: OrgMemberName[] = []
  for (const value of body.members) {
    if (!isRecord(value)) continue
    const userId = value.user_id
    const displayName = value.display_name
    if (typeof userId !== 'string' || !userId || typeof displayName !== 'string') continue
    if (displayName.length === 0) continue
    members.push({ userId, displayName })
  }
  return { members, nextCursor: typeof next === 'string' && next ? next : null }
}

/**
 * `POST .../documents/files[/blank]`, `PATCH /documents/{id}` and the FD-11
 * folder/move routes answer with a full `DocumentSDO`. The library row only
 * needs the summary fields plus the S18 action flags, so this reads exactly
 * that and fails closed on a malformed core (id, title, revision, workspace).
 * FD-11 adds the entry's kind and where it sits, when the answer carries them.
 */
export function parseDocumentSummary(raw: unknown): UniworkDocSummary {
  const doc = record(record(raw).document)
  const title = str(doc.title)
  const workspaceId = str(doc.workspace_id, 128)
  const kind = kindOf(doc.kind)
  return {
    id: str(doc.id, 128),
    workspaceId,
    title,
    // a folder has no document format, whatever its name ends in
    format: kind === 'folder' ? null : formatOf(doc, title),
    updatedAt: typeof doc.updated_at === 'string' ? doc.updated_at.slice(0, 64) : '',
    ...actionFlags(
      typeof doc.my_level === 'string' ? doc.my_level : null,
      typeof doc.archived_at === 'string' ? doc.archived_at : null,
    ),
    ...(kind ? { kind } : {}),
    ...(doc.parent_id === undefined ? {} : { parentId: parentIdOf(doc.parent_id) }),
    ...(systemKindOf(doc.system_kind) ? { systemKind: 'my_folder' as const } : {}),
    ...isEmptyOf(doc.is_empty),
  }
}

/**
 * `GET /workspaces/{ws}/documents/tree?folders_only=true` -> the folder tree,
 * root nodes first. Every node is a folder (the route asks for folders only),
 * `children` is always present (empty at a leaf), and a node past the server's
 * own depth cap (20) fails closed rather than recursing for ever.
 */
const MAX_TREE_DEPTH = 20

function folderNode(value: unknown, depth: number): UniworkFolderNode {
  if (depth > MAX_TREE_DEPTH) bad()
  const node = record(value)
  if (node.kind !== 'folder') bad()
  const children = node.children
  if (!Array.isArray(children)) bad()
  const position = node.position
  if (typeof position !== 'number' || !Number.isFinite(position)) bad()
  return {
    id: str(node.id, 128),
    parentId: parentIdOf(node.parent_id),
    title: str(node.title),
    position,
    children: children.map((child) => folderNode(child, depth + 1)),
    ...(systemKindOf(node.system_kind) ? { systemKind: 'my_folder' as const } : {}),
    ...isEmptyOf(node.is_empty),
  }
}

export function parseFolderTree(raw: unknown): UniworkFolderNode[] {
  const body = record(raw)
  if (!Array.isArray(body.documents)) bad()
  return body.documents.map((value) => folderNode(value, 1))
}

/**
 * UNI-2066: `GET /documents/{id}/archive-impact`, read like the web's schema. A subtree past the
 * cap (`too_large`) has no counts; otherwise `folders` and `documents` must be real non-negative
 * integers or the answer is malformed (never counts guessed). `relocated_count` only words one
 * sentence, so an absent or unreadable value reads as 0 instead of failing the impact.
 */
export function parseArchiveImpact(raw: unknown): UniworkArchiveImpact {
  const body = record(raw)
  if (body.too_large === true) return { tooLarge: true }
  const count = (value: unknown): number | null =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
  const folders = count(body.folders)
  const documents = count(body.documents)
  if (folders === null || documents === null) bad()
  return {
    tooLarge: false,
    folders,
    documents,
    relocatedCount: count(body.relocated_count) ?? 0,
  }
}

/**
 * The revision a full `DocumentSDO` answer carries (create/rename): the value
 * the rename produced, which keys the feed-echo suppression (R1-6).
 */
export function documentRevisionOf(raw: unknown): string {
  return revision(record(record(raw).document).revision)
}

/** the new title a rename answered with, or null when the server sent none */
export function parseRenamedTitle(raw: unknown): string | null {
  const doc = record(record(raw).document)
  const title = doc.title
  return typeof title === 'string' && title.length > 0 && title.length <= 512 ? title : null
}

/**
 * UNI-1961 (ARCHIVE-01): the shelved pair and `admin_scope` a list row may
 * carry. Lenient: an odd value drops the field, never the row (a null
 * `shelved_by` is the system, so it stays absent too).
 */
function shelvedFieldsOf(
  row: Record<string, unknown>,
): Pick<UniworkDocSummary, 'shelvedAt' | 'shelvedById' | 'adminScope'> {
  const at = row.shelved_at
  const by = optId(row.shelved_by)
  return {
    ...(typeof at === 'string' && at.length > 0 && at.length <= 64 ? { shelvedAt: at } : {}),
    ...(by ? { shelvedById: by } : {}),
    ...(row.admin_scope === true ? { adminScope: true } : {}),
  }
}

/** a short non-empty string, or null (the lenient twin of `str`) */
function optText(value: unknown, max: number): string | null {
  return typeof value === 'string' && value.length > 0 && value.length <= max ? value : null
}

/**
 * UNI-2047 / UNI-2275 R1-1: `updated_by_user.avatar_url` is fetched in the main
 * process without an auth header and handed to the renderer as a `data:` URL;
 * only an absolute `https:` URL (without credentials) is kept.
 */
function avatarUrlOf(value: unknown): string | null {
  const text = optText(value, 2048)
  if (!text) return null
  try {
    const url = new URL(text)
    return url.protocol === 'https:' && !url.username && !url.password ? text : null
  } catch {
    return null
  }
}

/** `updated_by_user{name, avatar_url}`; null (outside the org / not a person) or an odd block is absent */
function updatedByUserOf(value: unknown): UniworkDocSummary['updatedByUser'] {
  if (!isRecord(value)) return undefined
  const name = optText(value.name, 256)
  if (!name) return undefined
  const avatarUrl = avatarUrlOf(value.avatar_url)
  return { name, ...(avatarUrl ? { avatarUrl } : {}) }
}

/** `last_activity{kind, at}` of a recent row */
function lastActivityOf(value: unknown): UniworkDocSummary['lastActivity'] {
  if (!isRecord(value)) return undefined
  const kind = value.kind
  const at = optTimestamp(value.at)
  if ((kind !== 'opened' && kind !== 'edited' && kind !== 'commented') || !at) return undefined
  return { kind, at }
}

/**
 * `shared{by, by_kind, by_name, at}` of a shared-with-me row. `at` is the only
 * member the block cannot do without; an odd `by`/`by_kind`/`by_name` (a null
 * name is an outsider) drops just that member.
 */
function sharedOf(value: unknown): UniworkDocSummary['shared'] {
  if (!isRecord(value)) return undefined
  const at = optTimestamp(value.at)
  if (!at) return undefined
  const byId = optId(value.by)
  const byKind = optText(value.by_kind, 32)
  const byName = optText(value.by_name, 256)
  return {
    ...(byId ? { byId } : {}),
    ...(byKind ? { byKind } : {}),
    ...(byName ? { byName } : {}),
    at,
  }
}

/** `share_summary{people, workspaces, links, latest_at}`: the three counts or nothing */
function shareSummaryOf(value: unknown): UniworkDocSummary['shareSummary'] {
  if (!isRecord(value)) return undefined
  const people = shareCountOf(value.people)
  const workspaces = shareCountOf(value.workspaces)
  const links = shareCountOf(value.links)
  if (people === null || workspaces === null || links === null) return undefined
  const latestAt = optTimestamp(value.latest_at)
  return { people, workspaces, links, ...(latestAt ? { latestAt } : {}) }
}

/**
 * UNI-2047: the optional doclist fields of a list row (trash pair, owner,
 * last editor, recent activity, sharer, share summary, star time). Each is read
 * on its own: an odd value leaves just that key absent, never the row.
 */
function doclistFieldsOf(
  row: Record<string, unknown>,
): Pick<
  UniworkDocSummary,
  | 'archivedAt'
  | 'archivedById'
  | 'purgeAfter'
  | 'isOwner'
  | 'updatedByUser'
  | 'lastActivity'
  | 'shared'
  | 'shareSummary'
  | 'favoritedAt'
  | 'ownerKind'
> {
  const archivedAt = optTimestamp(row.archived_at)
  const archivedById = optId(row.archived_by)
  const purgeAfter = optTimestamp(row.purge_after)
  const updatedByUser = updatedByUserOf(row.updated_by_user)
  const lastActivity = lastActivityOf(row.last_activity)
  const shared = sharedOf(row.shared)
  const shareSummary = shareSummaryOf(row.share_summary)
  const favoritedAt = optTimestamp(row.favorited_at)
  const ownerKind = optId(row.owner_kind, 64)
  return {
    ...(archivedAt ? { archivedAt } : {}),
    ...(archivedById ? { archivedById } : {}),
    ...(purgeAfter ? { purgeAfter } : {}),
    ...(typeof row.is_owner === 'boolean' ? { isOwner: row.is_owner } : {}),
    ...(updatedByUser ? { updatedByUser } : {}),
    ...(lastActivity ? { lastActivity } : {}),
    ...(shared ? { shared } : {}),
    ...(shareSummary ? { shareSummary } : {}),
    ...(favoritedAt ? { favoritedAt } : {}),
    ...(ownerKind ? { ownerKind } : {}),
  }
}

/**
 * UNI-1961: what the kind-agnostic manage gate needs from `GET /documents/{id}`
 * - a folder or page has no `file` block, so `parseDetail` cannot serve it.
 */
export interface DocumentManageRef {
  id: string
  kind: UniworkEntryKind
  myLevel: string | null
  adminScope: boolean
  /** `archived_at`: present while the document sits in the trash (the purge gate reads it) */
  archivedAt: string | null
  /** the workspace the document sits in ('' when the answer did not name it) */
  workspaceId: string
}

export function parseDocumentManageRef(raw: unknown): DocumentManageRef {
  const env = record(raw)
  const doc = record(env.document)
  const kind = kindOf(doc.kind)
  if (!kind) bad()
  const myLevel = doc.my_level ?? env.my_level
  if (myLevel !== undefined && myLevel !== null && typeof myLevel !== 'string') bad()
  return {
    id: str(doc.id, 128),
    kind,
    myLevel: typeof myLevel === 'string' && myLevel.length > 0 ? myLevel : null,
    adminScope: doc.admin_scope === true || env.admin_scope === true,
    archivedAt: typeof doc.archived_at === 'string' && doc.archived_at ? doc.archived_at : null,
    workspaceId:
      typeof doc.workspace_id === 'string' && doc.workspace_id.length <= 128
        ? doc.workspace_id
        : '',
  }
}

/**
 * UNI-1961: the `{document, batch_id, affected}` answer of shelve/unshelve.
 * The document fails closed like any summary; `affected` is lenient (an odd
 * list reads as empty, an odd entry is dropped).
 */
export function parseDocumentShelveResult(raw: unknown): UniworkDocShelveResult {
  const document = parseDocumentSummary(raw)
  const affected = record(raw).affected
  return {
    document,
    affected: Array.isArray(affected)
      ? affected.filter(
          (value): value is string =>
            typeof value === 'string' && value.length > 0 && value.length <= 128,
        )
      : [],
  }
}
