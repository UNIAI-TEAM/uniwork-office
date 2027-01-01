// The "…" menu of a Documents row, built once for every screen on the shared
// rules (Rules board §3): same names, same order, items the person has no
// right to leave the menu, the delete entry comes last, red, and asks first.
// Phase 1 lists only what the app can do today plus Copy link and Details; an
// action the host cannot run has no entry, so the menu never shows a dead item.
import type { StringKey } from '../locale'
import type { FolderMenuItem } from '../uniwork-folders/FolderMenu'
import { canManageShelved, type DocumentsHomeDoc } from '../uniwork-home/documents-home-model'
import { versionsEntryAllowed } from '../uniwork-doc-history/version-history-model'
import { canOfferAccessLog } from '../uniwork-doc-history/access-log-model'
import type { DocListScreen } from './columns'
import { canShareRow } from './share-gate'

export type RowMenuActionId =
  | 'open'
  | 'offline'
  | 'share'
  | 'share-contents'
  | 'copy-link'
  | 'star'
  | 'unstar'
  | 'new-subfolder'
  | 'rename'
  | 'move'
  | 'duplicate'
  | 'shelve'
  | 'unshelve'
  | 'trash'
  | 'restore'
  | 'purge'
  | 'download'
  | 'versions'
  | 'logs'
  | 'details'

export interface RowMenuItem extends FolderMenuItem {
  id: RowMenuActionId
  /** entries of one group sit together; a divider is drawn between groups */
  group: number
  /** the destructive entry: danger colors */
  danger?: true
  /** selecting it opens a confirm dialog first (the host owns the dialog) */
  confirm?: true
}

export interface RowMenuInput {
  screen: DocListScreen
  doc: DocumentsHomeDoc
  /** what the host can run on this row; an id left out has no entry */
  run: Partial<Record<RowMenuActionId, () => void>>
  /** label of the offline toggle for this row (the app's own entry); null = no entry */
  offlineLabel: string | null
  label: (key: StringKey) => string
  /**
   * UNI-2066: may the person create inside this folder row (a workspace folder takes every
   * human member, whatever the level); absent = the edit level, as rename and move read it.
   */
  canCreateInside?: boolean
}

/**
 * UNI-2068: a row the bulk Download can take: a file, in the live list or on the shelf (the
 * trash and a trashed row keep nothing to download). Pages and folders have no file.
 */
export function rowCanDownload(screen: DocListScreen, doc: DocumentsHomeDoc): boolean {
  return screen !== 'trash' && doc.archived !== true && doc.kind === 'file'
}

/**
 * UNI-2078: a row the plain copy can take: a live file the person can edit (an unknown level has
 * no entry), not in the trash or the shelf, and not owned by another module (a work product copies
 * only through its owning screen).
 */
export function rowCanCopy(doc: DocumentsHomeDoc): boolean {
  return (
    doc.kind === 'file' &&
    doc.canEdit === true &&
    // the server makes a copy in the source's workspace, for its members (UNI-3045)
    !doc.noSeat &&
    !doc.ownerKind &&
    !doc.shelvedAt &&
    doc.archived !== true
  )
}

/**
 * UNI-2078: a trashed row Delete forever can take: manage or `admin_scope`, the web's
 * canManageTrashed (decision Q4). Restore keeps its own, narrower gate (`canManage`).
 */
export function rowCanPurge(doc: DocumentsHomeDoc): boolean {
  return doc.canManage === true || doc.adminScope === true
}

// groups of the live screens: open | link | edit | keep (and the delete entry)
const OPEN = 0
const LINK = 1
const EDIT = 2
const KEEP = 3

// as the web: what My Folder never offers
const MY_FOLDER_HIDES: readonly RowMenuActionId[] = [
  'copy-link',
  'rename',
  'move',
  'shelve',
  'trash',
]

/** the entries of one row's menu, in the shared order */
export function buildRowMenu(input: RowMenuInput): RowMenuItem[] {
  const items = rowMenuItems(input)
  return input.doc.systemKind === 'my_folder'
    ? items.filter((item) => !MY_FOLDER_HIDES.includes(item.id))
    : items
}

function rowMenuItems({
  screen,
  doc,
  run,
  offlineLabel,
  label,
  canCreateInside,
}: RowMenuInput): RowMenuItem[] {
  const items: RowMenuItem[] = []
  const add = (
    id: RowMenuActionId,
    text: string,
    group: number,
    flags?: { danger?: true; confirm?: true },
  ) => {
    const onSelect = run[id]
    if (onSelect) items.push({ id, label: text, group, onSelect, ...flags })
  }

  // a trashed row is the trash row wherever it is listed (a search hit)
  if (screen === 'trash' || doc.archived === true) {
    if (doc.canManage === true) add('restore', label('dlActRestore'), OPEN)
    // as the web: a folder has no details
    if (doc.kind !== 'folder') add('details', label('dlActDetails'), OPEN)
    // Xóa vĩnh viễn (UNI-2078): its own group after a divider, red, and it asks first
    if (rowCanPurge(doc)) add('purge', label('dlActPurge'), KEEP, { danger: true, confirm: true })
    return items
  }

  if (screen === 'shelved') {
    if (doc.kind !== 'folder') add('open', label('dlActOpen'), OPEN)
    if (rowCanDownload(screen, doc)) add('download', label('dlActDownload'), OPEN)
    // Lịch sử phiên bản (UNI-2077): a shelved document keeps its history readable
    if (versionsEntryAllowed(doc)) add('versions', label('vhsMenuEntry'), OPEN)
    if (canManageShelved(doc)) {
      add('unshelve', label('dlActUnshelve'), OPEN)
      add('trash', label('dlActTrash'), KEEP, { danger: true, confirm: true })
    }
    return items
  }

  // a shelved search hit is read-only: the server refuses its rename / move (409 document_shelved)
  const shelved = Boolean(doc.shelvedAt)
  add('open', label('dlActOpen'), OPEN)
  // a page and a folder have no file to keep offline
  if (offlineLabel && doc.kind === 'file' && !shelved) add('offline', offlineLabel, OPEN)
  // Lịch sử phiên bản (UNI-2077): every reader of a file or page, like the web's menu (no folder)
  if (versionsEntryAllowed(doc)) add('versions', label('vhsMenuEntry'), OPEN)
  // Chia sẻ (UNI-2047 SD-C): any reader opens the dialog, the gate keeps folders, other modules'
  // documents, trashed rows and My Folder out; it sits just before Sao chép link like the web's
  if (canShareRow(doc)) add('share', label('dlActShare'), LINK)
  // Chia sẻ các tài liệu bên trong… (UNI-2244): every reader of a live folder; the server skips
  // what the person cannot manage, so no level gate here (the web's folder row menu)
  if (doc.kind === 'folder' && !shelved) {
    add('share-contents', label('shrFcMenu'), LINK)
  }
  if (doc.kind !== 'folder') add('copy-link', label('dlActCopyLink'), LINK)
  // Tải xuống (UNI-2068): the bulk bar reads this entry for its gate; a host that gives the row
  // menu no handler leaves the visible menu as it was
  if (rowCanDownload(screen, doc)) add('download', label('dlActDownload'), LINK)
  // Nhật ký truy cập (UNI-2077): managers only, never another module's, trashed or shelved row
  if (canOfferAccessLog(doc)) add('logs', label('algMenu'), LINK)
  // Gắn sao / Bỏ gắn sao (UNI-2047 B6): only the Starred list carries the star time, so a row that
  // has one offers Bỏ gắn sao and any other row Gắn sao (idempotent on the server); a viewer may star
  if (doc.favoritedAt) add('unstar', label('dlActUnstar'), EDIT)
  else add('star', label('dlActStar'), EDIT)
  // a folder takes new content by its own rule, wider than rename / move (UNI-2066)
  if (doc.kind === 'folder' && !shelved && (canCreateInside ?? doc.canEdit === true)) {
    add('new-subfolder', label('ufNewSubfolder'), EDIT)
  }
  if (doc.canEdit !== false && !shelved) {
    if (doc.canEdit === true) add('rename', label('dlActRename'), EDIT)
    // the picker lists the folders of the row's workspace, which takes a member to read
    if (!doc.noSeat) add('move', label('dlActMove'), EDIT)
    // Tạo bản sao (UNI-2078): a live file the person edits and no other module owns, like the web's
    // row menu (file + known level + no owner_kind); the server refuses a page, a folder and an
    // owned document by name, so they never see the entry
    if (rowCanCopy(doc)) add('duplicate', label('dlActDuplicate'), EDIT)
  }
  if (doc.canManage === true) {
    // folder shelve is a residual of the app (files and pages only)
    if ((doc.kind === 'file' || doc.kind === 'page') && !shelved) {
      add('shelve', label('dlActShelve'), KEEP)
    }
    add('trash', label('dlActTrash'), KEEP, { danger: true, confirm: true })
  }
  return items
}
