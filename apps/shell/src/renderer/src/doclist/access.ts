// What the Truy cập column says about a document, as pure functions of the
// summary fields every list row carries (visibility, share_scope, my_level,
// is_owner).
import type { DocListKey, DocListT } from './text'

export type AccessLevel = 'view' | 'comment' | 'edit' | 'manage'

/** the server's `share_scope`, as the main process parses it (UniworkDocShareScope) */
export interface ShareScopeInput {
  homeWorkspace: boolean
  /** live direct grants to people */
  users: number
  /** live direct grants to other workspaces */
  workspaces: number
  organization: boolean
  publicLink: boolean
}

export interface AccessInput {
  visibility?: 'private' | 'workspace' | 'restricted' | null
  shareScope?: ShareScopeInput | null
  /** from the server; absent reads as false, so the level line shows */
  isOwner?: boolean | null
  myLevel?: string | null
  /** a workspace administrator arrives with no level and administers the row */
  adminScope?: boolean | null
}

/** one part of "Ai thấy"; the first one gives the cell its icon */
export type AccessKind =
  'organization' | 'workspace' | 'workspaces' | 'people' | 'link' | 'shared' | 'restricted'

interface AccessPart {
  kind: AccessKind
  key: DocListKey
  count?: number
}

const counted = (kind: AccessKind, one: DocListKey, other: DocListKey, count: number) => ({
  kind,
  key: count === 1 ? one : other,
  count,
})

/**
 * Everybody who sees the document, widest first. The whole organization covers the
 * workspaces and the people; a public link is always said, and last. A known scope with no
 * part is private. Without a scope the client does not know who else sees it: the workspace
 * `visibility` names, or the app's own `private`, else Được chia sẻ (the web's docWhoSees).
 */
function accessParts(doc: Pick<AccessInput, 'visibility' | 'shareScope'>): AccessPart[] {
  const s = doc.shareScope
  if (!s) {
    if (doc.visibility === 'workspace') return [{ kind: 'workspace', key: 'dlAccessWorkspace' }]
    return doc.visibility === 'private'
      ? [{ kind: 'restricted', key: 'dlAccessRestricted' }]
      : [{ kind: 'shared', key: 'dlAccessShared' }]
  }
  const parts: AccessPart[] = []
  if (s.organization) {
    parts.push({ kind: 'organization', key: 'dlAccessOrganization' })
  } else {
    const home = doc.visibility === 'workspace' || s.homeWorkspace
    if (home) parts.push({ kind: 'workspace', key: 'dlAccessWorkspace' })
    if (s.workspaces > 0) {
      parts.push(
        home
          ? counted(
              'workspaces',
              'dlAccessOtherWorkspacesOne',
              'dlAccessOtherWorkspacesOther',
              s.workspaces,
            )
          : counted('workspaces', 'dlAccessWorkspacesOne', 'dlAccessWorkspacesOther', s.workspaces),
      )
    }
    if (s.users > 0) {
      parts.push(counted('people', 'dlAccessPeopleOne', 'dlAccessPeopleOther', s.users))
    }
  }
  if (s.publicLink) parts.push({ kind: 'link', key: 'dlAccessPublicLink' })
  return parts.length > 0 ? parts : [{ kind: 'restricted', key: 'dlAccessRestricted' }]
}

/**
 * The default of a workspace document: its home workspace and nobody else, or, with no known
 * scope, a workspace visibility. A narrow row leaves this one unsaid (the web's
 * isPlainHomeWorkspaceScope).
 */
export function isPlainHomeWorkspace(doc: Pick<AccessInput, 'visibility' | 'shareScope'>): boolean {
  const s = doc.shareScope
  if (!s) return doc.visibility === 'workspace'
  return s.homeWorkspace && !s.users && !s.workspaces && !s.organization && !s.publicLink
}

/** the "Ai thấy" cell: its icon's kind and its whole text */
export function accessLabel(
  doc: Pick<AccessInput, 'visibility' | 'shareScope'>,
  t: DocListT,
  locale?: string,
): { kind: AccessKind; text: string } {
  const parts = accessParts(doc)
  const text = parts
    .map((part) => t(part.key, part.count === undefined ? undefined : { count: part.count }))
    .join(', ')
  return { kind: parts[0]!.kind, text: text.charAt(0).toLocaleUpperCase(locale) + text.slice(1) }
}

/**
 * The viewer's level for the "Bạn: …" line. A server level this client does
 * not list reads as no line; an administrator with no level reads as manage.
 */
export function accessLevel(
  myLevel: string | null | undefined,
  adminScope?: boolean | null,
): AccessLevel | null {
  switch (myLevel) {
    case 'view':
    case 'comment':
    case 'edit':
    case 'manage':
      return myLevel
    default:
      return !myLevel && adminScope === true ? 'manage' : null
  }
}

const LEVEL_KEY: Record<AccessLevel, DocListKey> = {
  view: 'dlLevelView',
  comment: 'dlLevelComment',
  edit: 'dlLevelEdit',
  manage: 'dlLevelManage',
}

/** the line under the pill: "Chủ sở hữu" for the owner, else "Bạn: Xem|Bình luận|Sửa|Quản lý"; null when neither is known */
export function levelLine(
  doc: Pick<AccessInput, 'isOwner' | 'myLevel' | 'adminScope'>,
  t: DocListT,
): string | null {
  if (doc.isOwner === true) return t('dlAccessOwner')
  const level = accessLevel(doc.myLevel, doc.adminScope)
  return level ? t('dlAccessYou', { level: t(LEVEL_KEY[level]) }) : null
}
