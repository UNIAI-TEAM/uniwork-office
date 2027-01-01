import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { DragEvent as ReactDragEvent } from 'react'
import { createPortal } from 'react-dom'
import type {
  DriveFile,
  UniworkDocErrorCode,
  UniworkDocSummary,
  UniworkFolderNode,
  UniworkResult,
  UniworkOtherSource,
  UniworkSourceFile,
  UniworkWorkspaceRef,
} from '../../../shared/home-api'
import type { WorkWebTarget } from '../../../shared/uniwork-work-api'
import { useI18n, type StringKey } from '../locale'
import {
  ActionToast,
  ArchiveConfirm,
  UploadDocDialog,
  type ActionOutcome,
  type DocTarget,
  type UploadProgress,
} from '../UniworkDocActions'
import {
  DOC_NAME_ERROR_KEYS,
  UNIWORK_ERROR_KEYS,
  checkDocName,
  errorActionOf,
  isDocNameError,
  isDocTitleTooLong,
  renameFormatOf,
  renameParts,
  uploadTooLargeTextOf,
  type DocNameError,
  type NewDocKind,
} from '../uniwork-docs-model'
import { DropOverlay } from '../uniwork-folder-upload/DropOverlay'
import { FolderUploadLayer } from '../uniwork-folder-upload/FolderUploadLayer'
import { ZipDownloadBar } from '../uniwork-zip-download/ZipDownloadBar'
import { runZipDownload, useZipDownloadBusy } from '../uniwork-zip-download/zip-download-store'
import { claimDrag } from '../drag-claim'
import { dragHasFiles, planDrop, type DroppedItem } from '../uniwork-folder-upload/drop'
import { UploadMenu } from '../uniwork-folder-upload/UploadMenu'
import { useFolderUpload } from '../uniwork-folder-upload/use-folder-upload'
import { useLibraryDrop } from '../uniwork-folder-upload/use-library-drop'
import { BrowserCrumbs } from '../uniwork-folders/BrowserCrumbs'
import { useOfflineToggle } from '../OfflineToggle'
import { FolderMenu, type FolderMenuItem } from '../uniwork-folders/FolderMenu'
import { FolderNameDialog } from '../uniwork-folders/FolderNameDialog'
import { UniworkFolderPicker } from '../uniwork-folders/UniworkFolderPicker'
import { FolderGlyph, MyFolderGlyph, UniworkFolderTree } from '../uniwork-folders/UniworkFolderTree'
import {
  MY_FOLDER_LABEL_KEY,
  ROOT_KEY,
  WORKSPACE_NODE_ID,
  buildFolderIndex,
  drawnUnderWorkspaceNode,
  entryTitleOf,
  expandKeysFor,
  expandParentAndAncestorsFor,
  folderEditActionsOffered,
  folderPath,
  isMyFolder,
  labelMyFolderPath,
  liveFallback,
  myFolderFirst,
  myFolderIdOf,
  shortPath,
  treeRowAccess,
  type FolderIndex,
  type PathPart,
  type TreeRow,
} from '../uniwork-folders/uniwork-folders-model'
import { useFolderActions } from '../uniwork-folders/use-folder-actions'
import { useFolderLevels } from '../uniwork-folders/use-folder-levels'
import { canCreateInsideFolder, type WorkspaceFolderCandidate } from '../uniwork-folders/ws-folder'
import {
  canPurgeDocuments,
  cancelUploadDocument,
  createDocument,
  createPage,
  downloadSource,
  loadFolderTree,
  onDocRenamed,
  onTreeChanged,
  onUploadProgress,
  openSource,
  pickUploadFile,
  renameDocument,
  restoreDocument,
  trashDocument,
  searchDocuments,
  uploadDocument,
} from '../uniwork-library-api'
import { writeOwner } from '../write-owner'
import { openNativePage } from '../uniwork-page-web'
import { publishUniworkNotice } from '../uniwork-notice-bus'
import { announce } from '../uniwork-live'
import { DOC_SHARE_CHANGED_EVENT } from '../uniwork-folders/first-save-share'
import { BulkShareDialog, type BulkShareDoc } from '../uniwork-share/BulkShareDialog'
import { AccessLogSheet } from '../uniwork-doc-history/AccessLogSheet'
import { getDocHistoryBridge } from '../uniwork-doc-history/bridge'
import { VersionHistorySheet } from '../uniwork-doc-history/VersionHistorySheet'
import {
  versionsEntryAllowed,
  type VersionHistoryTarget,
} from '../uniwork-doc-history/version-history-model'
import { ShareDialog } from '../uniwork-share/ShareDialog'
import {
  FolderContentsAccessDialog,
  type FolderContentsTarget,
} from '../uniwork-share/FolderContentsAccessDialog'
import { useFolderBatchEnd } from '../uniwork-share/use-folder-batch-end'
import {
  rowShareTarget,
  shareBridgeAvailable,
  type ShareDialogTarget,
} from '../uniwork-share/share-dialog-target'
import {
  onDocumentsIntent,
  openFolderInDocuments,
  type DocumentsIntent,
  type DocumentsShareSection,
} from '../documents-intent-bus'
import {
  canManageShelved,
  collectUpdatedByOptions,
  DEFAULT_DOCUMENTS_HOME_FILTERS,
  fetchDocumentsHomePage,
  fetchDocumentsHomeSources,
  fetchStarred,
  fetchOtherStars,
  folderCardsUnderTypePick,
  getDocumentsHomeNavEntry,
  type DocumentsHomeNavEntry,
  docMatchesQuery,
  docMatchesUpdated,
  hasActiveFilters,
  MAX_AUTO_SEARCH_PAGES,
  moveStartFolder,
  rowsUnderTypePick,
  sourceAuthorsOf,
  sourceMatchesFilters,
  splitAndSortItems,
  toUniworkListFilters,
  TYPE_PICK_HIDES_FOLDERS,
  visibleDocumentsHomeNavEntries,
  type DocumentsHomeApiAdapter,
  type DocumentsHomeDoc,
  seatRecentDoc,
  type DocumentsHomeSubViewId,
  type DocumentsHomeTableRow,
  type UpdatedByOption,
  type DocumentsHomeOtherEntry,
} from './documents-home-model'
import {
  canFavoriteDocuments,
  favoriteDocument,
  loadDocProperties,
  shelveDocument,
  trashShelvedDocument,
  unfavoriteDocument,
  unshelveDocument,
  zipDownloadBridge,
} from '../uniwork-library-api'
import { UniworkDocInfoPanel, type DocInfoLoad } from '../UniworkDocInfoPanel'
import {
  ShelvedByChip,
  ShelvedIntro,
  ShelvedLoadedOnlyNote,
  filterByShelver,
  shelvedDescendantIds,
} from './ShelvedDocumentsView'
import { BulkBar, BulkTrashConfirm } from '../doclist/BulkBar'
import { BulkPurgeConfirm } from '../doclist/BulkPurgeConfirm'
import {
  bulkActionsFor,
  bulkRowsFor,
  bulkSummary,
  bulkWorkFor,
  runBulkAction,
  withSkipped,
  type BulkActionId,
  type BulkWorkActionId,
} from '../doclist/bulk'
import { DocGrid, LayoutToggle } from '../doclist/DocGrid'
import { DocList } from '../doclist/DocList'
import { readLayout, writeLayout, type ListLayout } from '../doclist/persist'
import { defaultSort } from '../doclist/columns'
import { copyDocLink } from '../doclist/copy-link'
import { ContinueStrip, continueDocsOf, HomeContinue } from '../doclist/ContinueStrip'
import { FilterBar, useDocListFilters } from '../doclist/FilterBar'
import { buildRowMenu } from '../doclist/row-menu'
import { MenuIcon } from '../uniwork-folders/menu-icons'
import { StarGlyph, type DocSubline } from '../doclist/DocRow'
import {
  pruneSelection,
  selectedDocsOf,
  clearOnEscape,
  useDocSelection,
} from '../doclist/selection'
import { formatListDate } from '../doclist/format'
import { Person } from '../doclist/cells'
import {
  editorAvatarUrlOf,
  editorNameOf,
  screenOfSubView,
  specialPresent,
  wireSortOf,
  effectiveSort,
  rowsWithin,
} from '../doclist/table-model'
import { RecentSegmentControl, useRecentSegment } from '../doclist/RecentSegment'
import { useDocListSort } from '../doclist/use-doc-list-sort'
import { loadedCount, SharedTabs } from './SharedTabs'
import { TrashHelp } from './TrashHelp'
import { DocumentsSourceRow } from './DocumentsSourceRow'
import { FromOtherStrip, isRefusedRead, OtherSourceSegment } from '../doclist/from-other'
import { SourceGlyph } from '../doclist/source-glyph'
import { useDocCopy } from './use-doc-copy'
import { useSaveSource } from './use-save-source'
import { useBulkMove } from './use-bulk-move'
import { useDocPurge } from './use-doc-purge'
import { ListState } from '../doclist/ListState'
import { sourceOpenExtension, sourceOpenFailureOf } from './source-open-model'
import { NewMenu } from './NewMenu'
import { CREATE_SPECIFIC_ERRORS, NEW_DEFAULT_NAME_KEY } from './new-menu-model'
import {
  DriveFolderCrumbs,
  DriveList,
  DriveSidebarRows,
  GoogleDriveGlyph,
  openDriveWeb,
  useDocumentsHomeDrive,
  type DriveViewState,
} from './DriveList'
import { driveFolderLabel } from './drive-folders'
import { DrivePanel } from './DrivePanel'
import { driveErrorKey } from './drive-panel-model'
import '../uniwork-folders/uniwork-folders.css'
import './documents-home.css'
import './doclist-sidebar.css'

/** a source module of Từ nơi khác (the web's DocumentSourceKind) */
export type ElsewhereSource = 'chat' | 'meeting' | 'email' | 'task'

/**
 * UNI-2047 sidebar: the web's SOURCE_KINDS, in its order, each drawn as its module is in the web
 * app sidebar (module-icons.ts glyph, module-tones.ts tint): Chat blue, Meetings violet, Email
 * orange, Tasks green.
 */
/** the Google Drive node's key in the sidebar's expanded set (folder ids are uuids, so it cannot clash) */
const DRIVE_NODE_KEY = 'drive:google'
// web folder-view-parts.tsx: a folder with up to this many items shows the drop row
const DROP_ROW_MAX_ITEMS = 8

/** UNI-3045: Từ workspace khác asks once the typing pauses, and its route takes 200 characters */
const OTHER_SEARCH_PAUSE_MS = 250
const OTHER_SEARCH_MAX_LENGTH = 200

/** web folderEditors: the last three people to change a document of the list, newest first */
function latestEditorsOf(rows: readonly DocumentsHomeTableRow[]) {
  const docs = rows
    .flatMap((row) => (row.type === 'doc' ? [row.doc] : []))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  const out: { name: string; userId?: string; avatarUrl?: string }[] = []
  for (const doc of docs) {
    const name = editorNameOf(doc)
    if (!name || out.some((e) => e.name === name)) continue
    out.push({
      name,
      userId: doc.updatedById ?? undefined,
      avatarUrl: editorAvatarUrlOf(doc) ?? undefined,
    })
    if (out.length === 3) break
  }
  return out
}
/** a Drive account row's key in that set (its folder nodes are shown); connection ids are uuids */
const driveAccountKey = (connectionId: string) => `drive:account:${connectionId}`

const ELSEWHERE_SOURCES: readonly {
  source: ElsewhereSource
  labelKey: StringKey
  tone: 'blue' | 'violet' | 'orange' | 'green'
}[] = [
  { source: 'chat', labelKey: 'dlSideSourceChat', tone: 'blue' },
  { source: 'meeting', labelKey: 'dlSideSourceMeeting', tone: 'violet' },
  { source: 'email', labelKey: 'dlSideSourceEmail', tone: 'orange' },
  { source: 'task', labelKey: 'dlSideSourceTask', tone: 'green' },
]

function SubNavIcon({ id }: { id: DocumentsHomeSubViewId }) {
  switch (id) {
    case 'workspace':
      return (
        <svg
          className="dh-nav-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
          <path d="M9 22V12h6v10" />
        </svg>
      )
    case 'my-folder':
      return (
        <svg
          className="dh-nav-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
          <rect x="9.5" y="11.5" width="5" height="4" rx="0.8" />
          <path d="M10.7 11.5v-1a1.3 1.3 0 0 1 2.6 0v1" />
        </svg>
      )
    case 'google-drive':
      return <GoogleDriveGlyph className="dh-nav-icon" />
    case 'recent':
      return (
        <svg
          className="dh-nav-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3 2" />
        </svg>
      )
    case 'starred':
      return (
        <svg
          className="dh-nav-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" />
        </svg>
      )
    case 'shared-with-me':
      return (
        <svg
          className="dh-nav-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
          <circle cx="9" cy="7" r="4" />
          <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
          <path d="M16 3.13a4 4 0 0 1 0 7.75" />
        </svg>
      )
    case 'shared-by-me':
      return (
        <svg
          className="dh-nav-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7" />
          <polyline points="16 6 12 2 8 6" />
          <line x1="12" y1="2" x2="12" y2="15" />
        </svg>
      )
    case 'archive':
      // UNI-1961: the Lưu trữ shelf (an archive box)
      return (
        <svg
          className="dh-nav-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <rect x="3" y="4" width="18" height="4" rx="1" />
          <path d="M5 8v11a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8" />
          <path d="M10 12h4" />
        </svg>
      )
    case 'elsewhere':
      // an inbox tray: files that arrived from the other modules
      return (
        <svg
          className="dh-nav-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M22 12h-6l-2 3h-4l-2-3H2" />
          <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
        </svg>
      )
    case 'trash':
    default:
      return (
        <svg
          className="dh-nav-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M3 6h18" />
          <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
          <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
        </svg>
      )
  }
}

export interface DocumentsHomeProps {
  workspaceId: string
  workspaces: UniworkWorkspaceRef[]
  /** the selected organization's name, for the Share dialog's "via organization" lines */
  organizationName?: string
  /** the signed-in person's name, shown on the Tiếp tục cards */
  viewerName?: string
  /** their account id, for the colour of their face */
  viewerId?: string
  /** steps up when another account or organization takes over; an open save dialog closes */
  ownerEpoch?: number
  /** the signed-in account and organization by id; a save dialog keeps the pair it opened with */
  accountId?: string
  organizationId?: string
  /** false while an editor tab is in front of Home */
  homeActive?: boolean
  onOpenDocument: (doc: UniworkDocSummary) => void
  openingId?: string | null
  /** UNI-3045: read the shell's workspace list again (a row of a workspace joined since) */
  onReadWorkspaces?: () => Promise<unknown>
  sidebarHost?: HTMLElement | null
  /** the host shows another surface (My AI / Workbench) in the main pane: no nav item reads as current */
  sidebarIdle?: boolean
  /** a sidebar nav item or folder was picked (lets the host leave My AI / Workbench) */
  onSidebarNavigate?: () => void
  initialFolderId?: string | null
  /** sub-view to mount with (kept by the host so an area switch can restore it — VDH-7) */
  initialSubView?: DocumentsHomeSubViewId
  onSubViewChange?: (subView: DocumentsHomeSubViewId) => void
  /** the Google Drive account + folder to mount with, kept by the host with the sub-view (UNI-2223) */
  initialDriveView?: DriveViewState
  onDriveViewChange?: (view: DriveViewState) => void
  /** the Từ nơi khác source row kept by the host with the sub-view (RV-16); used only when the sub-view is Từ nơi khác */
  initialElsewhereSource?: ElsewhereSource | null
  onElsewhereSourceChange?: (source: ElsewhereSource | null) => void
  onFolderChange?: (folderId: string | null, path: PathPart[]) => void
}

type TreeState =
  | { status: 'loading'; nodes: UniworkFolderNode[] }
  | { status: 'ready'; nodes: UniworkFolderNode[] }
  | { status: 'error'; nodes: UniworkFolderNode[]; error: UniworkDocErrorCode }

type PageState = {
  status: 'loading' | 'ready' | 'error'
  items: DocumentsHomeDoc[]
  nextCursor: string | null
  loadingMore: boolean
  loadedPages: number
  seq: number
  error?: UniworkDocErrorCode
  moreError?: UniworkDocErrorCode
  /** UNI-3045: the answer on screen while the same list is read again */
  kept?: PageState
  /** UNI-3045: that read failed on the way and the kept rows stand */
  rereadError?: UniworkDocErrorCode
  /** UNI-3045: "Từ workspace khác": every row, documents and files, in the server's order */
  other?: DocumentsHomeOtherEntry[]
  /** UNI-3045: the source, types and words `other` was read for */
  otherPick?: string
}

const EMPTY_PAGE: PageState = {
  status: 'loading',
  items: [],
  nextCursor: null,
  loadingMore: false,
  loadedPages: 0,
  seq: 0,
}

/** a row Được chia sẻ với tôi lists from another workspace than the one on screen */
const inOtherWorkspace = (doc: { workspaceId?: string }, workspaceId: string): boolean =>
  !!doc.workspaceId && doc.workspaceId !== workspaceId

export function DocumentsHome({
  workspaceId,
  workspaces,
  organizationName,
  viewerName,
  viewerId,
  ownerEpoch,
  accountId = '',
  organizationId = '',
  homeActive = true,
  onOpenDocument,
  openingId,
  onReadWorkspaces,
  sidebarHost,
  sidebarIdle = false,
  onSidebarNavigate,
  initialFolderId = null,
  initialSubView = 'workspace',
  onSubViewChange,
  initialDriveView,
  onDriveViewChange,
  initialElsewhereSource = null,
  onElsewhereSourceChange,
  onFolderChange,
}: DocumentsHomeProps) {
  const { t, dateLocale } = useI18n()
  const uid = useId()

  const [subView, setSubView] = useState<DocumentsHomeSubViewId>(initialSubView)
  const [folderId, setFolderId] = useState<string | null>(initialFolderId)
  const [myFolderId, setMyFolderId] = useState<string | null>(null)
  // UNI-2047 sidebar: the Từ nơi khác row picked (null = every module, the page opened otherwise)
  const [elsewhereSource, setElsewhereSource] = useState<ElsewhereSource | null>(
    initialSubView === 'elsewhere' ? initialElsewhereSource : null,
  )
  // UNI-3045: the source picked in "Từ workspace khác", and whether the server said it can search
  // that list (it stays while a new page loads, so the box does not go as one types). One answer
  // without it turns search off until the list is opened again.
  const [otherSource, setOtherSource] = useState<UniworkOtherSource | null>(null)
  const [otherSearch, setOtherSearch] = useState({ ws: '', on: false })
  // the workspaces whose sources route answered: the section shows once it has (the web's probe)
  const [sourcesAnswered, setSourcesAnswered] = useState<Readonly<Record<string, boolean>>>({})
  // the Drive node remembers its chevron here beside the folders' (open by default, reset with them)
  // a restored Drive view opens its account's folder nodes, so the current node is visible
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    // the workspace folder node starts open: it holds the folders that used to be the tree (never persisted)
    const keys = [ROOT_KEY, DRIVE_NODE_KEY, WORKSPACE_NODE_ID]
    if (initialSubView === 'google-drive' && initialDriveView?.accountId) {
      keys.push(driveAccountKey(initialDriveView.accountId))
    }
    return new Set(keys)
  })
  const [tree, setTree] = useState<TreeState>({ status: 'loading', nodes: [] })
  const [treeTick, setTreeTick] = useState(0)
  const [folderNotice, setFolderNotice] = useState<'ufFolderGone' | 'ufFolderNoAccess' | null>(null)
  const subViewRef = useRef(subView)
  subViewRef.current = subView
  const folderIdRef = useRef(folderId)
  folderIdRef.current = folderId
  const openPathRef = useRef<string[]>(initialFolderId ? [initialFolderId] : [])
  const treeLoadingRef = useRef(false)

  // UNI-2047: one table sorted from its headers, the sort remembered per screen; the grid view
  // and Group by are gone. The quick filters are per screen too (doclist/FilterBar).
  const screen = screenOfSubView(subView)
  const [filters, setFilters, resetFilters] = useDocListFilters(screen)
  const [docSort, setDocSort] = useDocListSort(screen)
  // Danh sách or Lưới: the home and its folders share the workspace's pick; Với tôi keeps its
  // own and opens as cards (web shared-by-person.tsx)
  const layoutView = subView === 'workspace' || subView === 'my-folder'
  const sharedView = subView === 'shared-with-me'
  // UNI-3045: "Từ workspace khác" keeps its own pick and opens as a list (web)
  const otherView = subView === 'other-workspaces'
  const layoutKey = sharedView
    ? `${workspaceId}:shared`
    : otherView
      ? `${workspaceId}:other-workspaces`
      : workspaceId
  const readPick = () => ({
    key: layoutKey,
    layout: readLayout(layoutKey, sharedView ? 'grid' : 'list'),
  })
  const [layoutPick, setLayoutPick] = useState(readPick)
  if (layoutPick.key !== layoutKey) setLayoutPick(readPick())
  const setLayout = (layout: ListLayout) => {
    writeLayout(layoutKey, layout)
    setLayoutPick({ key: layoutKey, layout })
  }
  const gridView = (layoutView || sharedView || otherView) && layoutPick.layout === 'grid'
  const [recentSegment, setRecentSegment] = useRecentSegment()
  // the anchor is kept here: the list and the grid share it, and either goes away for the other
  const [selected, setSelected, rangeAnchor] = useDocSelection()
  const [searchDraft, setSearchDraft] = useState('')
  const [page, setPage] = useState<PageState>(EMPTY_PAGE)
  const [location, setLocation] = useState({ workspaceId, subView, folderId })
  if (
    workspaceId !== location.workspaceId ||
    subView !== location.subView ||
    folderId !== location.folderId
  ) {
    // A refresh may keep its rows. A new location must never offer the old rows under its breadcrumb.
    setLocation({ workspaceId, subView, folderId })
    setPage(EMPTY_PAGE)
    if (workspaceId !== location.workspaceId) setOtherSource(null)
  }
  const [listTick, setListTick] = useState(0)
  // "Gần đây" moves while an editor is in front: read it again on the way back to the Home tab
  const wasHomeActive = useRef(homeActive)
  useEffect(() => {
    if (homeActive && !wasHomeActive.current && subView === 'recent') setListTick((n) => n + 1)
    wasHomeActive.current = homeActive
  }, [homeActive, subView])
  // a rename patches the list in place; Tiếp tục reads its own page again
  const [renameTick, setRenameTick] = useState(0)
  // UNI-1961 / V-STATES F-14: the files of the other modules (the web's "other sources"), read and
  // paged on their own on the Từ nơi khác page only
  const [sources, setSources] = useState<{
    /** the read of the first page: a failed one is the Từ nơi khác page's list error */
    status: 'idle' | 'loading' | 'ready' | 'error'
    error?: UniworkDocErrorCode
    /** what the items answer: the workspace, the picks and the sort */
    key: string
    items: UniworkSourceFile[]
    nextCursor: string | null
    loadingMore: boolean
  }>({ status: 'idle', key: '', items: [], nextCursor: null, loadingMore: false })
  const [knownAuthors, setKnownAuthors] = useState<readonly UpdatedByOption[]>([])
  const mergeKnownAuthors = (items: readonly DocumentsHomeDoc[]) => {
    setKnownAuthors((prev) => {
      const merged = new Map<string, string>()
      for (const opt of prev) merged.set(opt.id, opt.name)
      for (const opt of collectUpdatedByOptions(items)) merged.set(opt.id, opt.name)
      return Array.from(merged.entries()).map(([id, name]) => ({ id, name }))
    })
  }

  // Dialogs & inline actions
  // UNI-1959: kinds the server answered 404 / 501 for: disabled for the session
  const [unavailableKinds, setUnavailableKinds] = useState<ReadonlySet<NewDocKind>>(new Set())
  const [creating, setCreating] = useState(false)
  const creatingRef = useRef(false)
  // the search box takes focus back when a control inside the list unmounts (Retry, Clear search, ×)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const focusSearch = () => searchInputRef.current?.focus()
  const titleRef = useRef<HTMLHeadingElement>(null)
  const [uploadModal, setUploadModal] = useState(false)
  // UNI-3045: who the upload dialog opened for
  const uploadOwner = useRef(writeOwner())
  const openUpload = () => {
    uploadOwner.current = writeOwner()
    setUploadModal(true)
  }
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null)
  const uploadIdRef = useRef<string | null>(null)
  const uploadRunRef = useRef(0)
  // canEdit of every folder card the page has listed: how the host knows whether the open folder takes uploads
  const folderEditableRef = useRef(new Map<string, boolean>())
  // the manage level of a folder known from its card (the trash entry needs it known; unknown = not offered)
  const folderManageRef = useRef(new Map<string, boolean>())
  // UNI-2066: the folder cards seen so far, so the create note can judge an open folder the tree has not delivered yet
  const folderRowRef = useRef(new Map<string, WorkspaceFolderCandidate>())
  // DH1-R4-8: an in-flight upload must never call onOpenDocument after unmount
  useEffect(
    () => () => {
      uploadRunRef.current++
    },
    [],
  )
  const [docRename, setDocRename] = useState<{
    doc: DocumentsHomeDoc
    error: DocNameError | null
    busy: boolean
  } | null>(null)
  const [archiveTarget, setArchiveTarget] = useState<DocumentsHomeDoc | null>(null)
  const [toast, setToast] = useState<{
    message: string
    tone: 'ok' | 'error'
    action?: { label: string; onClick: () => void }
  } | null>(null)
  const clearToast = useCallback(() => setToast(null), [])
  // UNI-2244: a background "share the documents inside…" run ended (its dialog may be long closed):
  // the list refetches; the shell frame's FolderBatchEndHost tells the end
  useFolderBatchEnd({ onRefetch: () => setListTick((n) => n + 1) })

  // G5-05u / NET-OFF-01: pin/unpin entry in each document row's "…" menu (hidden while the capability is off)
  const offlineToggle = useOfflineToggle()
  // the Drive accounts whose folder nodes the sidebar shows (only while the Drive node itself is open)
  const expandedDriveAccountIds = useMemo(
    () =>
      expanded.has(DRIVE_NODE_KEY)
        ? Array.from(expanded, (key) =>
            key.startsWith('drive:account:') ? key.slice('drive:account:'.length) : '',
          ).filter(Boolean)
        : [],
    [expanded],
  )
  const drive = useDocumentsHomeDrive({
    workspaceId,
    subView,
    listTick,
    query: searchDraft,
    folderAccountIds: expandedDriveAccountIds,
    initialView: initialSubView === 'google-drive' ? initialDriveView : undefined,
    onErrorToast: (err) =>
      setToast({
        message: t(err === 'server_error' ? 'uwDocActionFailed' : driveErrorKey(err)),
        tone: 'error',
      }),
    onFeatureDisabled: () => leaveDrive('uhDriveFeatureOff'),
  })
  // UNI-2196 (D3): the Drive file whose detail panel is open (the row it was picked from, and whether
  // the keyboard picked it so the panel takes focus)
  const [driveSel, setDriveSel] = useState<{ row: DriveFile; focus: boolean } | null>(null)
  /** id of a file the panel found already unlinked (`not_found`), so closing does not refocus its row */
  const driveGoneIdRef = useRef<string | null>(null)
  const driveWs = workspaces.find((ws) => ws.id === workspaceId)
  const driveWeb = driveWs ? { orgSlug: driveWs.orgSlug, wsSlug: driveWs.slug } : null
  const myFolderLabel = t(MY_FOLDER_LABEL_KEY)
  const labeledNodes = useMemo(
    () => tree.nodes.map((n) => (isMyFolder(n) ? { ...n, title: myFolderLabel } : n)),
    [tree.nodes, myFolderLabel],
  )
  const index = useMemo(() => buildFolderIndex(labeledNodes), [labeledNodes])
  const indexRef = useRef<FolderIndex>(index)
  indexRef.current = index
  const resolvedMyFolderId = myFolderId ?? myFolderIdOf(tree.nodes)
  const rawPath = useMemo(() => folderPath(index, folderId), [index, folderId])
  const shownPath = useMemo(
    () => labelMyFolderPath(rawPath, resolvedMyFolderId, myFolderLabel),
    [rawPath, resolvedMyFolderId, myFolderLabel],
  )

  const refreshAll = useCallback(() => {
    setTreeTick((n) => n + 1)
    setListTick((n) => n + 1)
  }, [])

  const expandParent = useCallback(
    (parentId: string | null) => {
      setExpanded((prev) => {
        const next = new Set([...prev, ...expandParentAndAncestorsFor(index, parentId)])
        // a folder made or moved to the root lands under the workspace folder node
        if (drawnUnderWorkspaceNode(index, parentId)) next.add(WORKSPACE_NODE_ID)
        return next
      })
    },
    [index],
  )

  const folderActions = useFolderActions({
    workspaceId,
    onChanged: refreshAll,
    onCreated: expandParent,
    notify: (message, tone) => setToast({ message, tone }),
    index,
  })
  // UNI-2066: my role in the open workspace (the workspace list's `myRole`); never guessed from a level
  const myRole = workspaces.find((ws) => ws.id === workspaceId)?.myRole ?? null

  // Reset workspace-scoped state when workspaceId changes
  const prevWsRef = useRef(workspaceId)
  if (prevWsRef.current !== workspaceId) {
    prevWsRef.current = workspaceId
    subViewRef.current = 'workspace'
    folderIdRef.current = null
    openPathRef.current = []
    setSubView('workspace')
    setDriveSel(null)
    setFolderId(null)
    setFolderNotice(null)
    setMyFolderId(null)
    setElsewhereSource(null)
    setExpanded(new Set([ROOT_KEY, DRIVE_NODE_KEY, WORKSPACE_NODE_ID]))
    resetFilters()
    setSearchDraft('')
    setKnownAuthors([])
  }

  // Subscribe to tree changes and doc renames
  useEffect(() => {
    const unsubTree = onTreeChanged((ev) => {
      if (ev.workspaceId === workspaceId) {
        refreshAll()
      }
    })
    const unsubRename = onDocRenamed((ev) => {
      setPage((prev) => ({
        ...prev,
        items: prev.items.map((item) =>
          item.id === ev.documentId ? { ...item, title: ev.title } : item,
        ),
      }))
      setRenameTick((tick) => tick + 1)
    })
    return () => {
      unsubTree()
      unsubRename()
    }
  }, [workspaceId, refreshAll])

  // Load folder tree
  const treeSeqRef = useRef(0)
  useEffect(() => {
    const seq = ++treeSeqRef.current
    treeLoadingRef.current = true
    setTree((prev) => (prev.nodes.length > 0 ? prev : { status: 'loading', nodes: [] }))
    void loadFolderTree(workspaceId)
      .then((res) => {
        if (treeSeqRef.current !== seq) return
        treeLoadingRef.current = false
        if (res.ok) {
          const nextIndex = buildFolderIndex(res.value)
          indexRef.current = nextIndex
          setTree({ status: 'ready', nodes: res.value })
          const foundMine = myFolderIdOf(res.value)
          if (foundMine) setMyFolderId(foundMine)
          if (subViewRef.current === 'workspace' && folderIdRef.current !== null) {
            const currentId = folderIdRef.current
            const known = folderPath(nextIndex, currentId).map((p) => p.id)
            if (known.length > 0) {
              openPathRef.current = known
            } else {
              const chain = openPathRef.current.length > 0 ? openPathRef.current : [currentId]
              const fallback = liveFallback(nextIndex, chain)
              if (fallback.gone) {
                ++listSeqRef.current
                openPathRef.current = fallback.folderId
                  ? folderPath(nextIndex, fallback.folderId).map((p) => p.id)
                  : []
                folderIdRef.current = fallback.folderId
                setFolderNotice('ufFolderGone')
                setFolderId(fallback.folderId)
              }
            }
          }
        } else {
          setTree((prev) => ({
            status: 'error',
            nodes: prev.nodes,
            error: res.error,
          }))
        }
      })
      .catch(() => {
        if (treeSeqRef.current !== seq) return
        treeLoadingRef.current = false
        setTree((prev) => ({
          status: 'error',
          nodes: prev.nodes,
          error: 'network',
        }))
      })
  }, [workspaceId, treeTick])

  // Expand ancestors when initialFolderId or folderId is set. The workspace folder node is no ancestor in
  // the index, so a folder under it opens it here, once per folder: folding it afterwards sticks.
  const openedUnderWorkspaceRef = useRef<string | null>(null)
  useEffect(() => {
    if (!folderId) {
      openedUnderWorkspaceRef.current = null
      return
    }
    if (tree.nodes.length === 0) return
    const keys = expandKeysFor(index, folderId)
    if (!drawnUnderWorkspaceNode(index, folderId)) openedUnderWorkspaceRef.current = null
    else if (openedUnderWorkspaceRef.current !== folderId) {
      openedUnderWorkspaceRef.current = folderId
      keys.push(WORKSPACE_NODE_ID)
    }
    setExpanded((prev) => new Set([...prev, ...keys]))
  }, [folderId, index, tree.nodes.length])

  // Notify host of open folder changes so area switches preserve open folder
  const onFolderChangeRef = useRef(onFolderChange)
  onFolderChangeRef.current = onFolderChange
  const pathKey = shownPath.map((p) => p.id).join('/')
  useEffect(() => {
    onFolderChangeRef.current?.(folderId, shownPath)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folderId, pathKey])

  // the Drive account + folder travel with the sub-view, so Back and an area switch restore the node (UNI-2223)
  const onDriveViewChangeRef = useRef(onDriveViewChange)
  onDriveViewChangeRef.current = onDriveViewChange
  const driveViewAccountId = drive.viewState.accountId
  const driveViewFolderKey = drive.viewState.folderKey
  useEffect(() => {
    onDriveViewChangeRef.current?.({ accountId: driveViewAccountId, folderKey: driveViewFolderKey })
  }, [driveViewAccountId, driveViewFolderKey])
  // Notify host of sub-view changes so an area switch can restore it on remount (VDH-7)
  const onSubViewChangeRef = useRef(onSubViewChange)
  onSubViewChangeRef.current = onSubViewChange
  useEffect(() => {
    onSubViewChangeRef.current?.(subView)
  }, [subView])
  // RV-16: the picked source travels with the sub-view so the same row is current after an area switch
  const onElsewhereSourceChangeRef = useRef(onElsewhereSourceChange)
  onElsewhereSourceChangeRef.current = onElsewhereSourceChange
  useEffect(() => {
    onElsewhereSourceChangeRef.current?.(elsewhereSource)
  }, [elsewhereSource])
  // Load sub-view / folder / search items with sequence guard
  const query = searchDraft.trim()
  const screenScopedQuery = subView === 'recent' || subView === 'shared-with-me'
  // UNI-3045: "Từ workspace khác" sends the words to its own route, and only once that said it can
  const [otherWords, setOtherWords] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setOtherWords(query), OTHER_SEARCH_PAUSE_MS)
    return () => clearTimeout(timer)
  }, [query])
  // an emptied box asks at once
  const otherSearchable = otherSearch.ws === workspaceId && otherSearch.on
  const otherQuery = otherView && otherSearchable && query ? otherWords : ''
  const serverQuery = screenScopedQuery || otherView ? '' : query
  const listSeqRef = useRef(0)
  // what the last list request asked for: its rows are counted as that, whatever the controls say now
  const countRequestRef = useRef({ seq: 0, of: '', filtered: false })
  // the Recent segment rides on the same filters: only Recent's route takes `activity`
  const recentActivity = subView === 'recent' && recentSegment !== 'all' ? recentSegment : null
  const wireFilters = useMemo(
    () => ({
      ...toUniworkListFilters(filters),
      ...(recentActivity ? { activity: recentActivity } : {}),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filters.types, filters.updatedBy, filters.updatedPreset, recentActivity],
  )
  // what the list of Từ workspace khác is asked for
  const otherPick = otherView
    ? JSON.stringify([workspaceId, otherSource, wireFilters.types ?? [], otherQuery])
    : undefined
  // the header sort goes to the server too: nothing until the person sorts (the server's own
  // order), except the Trash, which asks for Đã xóa oldest first from the first read like the web
  // so its groups hold across pages
  const trashDefault = subView === 'trash' && !docSort
  // UNI-3045: which documents are starred, for the rows, the cards and the sidebar's count
  const [stars, setStars] = useState<{ ws: string; at: ReadonlyMap<string, string> }>({
    ws: '',
    at: new Map(),
  })
  const onStarredPage = subView === 'starred'
  // a star saved while the stars are being read: that answer is the old one, so read them again
  const [starsTick, setStarsTick] = useState(0)
  useEffect(() => {
    // the Gắn sao page's own rows say it
    if (onStarredPage || !canFavoriteDocuments()) return
    let live = true
    const api = window.aiOffice as unknown as DocumentsHomeApiAdapter
    void fetchStarred(api, workspaceId)
      .then((at) => {
        if (live && at) setStars({ ws: workspaceId, at })
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [workspaceId, listTick, onStarredPage, starsTick])
  // a row of another workspace (Được chia sẻ với tôi) has its star there, which the read above never
  // holds; the sidebar still counts this workspace's only
  const [otherStars, setOtherStars] = useState<ReadonlyMap<string, string>>(new Map())
  const hasOtherRows = page.items.some((doc) => inOtherWorkspace(doc, workspaceId))
  useEffect(() => {
    if (!hasOtherRows || !canFavoriteDocuments()) return
    let live = true
    const api = window.aiOffice as unknown as DocumentsHomeApiAdapter
    void fetchOtherStars(api, workspaceId)
      .then((at) => {
        if (live && at) setOtherStars(at)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [workspaceId, listTick, hasOtherRows, starsTick])
  const starredPageWhole =
    onStarredPage &&
    query.length === 0 &&
    Object.keys(wireFilters).length === 0 &&
    page.status === 'ready' &&
    page.nextCursor === null
  useEffect(() => {
    if (!starredPageWhole) return
    // only the rows of the unfiltered Gắn sao request are all the stars: as a search is cleared the
    // rows on screen are still its hits
    const asked = countRequestRef.current
    if (asked.seq !== page.seq || asked.filtered || asked.of !== `${workspaceId} starred`) return
    setStars({
      ws: workspaceId,
      at: new Map(page.items.map((doc) => [doc.id, doc.favoritedAt ?? doc.updatedAt])),
    })
  }, [starredPageWhole, page.items, page.seq, workspaceId])
  const starCount = stars.ws === workspaceId ? stars.at.size : 0
  // a screen that draws its own order asks the server for it (web serverSortParams): Được chia sẻ
  // với tôi merges every workspace before it pages, so the newest share must lead before the first
  // page is cut; Gần đây and Được tôi chia sẻ would be paged by the last edit
  const ownOrder =
    subView === 'shared-with-me'
      ? 'shared'
      : subView === 'shared-by-me'
        ? 'shared-by-me'
        : subView === 'recent'
          ? 'recent'
          : null
  const wireSort = useMemo(
    () =>
      wireSortOf(
        docSort ?? (trashDefault ? defaultSort('trash') : ownOrder ? defaultSort(ownOrder) : null),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [docSort?.column, docSort?.dir, trashDefault, ownOrder],
  )

  const noteOtherSearchable = useCallback(
    (searchable: boolean | undefined) => {
      setOtherSearch((prev) =>
        prev.ws === workspaceId && !prev.on ? prev : { ws: workspaceId, on: Boolean(searchable) },
      )
      // the box goes, and its words with it
      if (!searchable) setSearchDraft('')
    },
    [workspaceId],
  )

  useEffect(() => {
    // leaving for Google Drive ends the read under way too: its answer is for another screen
    const seq = ++listSeqRef.current
    if (subView === 'google-drive') return
    countRequestRef.current = {
      seq,
      of: `${workspaceId} ${subView}`,
      filtered: serverQuery.length > 0 || Object.keys(wireFilters).length > 0,
    }
    setPage((prev) => ({
      status: 'loading',
      items: prev.status === 'ready' ? prev.items : [],
      other: prev.status === 'ready' ? prev.other : undefined,
      otherPick: prev.status === 'ready' ? prev.otherPick : undefined,
      nextCursor: null,
      loadingMore: false,
      loadedPages: 0,
      seq,
      kept: prev.status === 'ready' ? prev : prev.kept,
    }))
    /** a failed read is an error, but Từ workspace khác read again keeps its rows if the way failed */
    const failed = (error: UniworkDocErrorCode) =>
      setPage((prev) =>
        otherPick !== undefined &&
        prev.kept?.otherPick === otherPick &&
        errorActionOf(error) === 'retry'
          ? { ...prev.kept, seq, loadingMore: false, moreError: undefined, rereadError: error }
          : {
              status: 'error',
              items: [],
              nextCursor: null,
              loadingMore: false,
              loadedPages: 0,
              seq,
              error,
            },
      )

    if (serverQuery.length > 0) {
      void searchDocuments({
        workspaceId,
        query: serverQuery,
        kind: 'all',
        ...(subView === 'archive' ? { shelved: true } : {}),
        ...(wireFilters.types ? { types: wireFilters.types } : {}),
      })
        .then((res) => {
          if (listSeqRef.current !== seq) return
          if (res.ok) {
            const items = res.value.items as DocumentsHomeDoc[]
            setPage({
              status: 'ready',
              items,
              nextCursor: res.value.nextCursor,
              loadingMore: false,
              loadedPages: 1,
              seq,
            })
            if (subView !== 'shared-with-me') {
              mergeKnownAuthors(items)
            }
          } else {
            setPage({
              status: 'error',
              items: [],
              nextCursor: null,
              loadingMore: false,
              loadedPages: 0,
              seq,
              error: res.error,
            })
          }
        })
        .catch(() => {
          if (listSeqRef.current !== seq) return
          setPage({
            status: 'error',
            items: [],
            nextCursor: null,
            loadingMore: false,
            loadedPages: 0,
            seq,
            error: 'network',
          })
        })
      return
    }

    const knownChain =
      folderId !== null ? folderPath(indexRef.current, folderId).map((p) => p.id) : []
    const chainForFolder =
      folderId === null
        ? []
        : knownChain.length > 0
          ? knownChain
          : openPathRef.current.includes(folderId)
            ? openPathRef.current.slice(0, openPathRef.current.indexOf(folderId) + 1)
            : [...openPathRef.current, folderId]

    const api = window.aiOffice as unknown as DocumentsHomeApiAdapter
    void fetchDocumentsHomePage(api, {
      workspaceId,
      subView,
      folderId,
      myFolderId: resolvedMyFolderId,
      filters: wireFilters,
      sort: wireSort,
      otherSource,
      q: otherQuery,
    })
      .then(({ result, ensuredMyFolder }) => {
        if (listSeqRef.current !== seq) return
        if (ensuredMyFolder) {
          setMyFolderId(ensuredMyFolder.id)
          // the tree row takes the stand-in's place
          setTreeTick((n) => n + 1)
        }
        if (result.ok) {
          const items = result.value.items
          setPage({
            status: 'ready',
            items,
            nextCursor: result.value.nextCursor,
            loadingMore: false,
            loadedPages: 1,
            seq,
            other: result.value.other,
            otherPick,
          })
          // a 404 or 501 says nothing about the search
          if (subView === 'other-workspaces' && !result.value.gone) {
            noteOtherSearchable(result.value.searchable)
          }
          if (subView !== 'shared-with-me') {
            mergeKnownAuthors(items)
          }
        } else {
          if (
            subView === 'workspace' &&
            folderId !== null &&
            (result.error === 'not_found' ||
              result.error === 'forbidden' ||
              result.error === 'deleted')
          ) {
            const ancestors = chainForFolder.slice(0, -1)
            const fallbackId =
              indexRef.current.size > 0
                ? liveFallback(indexRef.current, ancestors).folderId
                : (ancestors[ancestors.length - 1] ?? null)
            ++listSeqRef.current
            openPathRef.current = fallbackId
              ? ancestors.slice(0, ancestors.indexOf(fallbackId) + 1)
              : []
            folderIdRef.current = fallbackId
            setFolderNotice(result.error === 'forbidden' ? 'ufFolderNoAccess' : 'ufFolderGone')
            setFolderId(fallbackId)
            if (!treeLoadingRef.current) {
              setTreeTick((n) => n + 1)
            }
            return
          }
          failed(result.error)
        }
      })
      .catch(() => {
        if (listSeqRef.current !== seq) return
        failed('network')
      })
  }, [
    noteOtherSearchable,
    workspaceId,
    subView,
    folderId,
    resolvedMyFolderId,
    wireFilters,
    wireSort,
    serverQuery,
    otherSource,
    otherQuery,
    otherPick,
    listTick,
  ])

  // UNI-3045: the files other modules sent (chat, tasks, meetings, email) are listed on the Từ nơi
  // khác page and, as on the web, with the documents at the workspace root (a search lists the
  // workspace hits, as on every screen). A UniNote pick alone names no file.
  const elsewhereView = subView === 'elsewhere' && query.length === 0
  const rootSources =
    subView === 'workspace' &&
    folderId === null &&
    query.length === 0 &&
    (filters.types.length === 0 || filters.types.some((type) => type !== 'page'))
  const sourcesWanted = elsewhereView || rootSources
  // the page is read a page at a time, so its sort is the server's too (web sourcesSortParams)
  const sourcesSort = sourcesWanted ? wireSort : null
  const sourcesKey = sourcesWanted
    ? JSON.stringify([
        workspaceId,
        rootSources ? 'root' : elsewhereSource,
        wireFilters,
        sourcesSort,
      ])
    : ''
  const sourcesSeqRef = useRef(0)
  // UNI-2047 sidebar: as on the web (use-documents-library.ts), the Từ nơi khác section shows once
  // the sources route has answered for this workspace; a 404 or a bridge without the call hides
  // it, any other failure leaves the last answer alone
  const noteSourcesAnswer = useCallback((ws: string, res: UniworkResult<unknown> | null) => {
    if (res && !res.ok && res.error !== 'not_found') return
    const answered = Boolean(res?.ok)
    setSourcesAnswered((prev) => (prev[ws] === answered ? prev : { ...prev, [ws]: answered }))
  }, [])
  const sourcesProbedRef = useRef<string | null>(null)
  const sourcesKnown = workspaceId in sourcesAnswered
  useEffect(() => {
    // the page reads the route itself: its answer stands for the probe
    if (sourcesWanted) return
    if (sourcesKnown || sourcesProbedRef.current === workspaceId) return
    sourcesProbedRef.current = workspaceId
    // RV-15: only a definite answer (OK or 404) settles the probe; a transient failure frees it, so
    // the next pass (workspace, page left, sidebar visible again) asks once more - no timer, no loop
    const unsettle = () => {
      if (sourcesProbedRef.current === workspaceId) sourcesProbedRef.current = null
    }
    const api = window.aiOffice as unknown as DocumentsHomeApiAdapter
    void fetchDocumentsHomeSources(api, { workspaceId, filters: {}, limit: 1 })
      .then((res) => {
        if (res && !res.ok && res.error !== 'not_found') unsettle()
        noteSourcesAnswer(workspaceId, res)
      })
      .catch(unsettle)
  }, [workspaceId, sourcesWanted, sourcesKnown, sidebarIdle, noteSourcesAnswer])
  const sourcesAvailable = sourcesAnswered[workspaceId] === true
  // RV-15 at the root, where the list's read stands for the probe: one that failed is asked again
  // when the sidebar is back, never in a loop
  const rootSourcesFailedRef = useRef(false)
  const [sourcesRetry, setSourcesRetry] = useState(0)
  useEffect(() => {
    if (!sidebarIdle && rootSourcesFailedRef.current) setSourcesRetry((n) => n + 1)
  }, [sidebarIdle])
  useEffect(() => {
    const seq = ++sourcesSeqRef.current
    // the root keeps its files while the same question is asked again, so rows do not blink out
    setSources((prev) => {
      const same = rootSources && prev.key === sourcesKey
      return {
        status: sourcesWanted ? 'loading' : 'idle',
        key: sourcesKey,
        items: same ? prev.items : [],
        nextCursor: same ? prev.nextCursor : null,
        loadingMore: false,
      }
    })
    rootSourcesFailedRef.current = false
    if (!sourcesWanted) return
    const api = window.aiOffice as unknown as DocumentsHomeApiAdapter
    void fetchDocumentsHomeSources(api, {
      workspaceId,
      filters: wireFilters,
      source: rootSources ? null : elsewhereSource,
      sort: sourcesSort,
    })
      .then((res) => {
        noteSourcesAnswer(workspaceId, res)
        if (sourcesSeqRef.current !== seq) return
        rootSourcesFailedRef.current = rootSources && !res?.ok && res?.error !== 'not_found'
        setSources(
          res?.ok
            ? {
                status: 'ready',
                key: sourcesKey,
                items: res.value.items,
                nextCursor: res.value.nextCursor,
                loadingMore: false,
              }
            : {
                status: 'error',
                // a bridge without the call reads as a server that cannot answer
                error: res ? res.error : 'server_error',
                key: sourcesKey,
                items: [],
                nextCursor: null,
                loadingMore: false,
              },
        )
      })
      .catch(() => {
        if (sourcesSeqRef.current !== seq) return
        rootSourcesFailedRef.current = rootSources
        setSources({
          status: 'error',
          error: 'network',
          key: sourcesKey,
          items: [],
          nextCursor: null,
          loadingMore: false,
        })
      })
    // sourcesKey stands for the picks and the sort
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    workspaceId,
    sourcesKey,
    wireFilters,
    elsewhereSource,
    listTick,
    sourcesRetry,
    noteSourcesAnswer,
  ])

  // while the first page is read again the cursor on screen is the old list's: it only says where
  // the files stop, nothing is asked with it
  const sourcesCanPage = sources.status === 'ready' && sources.key === sourcesKey
  const loadMoreSources = () => {
    const cursor = sources.nextCursor
    if (!sourcesCanPage || !cursor || sources.loadingMore) return
    const seq = sourcesSeqRef.current
    setSources((prev) => ({ ...prev, loadingMore: true }))
    const api = window.aiOffice as unknown as DocumentsHomeApiAdapter
    void fetchDocumentsHomeSources(api, {
      workspaceId,
      filters: wireFilters,
      cursor,
      source: rootSources ? null : elsewhereSource,
      sort: sourcesSort,
    })
      .then((res) => {
        if (sourcesSeqRef.current !== seq) return
        setSources((prev) =>
          res?.ok
            ? {
                ...prev,
                items: [...prev.items, ...res.value.items],
                nextCursor: res.value.nextCursor,
                loadingMore: false,
              }
            : { ...prev, loadingMore: false },
        )
      })
      .catch(() => {
        if (sourcesSeqRef.current === seq) setSources((prev) => ({ ...prev, loadingMore: false }))
      })
  }

  const loadMore = () => {
    if (subView === 'google-drive') {
      drive.loadMore()
      return
    }
    // UNI-1961: "Load more" asks both lists for their next page (the web's rule)
    if (sourcesWanted) loadMoreSources()
    if (
      !page.nextCursor ||
      page.loadingMore ||
      page.status !== 'ready' ||
      page.seq !== listSeqRef.current
    )
      return
    const cursor = page.nextCursor
    const seq = listSeqRef.current
    setPage((prev) => ({ ...prev, loadingMore: true, moreError: undefined }))

    if (serverQuery.length > 0) {
      void searchDocuments({
        workspaceId,
        query: serverQuery,
        cursor,
        kind: 'all',
        ...(subView === 'archive' ? { shelved: true } : {}),
        ...(wireFilters.types ? { types: wireFilters.types } : {}),
      })
        .then((res) => {
          if (listSeqRef.current !== seq) return
          if (res.ok) {
            const nextItems = res.value.items as DocumentsHomeDoc[]
            setPage((prev) => ({
              ...prev,
              items: [...prev.items, ...nextItems],
              nextCursor: res.value.nextCursor,
              loadingMore: false,
              loadedPages: prev.loadedPages + 1,
              seq,
            }))
            if (subView !== 'shared-with-me') {
              mergeKnownAuthors(nextItems)
            }
          } else {
            setPage((prev) => ({
              ...prev,
              loadingMore: false,
              moreError: res.error,
            }))
          }
        })
        .catch(() => {
          if (listSeqRef.current !== seq) return
          setPage((prev) => ({
            ...prev,
            loadingMore: false,
            moreError: 'network',
          }))
        })
      return
    }

    const api = window.aiOffice as unknown as DocumentsHomeApiAdapter
    void fetchDocumentsHomePage(api, {
      workspaceId,
      subView,
      folderId,
      myFolderId: resolvedMyFolderId,
      cursor,
      filters: wireFilters,
      sort: wireSort,
      otherSource,
      q: otherQuery,
    })
      .then(({ result }) => {
        if (listSeqRef.current !== seq) return
        if (result.ok && result.value.gone) {
          // nothing is there any more: the rows of the earlier pages go too
          setPage({
            status: 'ready',
            items: [],
            other: [],
            otherPick,
            nextCursor: null,
            loadingMore: false,
            loadedPages: 1,
            seq,
          })
        } else if (result.ok) {
          const nextItems = result.value.items
          if (subView === 'other-workspaces') noteOtherSearchable(result.value.searchable)
          setPage((prev) => ({
            ...prev,
            items: [...prev.items, ...nextItems],
            other: result.value.other ? [...(prev.other ?? []), ...result.value.other] : prev.other,
            nextCursor: result.value.nextCursor,
            loadingMore: false,
            loadedPages: prev.loadedPages + 1,
            seq,
          }))
          if (subView !== 'shared-with-me') {
            mergeKnownAuthors(nextItems)
          }
        } else if (subView === 'other-workspaces' && isRefusedRead(result.error)) {
          // the right to these rows is gone: none of them stays
          setPage({
            status: 'error',
            items: [],
            nextCursor: null,
            loadingMore: false,
            loadedPages: 0,
            seq,
            error: result.error,
          })
        } else {
          setPage((prev) => ({
            ...prev,
            loadingMore: false,
            moreError: result.error,
          }))
        }
      })
      .catch(() => {
        if (listSeqRef.current !== seq) return
        setPage((prev) => ({
          ...prev,
          loadingMore: false,
          moreError: 'network',
        }))
      })
  }

  // Subscribe to upload progress while upload modal is open
  useEffect(() => {
    if (!uploadModal) return
    return onUploadProgress((ev) => {
      if (ev.uploadId === uploadIdRef.current) {
        setUploadProgress({
          name: ev.path.split(/[\\/]/).pop() ?? '',
          loaded: ev.loaded,
          total: ev.total,
          phase: ev.phase,
        })
      }
    })
  }, [uploadModal])

  const selectSubView = (next: DocumentsHomeSubViewId) => {
    setSearchDraft('')
    setFolderNotice(null)
    subViewRef.current = next
    setSubView(next)
    if (next !== 'google-drive') setDriveSel(null)
    // UNI-3045: the list opened anew asks again whether it can be searched
    if (next === 'other-workspaces') setOtherSearch({ ws: '', on: false })
    if (next === 'workspace') {
      openPathRef.current = []
      folderIdRef.current = null
      setFolderId(null)
    }
  }

  /** UNI-2047 sidebar: a Từ nơi khác row opens the page filtered to that module */
  const openElsewhere = (source: ElsewhereSource) => {
    setElsewhereSource(source)
    selectSubView('elsewhere')
  }

  /**
   * UNI-2195 (D2): selects the Google Drive view (all accounts when `null`, or one connection),
   * and with `folderKey` one folder of that account (UNI-2223). The account's folder nodes open
   * with it, and the search starts clean (it is scoped to the node it was typed in).
   */
  const openDrive = (connectionId: string | null, folderKey: string | null = null) => {
    drive.select(connectionId, folderKey)
    setDriveSel(null)
    if (connectionId) {
      setExpanded((prev) => {
        const key = driveAccountKey(connectionId)
        if (prev.has(key)) return prev
        return new Set(prev).add(key)
      })
    }
    selectSubView('google-drive')
  }

  /** UNI-2196 (D3): the connector went off mid-session: say so and leave the Drive view */
  function leaveDrive(messageKey: StringKey) {
    setDriveSel(null)
    if (subViewRef.current !== 'google-drive') return
    setToast({ message: t(messageKey), tone: 'error' })
    selectSubView('workspace')
  }

  /** UNI-2196 (D3): a Drive step that needs a browser opens the web page (ids only, main builds the URL) */
  const driveHandOff = (build: (base: { orgSlug: string; wsSlug: string }) => WorkWebTarget) => {
    if (!driveWeb?.orgSlug || !driveWeb.wsSlug) return
    void openDriveWeb(build(driveWeb))
  }

  /**
   * UNI-2223 v3: "Name from Drive" on an unnamed folder. The app has no Google Picker, so the web
   * library opens with the folder and `nameFolder=1`; returning to the app refetches the folders on focus.
   */
  const nameDriveFolder =
    driveWeb?.orgSlug && driveWeb.wsSlug
      ? (accountId: string, folderId: string) =>
          driveHandOff((base) => ({ kind: 'drive-name-folder', ...base, accountId, folderId }))
      : undefined

  /** closes the Drive panel; focus goes back to the row it was opened from */
  const closeDrivePanel = () => {
    const id = driveSel?.row.id
    setDriveSel(null)
    if (!id) return
    window.requestAnimationFrame(() => {
      // an unlinked row is about to disappear: never focus it
      const rows = Array.from(document.querySelectorAll<HTMLElement>('[data-drive-file-id]'))
      const view = document.querySelector<HTMLElement>('[data-drive-view]')
      const target =
        (driveGoneIdRef.current === id
          ? undefined
          : rows.find((el) => el.dataset.driveFileId === id)) ??
        rows.find((el) => el.dataset.driveFileId !== id) ??
        view?.querySelector<HTMLElement>('.dh-drive-add-btn')
      target?.focus()
    })
  }

  const openFolderInWorkspace = (id: string | null) => {
    setSearchDraft('')
    setFolderNotice(null)
    if (id !== null && id === resolvedMyFolderId) {
      openPathRef.current = [id]
      folderIdRef.current = id
      subViewRef.current = 'my-folder'
      setSubView('my-folder')
      setFolderId(id)
      return
    }
    if (id === null) {
      openPathRef.current = []
    } else {
      const known = folderPath(indexRef.current, id).map((p) => p.id)
      if (known.length > 0) {
        openPathRef.current = known
      } else {
        const at = openPathRef.current.indexOf(id)
        openPathRef.current =
          at >= 0 ? openPathRef.current.slice(0, at + 1) : [...openPathRef.current, id]
      }
    }
    folderIdRef.current = id
    subViewRef.current = 'workspace'
    setSubView('workspace')
    setFolderId(id)
  }

  // Target folder for "Tạo mới" / "Tải lên" / "Tạo nhanh"
  const activeTargetFolder = useMemo((): DocTarget => {
    if (subView === 'my-folder') {
      return {
        workspaceId,
        folderId: resolvedMyFolderId,
        folderPath: resolvedMyFolderId ? [{ id: resolvedMyFolderId, title: myFolderLabel }] : [],
      }
    }
    if (subView === 'workspace' && folderId) {
      return {
        workspaceId,
        folderId,
        folderPath: shownPath,
      }
    }
    return {
      workspaceId,
      folderId: resolvedMyFolderId,
      folderPath: resolvedMyFolderId ? [{ id: resolvedMyFolderId, title: myFolderLabel }] : [],
    }
  }, [workspaceId, subView, folderId, resolvedMyFolderId, myFolderLabel, shownPath])

  // UNI-3045: a press held while the workspace list is read again; one read serves several presses,
  // and the press is dropped when another follows it or the person leaves this screen
  const workspacesRead = useRef<Promise<unknown> | null>(null)
  const openPress = useRef(0)
  const screenEntry = useRef(0)
  useEffect(
    () => () => {
      screenEntry.current += 1
    },
    [subView, folderId, sidebarIdle],
  )
  /** false: the press no longer stands */
  const listHasWorkspaceOf = async (doc: DocumentsHomeDoc): Promise<boolean> => {
    const press = openPress.current
    const entry = screenEntry.current
    if (!doc.workspaceName || workspaces.some((ws) => ws.id === doc.workspaceId)) return true
    workspacesRead.current ??= Promise.resolve(onReadWorkspaces?.()).finally(() => {
      workspacesRead.current = null
    })
    await workspacesRead.current
    return press === openPress.current && entry === screenEntry.current
  }

  // Pages use the shared UniNote editor; files keep their existing opening flow.
  const openDoc = async (doc: DocumentsHomeDoc): Promise<void> => {
    openPress.current += 1
    // Recent lists folders (web): opening one goes into it
    if (doc.kind === 'folder') {
      // UNI-3045: a folder of another workspace one is in opens there
      if (inOtherWorkspace(doc, workspaceId) && !doc.noSeat) {
        // Recent says the person is in it: the shell, which routes there, must know it too
        if (await listHasWorkspaceOf(doc)) {
          openFolderInDocuments({ folderId: doc.id, workspaceId: doc.workspaceId })
        }
      } else openFolderInWorkspace(doc.id)
      return
    }
    if (doc.kind !== 'page') {
      onOpenDocument(doc)
      return
    }
    if (!(await openNativePage(doc.workspaceId || workspaceId, doc.id))) {
      setToast({ message: t('uwDocActionFailed'), tone: 'error' })
    }
  }

  // UNI-1961: a source row's Download - the web's primary action for a file it
  // cannot view in place; the done note offers the file in its folder
  // a click burst (click, click, dblclick) must open one save dialog, not a stack of them
  const downloadingSourcesRef = useRef<Set<string>>(new Set())
  const downloadSourceFile = async (source: UniworkSourceFile): Promise<void> => {
    if (downloadingSourcesRef.current.has(source.id)) return
    downloadingSourcesRef.current.add(source.id)
    let res: Awaited<ReturnType<typeof downloadSource>>
    try {
      res = await downloadSource({ workspaceId, sourceId: source.id, name: source.name })
    } finally {
      downloadingSourcesRef.current.delete(source.id)
    }
    if (!res.ok) {
      setToast({ message: t('uhSourceDownloadFailed'), tone: 'error' })
      return
    }
    const path = res.value.path
    if (!path) return
    const message = t('uhSourceDownloaded', { name: source.name })
    announce(message)
    setToast({
      message,
      tone: 'ok',
      action: {
        label: t('uhSourceShowInFolder'),
        onClick: () => void window.aiOffice.revealPath(path),
      },
    })
  }

  // UNI-3045: a source row's Lưu vào thư mục
  const sourceSave = useSaveSource({
    accountId,
    organizationId,
    ownerEpoch,
    workspaceId,
    onSaved: (message) => {
      announce(message)
      setToast({ message, tone: 'ok' })
      setListTick((n) => n + 1)
    },
  })

  // UNI-1993: a source row's Open (view only): main downloads a temp copy and opens it in its
  // editor tab as a view-only source; nothing is said when it works, each failure follows the
  // contract (3.4). A click burst (click, click, dblclick) opens one tab, not a stack of them.
  const openingSourcesRef = useRef<Set<string>>(new Set())
  const openSourceFile = async (source: UniworkSourceFile): Promise<void> => {
    // a row that is a document already (minutes, a document sent into chat) opens as that document
    if (source.documentId) {
      if (openingSourcesRef.current.has(source.id)) return
      openingSourcesRef.current.add(source.id)
      try {
        let home = workspaceId
        // the row names no workspace, and a chat here may carry a page of another: main opens a
        // page only in its own, so its metadata says which (a file opens by its id alone)
        if (source.kind === 'page') {
          const properties = await loadDocProperties(source.documentId).catch(() => null)
          if (!properties?.ok) {
            setToast({ message: t('uwDocActionFailed'), tone: 'error' })
            return
          }
          home = properties.value.workspaceId
        }
        await openDoc({
          id: source.documentId,
          workspaceId: home,
          title: source.name,
          format: null,
          updatedAt: source.updatedAt,
          kind: source.kind ?? 'file',
        })
      } finally {
        openingSourcesRef.current.delete(source.id)
      }
      return
    }
    const extension = sourceOpenExtension(source)
    if (!extension) {
      await downloadSourceFile(source)
      return
    }
    if (openingSourcesRef.current.has(source.id)) return
    openingSourcesRef.current.add(source.id)
    announce(t('uhSourceOpening', { name: source.name }))
    let res: Awaited<ReturnType<typeof openSource>>
    try {
      res = await openSource({
        workspaceId,
        sourceId: source.id,
        name: source.name,
        extension,
        mimeType: source.mimeType,
        sizeBytes: source.sizeBytes,
        updatedAt: source.updatedAt,
        origin: source.source,
        // the parent's kind and title only: its id never leaves the row
        parent: { kind: source.parent.kind, title: source.parent.title },
      })
    } finally {
      openingSourcesRef.current.delete(source.id)
    }
    if (res.ok) return
    const failure = sourceOpenFailureOf(res.error)
    switch (failure.kind) {
      case 'gone':
        setToast({ message: t('uhSourceOpenGone'), tone: 'error' })
        // the row is stale: read the list again so it goes
        setListTick((n) => n + 1)
        return
      case 'offline':
        setToast({
          message: t('uhSourceOpenOffline'),
          tone: 'error',
          action: { label: t('uhSourceOpenRetry'), onClick: () => void openSourceFile(source) },
        })
        return
      case 'too_large':
        setToast({
          message: t('uhSourceOpenTooLarge'),
          tone: 'error',
          action: { label: t('uhSourceDownload'), onClick: () => void downloadSourceFile(source) },
        })
        return
      case 'notice':
        publishUniworkNotice({ phase: 'failed', error: failure.error })
        return
      default:
        setToast({ message: t('uhSourceOpenFailed'), tone: 'error' })
    }
  }

  // CT1-4: the page exists already, so an opening that fails says that, not "failed"
  const openCreatedPage = async (doc: UniworkDocSummary): Promise<void> => {
    if (!(await openNativePage(doc.workspaceId || workspaceId, doc.id))) {
      setToast({ message: t('uwUniNoteOpenFailed'), tone: 'error' })
    }
  }

  /** My Folder when no folder is known yet: main also places a null-folder create there */
  const ensureTargetFolder = async (target: DocTarget): Promise<string | null> => {
    if (target.folderId) return target.folderId
    if (typeof window.aiOffice?.uniworkEnsureMyFolder !== 'function') return null
    const ensured = await window.aiOffice
      .uniworkEnsureMyFolder(target.workspaceId)
      .catch(() => ({ ok: false as const, error: 'network' as const }))
    if (!ensured.ok) return null
    setMyFolderId(ensured.value.id)
    return ensured.value.id
  }

  // UNI-1959: a menu / strip pick creates at once - the web's default name, the open place -
  // then opens it. No name dialog: the name is asked on the first save.
  const createNow = async (kind: NewDocKind): Promise<void> => {
    if (creatingRef.current || unavailableKinds.has(kind)) return
    // UNI-3045: no dialog: who is on screen at the press, not after My Folder is made
    const owner = writeOwner()
    creatingRef.current = true
    setCreating(true)
    try {
      const target = activeTargetFolder
      const folderIdToUse = await ensureTargetFolder(target)
      const name = t(NEW_DEFAULT_NAME_KEY[kind])
      // UNI-1953: a UniNote is a page: its own create call, opened on the web
      const res =
        kind === 'page'
          ? await createPage({
              ...owner,
              workspaceId: target.workspaceId,
              folderId: folderIdToUse,
              name,
            })
          : await createDocument({
              ...owner,
              workspaceId: target.workspaceId,
              folderId: folderIdToUse,
              name,
              format: kind,
            })
      if (res.ok) {
        refreshAll()
        if (kind === 'page') void openCreatedPage(res.value)
        else onOpenDocument(res.value)
        return
      }
      if (res.endpointMissing) {
        setUnavailableKinds((prev) => new Set(prev).add(kind))
        setToast({ message: t('uhCreateUnavailable'), tone: 'error' })
        return
      }
      const specific = (CREATE_SPECIFIC_ERRORS as readonly string[]).includes(res.error)
        ? UNIWORK_ERROR_KEYS[res.error as UniworkDocErrorCode]
        : undefined
      setToast({ message: specific ? t(specific) : t('uhCreateFailed'), tone: 'error' })
    } finally {
      creatingRef.current = false
      setCreating(false)
    }
  }

  // the New menu's Folder row: the app's own folder name prompt, the web's default name filled in
  const createFolderHere = () => {
    const parentId = activeTargetFolder.folderId
    if (parentId === null) return
    const parentRow = folderRowRef.current.get(parentId)
    folderActions.openCreate(parentId, true, {
      initial: t(NEW_DEFAULT_NAME_KEY.folder),
      ...(parentRow ? { parentRow } : {}),
    })
  }

  const handleUploadDoc = async (
    input: DocTarget & { path: string; name: string },
    owner = uploadOwner.current,
  ): Promise<ActionOutcome> => {
    const run = ++uploadRunRef.current
    let targetFolderId = input.folderId
    if (!targetFolderId && typeof window.aiOffice?.uniworkEnsureMyFolder === 'function') {
      const ensured = await window.aiOffice
        .uniworkEnsureMyFolder(input.workspaceId)
        .catch(() => ({ ok: false as const, error: 'network' as const }))
      if (run !== uploadRunRef.current) return { ok: true }
      if (ensured.ok) {
        targetFolderId = ensured.value.id
        setMyFolderId(ensured.value.id)
      }
    }
    const uploadId = `uw-up-${Date.now()}`
    uploadIdRef.current = uploadId
    setUploadProgress({ name: input.name, loaded: 0, total: 0 })
    const res = await uploadDocument({
      ...owner,
      workspaceId: input.workspaceId,
      folderId: targetFolderId,
      path: input.path,
      uploadId,
    })
    if (run !== uploadRunRef.current) {
      if (res.ok) refreshAll()
      return { ok: true }
    }
    uploadIdRef.current = null
    setUploadProgress(null)
    if (res.ok) {
      setUploadModal(false)
      refreshAll()
      onOpenDocument(res.value)
      return { ok: true }
    }
    if (res.error === 'upload_cancelled') {
      return { ok: false, error: 'failed' }
    }
    if (res.error === 'too_large' && res.name && typeof res.sizeBytes === 'number') {
      return {
        ok: false,
        error: {
          kind: 'too_large',
          name: res.name,
          sizeBytes: res.sizeBytes,
          maxBytes: res.maxBytes ?? 50 * 1024 * 1024,
        },
      }
    }
    if (
      isDocNameError(res.error) ||
      res.error === 'unsupported_format' ||
      res.error === 'too_large'
    ) {
      return { ok: false, error: res.error }
    }
    const key = UNIWORK_ERROR_KEYS[res.error as UniworkDocErrorCode]
    setToast({ message: key ? t(key) : t('uwDocActionFailed'), tone: 'error' })
    return { ok: false, error: 'failed' }
  }

  // UNI-2052: several files and whole folders go through the pre-flight and one overall bar
  const folderUpload = useFolderUpload({
    onFinished: refreshAll,
    onOpenFolder: openFolderInWorkspace,
  })

  // a dropped file that is alone and has no bridge to go through keeps the one-file upload; its refusals have no dialog field, so they are toasts
  const dropSingleFile = async (file: { path: string; name: string }): Promise<void> => {
    const outcome = await handleUploadDoc({ ...activeTargetFolder, ...file }, writeOwner())
    if (outcome.ok || outcome.error === 'failed') return
    const error = outcome.error
    setToast({
      message:
        typeof error === 'object'
          ? uploadTooLargeTextOf(error, t, dateLocale)
          : error === 'unsupported_format' || error === 'too_large'
            ? t(UNIWORK_ERROR_KEYS[error])
            : t(DOC_NAME_ERROR_KEYS[error]),
      tone: 'error',
    })
  }

  const onLibraryDrop = (items: DroppedItem[]) => {
    const plan = planDrop(items)
    if (plan.kind === 'none') return
    // with the bridge a lone file is a one-file pre-flight like any other drop: it starts at once with the overall bar and its Cancel
    if (plan.kind === 'single' && !folderUpload.available) {
      void dropSingleFile(plan.file)
      return
    }
    if (!folderUpload.available) {
      folderUpload.notify('fuDropUnavailable')
      return
    }
    if (plan.kind === 'single') {
      void folderUpload.drop(activeTargetFolder, [plan.file.path])
      return
    }
    const folders = items.filter((item) => item.isDirectory === true).map((item) => item.path)
    if (!folderUpload.foldersAvailable && folders.length > 0) {
      folderUpload.notify('fuDropUnavailable')
      const rest = plan.paths.filter((path) => !folders.includes(path))
      if (rest.length === 0) return
      void folderUpload.drop(activeTargetFolder, rest)
      return
    }
    void folderUpload.drop(activeTargetFolder, plan.paths)
  }

  // the library list takes drops where Upload would put them: the open folder, or My Folder at the top
  const dropTargetLabel = activeTargetFolder.folderPath?.at(-1)?.title ?? myFolderLabel
  // a viewer's drop does nothing: the open folder's canEdit is known from the card it was opened by (unknown = leave enabled)
  for (const item of page.items) {
    if (item.kind === 'folder' && typeof item.canEdit === 'boolean') {
      folderEditableRef.current.set(item.id, item.canEdit)
    }
    if (item.kind === 'folder' && typeof item.canManage === 'boolean') {
      folderManageRef.current.set(item.id, item.canManage)
    }
    if (item.kind === 'folder') {
      folderRowRef.current.set(item.id, {
        id: item.id,
        kind: 'folder',
        ...(item.systemKind ? { systemKind: item.systemKind } : {}),
        ...(item.visibility ? { visibility: item.visibility } : {}),
      })
    }
  }
  const openFolderEditable =
    subView === 'workspace' && folderId ? folderEditableRef.current.get(folderId) !== false : true
  // UNI-2066: new content (Folder in the New menu, Upload, a drop) follows the create rule: a human
  // workspace member adds to a workspace folder even at view level
  const openFolderCreatable =
    subView === 'workspace' && folderId
      ? canCreateInsideFolder(
          { id: folderId, kind: 'folder', canEdit: folderEditableRef.current.get(folderId) },
          index,
          myRole,
        )
      : true
  const hasFolderRow =
    (subView === 'workspace' && folderId !== null && openFolderCreatable) ||
    (subView === 'my-folder' && resolvedMyFolderId !== null)

  const libraryEnabled =
    (subView === 'workspace' || subView === 'my-folder') && !uploadModal && openFolderCreatable
  const libraryDrop = useLibraryDrop({ enabled: libraryEnabled, onDrop: onLibraryDrop })
  // the window-level Drop to open overlay must stay out of a drag this zone owns
  const claimZoneDrag = (event: ReactDragEvent) => {
    if (libraryEnabled && dragHasFiles(event.dataTransfer)) claimDrag(event.nativeEvent)
  }
  const zoneHandlers = {
    ...libraryDrop.handlers,
    onDragEnter: (event: ReactDragEvent) => {
      claimZoneDrag(event)
      libraryDrop.handlers.onDragEnter(event)
    },
    onDragLeave: (event: ReactDragEvent) => {
      claimZoneDrag(event)
      libraryDrop.handlers.onDragLeave(event)
    },
  }

  const handleSaveDocRename = async (doc: DocumentsHomeDoc, rawBase: string) => {
    const { ext } = renameParts(doc.title, renameFormatOf(doc))
    const checked = checkDocName(rawBase)
    if (!checked.ok) {
      setDocRename({ doc, error: checked.error, busy: false })
      return
    }
    const fullTitle = `${checked.name}${ext}`
    if (isDocTitleTooLong(fullTitle)) {
      setDocRename({ doc, error: 'name_too_long', busy: false })
      return
    }
    if (fullTitle === doc.title) {
      setDocRename(null)
      return
    }
    setDocRename({ doc, error: null, busy: true })
    const res = await renameDocument(doc.id, fullTitle, writeOwner())
    if (res.ok) {
      setDocRename(null)
      setRenameTick((tick) => tick + 1)
      setPage((prev) => ({
        ...prev,
        items: prev.items.map((item) =>
          item.id === doc.id ? { ...item, title: res.value.title } : item,
        ),
      }))
      return
    }
    if (isDocNameError(res.error)) {
      setDocRename({ doc, error: res.error, busy: false })
      return
    }
    setDocRename(null)
    const key = UNIWORK_ERROR_KEYS[res.error as UniworkDocErrorCode]
    setToast({ message: key ? t(key) : t('uwDocActionFailed'), tone: 'error' })
  }

  const handleConfirmArchive = async () => {
    const doc = archiveTarget
    if (!doc) return
    setArchiveTarget(null)
    // a folder (or page) goes through the kind-agnostic trash call: the archive call reads a file block
    const res = await trashDocument(doc)
    if (res.ok) {
      announce(t('uwDocArchived'))
      // the open folder is gone: back to the folder it sat in
      if (doc.kind === 'folder' && doc.id === folderIdRef.current) {
        openFolderInWorkspace(doc.parentId ?? index.get(doc.id)?.parentId ?? null)
      }
      refreshAll()
      return
    }
    const key = UNIWORK_ERROR_KEYS[res.error as UniworkDocErrorCode]
    setToast({ message: key ? t(key) : t('uwDocActionFailed'), tone: 'error' })
  }

  // one restore per row at a time: the row button and the menu entry share it
  const restoringRef = useRef<Set<string>>(new Set())
  const [restoring, setRestoring] = useState<ReadonlySet<string>>(() => new Set())
  const handleRestoreDoc = async (doc: DocumentsHomeDoc) => {
    if (restoringRef.current.has(doc.id)) return
    restoringRef.current.add(doc.id)
    setRestoring(new Set(restoringRef.current))
    const res = await restoreDocument(doc.id)
    restoringRef.current.delete(doc.id)
    setRestoring(new Set(restoringRef.current))
    if (res.ok) {
      announce(t('uwDocRestore'))
      refreshAll()
      return
    }
    const key = UNIWORK_ERROR_KEYS[res.error as UniworkDocErrorCode]
    setToast({ message: key ? t(key) : t('uwDocActionFailed'), tone: 'error' })
  }

  // UNI-2078: Tạo bản sao from the row menu: toast the copy's title and refresh, no navigation
  const docCopy = useDocCopy({
    onCopied: (title) => {
      const message = t('dlCopyDone', { title })
      announce(message)
      setToast({ message, tone: 'ok' })
      refreshAll()
    },
  })

  // UNI-2078: Xóa vĩnh viễn from a trash row's menu: toast, refresh; an item that already left the
  // trash says so (the server's 400) and the list is read again
  const docPurge = useDocPurge({
    onPurged: (title) => {
      const message = t('dlPurgeDone', { title })
      announce(message)
      setToast({ message, tone: 'ok' })
      refreshAll()
    },
    onNotInTrash: () => {
      setToast({ message: t('uwErrDocumentNotInTrash'), tone: 'error' })
      refreshAll()
    },
  })

  // UNI-1961 (ARCHIVE-01): the Lưu trữ shelf's member filter and row commands.
  // The filter narrows the loaded pages only (the server has no shelved_by).
  // UNI-2205: a query on the shelf keeps its layout (chips, note, columns); the search asks for
  // `shelved=true` and the member filter narrows its hits like it narrows the shelf.
  const shelfView = subView === 'archive'
  const starredView = subView === 'starred' && query.length === 0
  // a trashed or shelved row takes no star
  const starToggle = !shelfView && subView !== 'trash' && canFavoriteDocuments() ? true : undefined
  // the trash list proper (a search inside it lists live hits on the plain table)
  const trashView = subView === 'trash' && query.length === 0
  const otherTypesPicked = (wireFilters.types?.length ?? 0) > 0
  // UNI-3045: another source, type or words: the rows on screen are not its answer
  const otherSearching = otherView && page.status === 'loading' && page.otherPick !== otherPick
  const pageShown = elsewhereView
    ? page.status !== 'error' && sources.status === 'ready'
    : page.status !== 'error' &&
      !otherSearching &&
      (page.status === 'ready' || page.items.length > 0 || (page.other?.length ?? 0) > 0)
  // the read that failed, for the error state: the sources' on Từ nơi khác, else the page's
  const listError: UniworkDocErrorCode | null =
    elsewhereView && sources.status === 'error'
      ? (sources.error ?? 'server_error')
      : page.status === 'error'
        ? (page.error ?? 'server_error')
        : null
  // V-STATES F-03 / RV-1: an older server has no route for these two pages (404): they say so
  // instead of the "document no longer exists" line; every other error is the generic list error
  const unavailablePage: 'starred' | 'elsewhere' | null =
    listError !== 'not_found' ? null : starredView ? 'starred' : elsewhereView ? 'elsewhere' : null
  const unavailableKeys =
    unavailablePage === 'starred'
      ? ({ title: 'dlStarredUnavailableTitle', hint: 'dlStarredUnavailableHint' } as const)
      : unavailablePage === 'elsewhere'
        ? ({ title: 'dlElsewhereUnavailableTitle', hint: 'dlElsewhereUnavailableHint' } as const)
        : null
  const [shelvedBy, setShelvedBy] = useState<string | null>(null)
  useEffect(() => {
    setShelvedBy(null)
  }, [workspaceId, subView])
  // UNI-2047: a selection belongs to one list: another screen, folder, search or filter starts clean,
  // (the prune below drops a row that left the table: renamed away, trashed, moved, filtered out)
  useEffect(() => {
    setSelected(new Set())
  }, [workspaceId, subView, folderId, query, wireFilters, otherSource, setSelected])

  // UNI-2047 A5: the bulk bar acts on the selected rows (`selectedDocs`, set once the table's rows
  // are known below); the destructive one asks once first
  const [bulkTrashConfirm, setBulkTrashConfirm] = useState(false)
  const [bulkPurgeConfirm, setBulkPurgeConfirm] = useState(false)
  const [bulkBusy, setBulkBusy] = useState(false)
  const bulkBusyRef = useRef(false)
  const runBulkById = async (action: BulkWorkActionId) => {
    // the ref answers a second click that lands before React re-renders
    if (bulkBusyRef.current) return
    if (action === 'purge' && !canPurgeDocuments()) return
    const { docs, skipped } = bulkRowsFor(action, screen, selectedDocs)
    if (docs.length === 0) return
    bulkBusyRef.current = true
    setBulkBusy(true)
    const result = await runBulkAction({
      docs,
      work: bulkWorkFor(action, screen),
      refresh: refreshAll,
    })
    bulkBusyRef.current = false
    setBulkBusy(false)
    setSelected(new Set())
    const { message, tone } = bulkSummary(action, withSkipped(result, skipped), t)
    if (tone === 'ok') announce(message)
    setToast({ message, tone })
  }
  // UNI-2047 SD-C: the Share dialogs of a row and of the selection (see the mount below)
  // the document the Share dialog is open for; `section` is set when a notice opened it
  const [share, setShare] = useState<{
    row: ShareDialogTarget
    section?: DocumentsShareSection
  } | null>(null)
  const openRowShare = (doc: DocumentsHomeDoc) =>
    setShare({ row: rowShareTarget(doc, organizationName) })
  const [bulkShare, setBulkShare] = useState<{ docs: BulkShareDoc[]; skipped: number } | null>(null)
  const shareAvailable = shareBridgeAvailable()
  // UNI-2244: the folder whose documents the "Share documents inside…" dialog writes to
  const [folderContents, setFolderContents] = useState<FolderContentsTarget | null>(null)
  const openFolderContents = (
    folder: Pick<DocumentsHomeDoc, 'id' | 'title' | 'systemKind'> & { workspaceId?: string },
  ) =>
    setFolderContents({
      id: folder.id,
      workspaceId: folder.workspaceId || workspaceId,
      title: isMyFolder(folder) || folder.id === resolvedMyFolderId ? myFolderLabel : folder.title,
    })
  /** the menu entry every reader of a folder gets; none when this shell has no Share bridge */
  const folderContentsItem = (folder: {
    id: string
    workspaceId?: string
    title: string
  }): FolderMenuItem[] =>
    shareAvailable
      ? [
          {
            id: 'share-contents',
            label: t('shrFcMenu'),
            onSelect: () => openFolderContents(folder),
          },
        ]
      : []
  // UNI-2077: the Access log sheet of a row; no entry when this main has no doc history bridge
  const [logsRow, setLogsRow] = useState<DocumentsHomeDoc | null>(null)
  const docHistoryAvailable = getDocHistoryBridge() !== null
  // UNI-2077: the Version history sheet of a row (same bridge, same availability)
  const [versionsRow, setVersionsRow] = useState<VersionHistoryTarget | null>(null)
  // UNI-2068: Tải xuống plans one file or one zip in main; the bar and the result live in the zip store
  const zipBusy = useZipDownloadBusy()
  const zipAvailable = zipDownloadBridge() !== null
  // as the web: a row takes a checkbox when the bulk bar has an action for it
  const selectableFor = (doc: DocumentsHomeDoc): boolean =>
    bulkActionsFor(screen, [doc], shareAvailable, zipAvailable, canPurgeDocuments()).length > 0
  const downloadRows = (docs: readonly DocumentsHomeDoc[]) =>
    runZipDownload({
      bridge: zipDownloadBridge(),
      // one file is read by its id in its own workspace (as the web); a zip job is one workspace's
      workspaceId: (docs.length === 1 && docs[0]!.workspaceId) || workspaceId,
      screen,
      docs,
    })
  const onBulkAction = (action: BulkActionId) => {
    if (action === 'trash') setBulkTrashConfirm(true)
    else if (action === 'move') bulkMove.open(selectedDocs)
    else if (action === 'purge') setBulkPurgeConfirm(true)
    else if (action === 'download') {
      void downloadRows(selectedDocs).then((done) => {
        if (done === true) setSelected(new Set())
        // a run cancelled part way: what was not saved stays selected
        else if (done) setSelected((prev) => new Set([...prev].filter((id) => !done.includes(id))))
      })
    } else if (action === 'share') {
      // a snapshot: the selection is cleared when the run settles, the result list still names the rows
      const { docs, skipped } = bulkRowsFor('share', screen, selectedDocs)
      setBulkShare({
        docs: docs.map((doc) => ({
          id: doc.id,
          workspaceId: doc.workspaceId || workspaceId,
          title: doc.title,
        })),
        skipped: skipped.length,
      })
    } else void runBulkById(action)
  }
  // UNI-2047 SD-C: one Share dialog for a row (Access cell, row menu) and one for the selection (bulk
  // bar); a change refetches the list once (the pill and the level line may have moved), and so does
  // the first-save share (the save dialogs announce it on `window`)
  useEffect(() => {
    const onShareChanged = () => setListTick((n) => n + 1)
    window.addEventListener(DOC_SHARE_CHANGED_EVENT, onShareChanged)
    return () => window.removeEventListener(DOC_SHARE_CHANGED_EVENT, onShareChanged)
  }, [])

  // UNI-2079: a notice names a document's Share section or its row in the Trash (documents-intent-bus).
  // The intent is taken only by the Documents home of its workspace; the host switched the surface.
  const pageRef = useRef(page)
  pageRef.current = page
  // the Trash row a notice named, waiting for the Trash list to load; `stalePage` is the list that
  // was showing when the intent came in (another sub-view's rows), which must not answer it
  const [trashReveal, setTrashReveal] = useState<{
    documentId: string
    stalePage: PageState | null
  } | null>(null)
  const takeIntent = (intent: DocumentsIntent): boolean => {
    if (intent.workspaceId !== workspaceId) return false
    if (intent.kind === 'folder') {
      resetFilters()
      openFolderInWorkspace(intent.folderId)
      return true
    }
    if (intent.kind === 'trash') {
      const stalePage = subViewRef.current === 'trash' ? null : pageRef.current
      resetFilters()
      selectSubView('trash')
      setTrashReveal({ documentId: intent.documentId, stalePage })
      return true
    }
    // B7: a notice about a save through an AI client names the document's Version history
    if (intent.kind === 'versions') {
      // a stale preload has no history bridge: nothing to open
      if (!docHistoryAvailable) return true
      const listed = pageRef.current.items.find((d) => d.id === intent.documentId)
      if (listed && versionsEntryAllowed(listed)) {
        setVersionsRow(listed)
        return true
      }
      void loadDocProperties(intent.documentId)
        .then((res) => {
          if (!res.ok) {
            publishUniworkNotice({ phase: 'failed', error: res.error })
            return
          }
          const { myLevel, shelvedAt, archivedAt } = res.value
          setVersionsRow({
            id: res.value.documentId,
            workspaceId: res.value.workspaceId,
            title: res.value.title,
            ...(myLevel === 'view' ||
            myLevel === 'comment' ||
            myLevel === 'edit' ||
            myLevel === 'manage'
              ? { myLevel }
              : {}),
            ...(shelvedAt ? { shelvedAt } : {}),
            ...(archivedAt ? { archived: true, archivedAt } : {}),
          })
        })
        .catch(() => publishUniworkNotice({ phase: 'failed', error: 'network' }))
      return true
    }
    // a stale preload has no Share bridge: nothing to open
    if (!shareBridgeAvailable()) return true
    const listed = pageRef.current.items.find((d) => d.id === intent.documentId)
    if (listed) {
      setShare({ row: rowShareTarget(listed, organizationName), section: intent.section })
      return true
    }
    void loadDocProperties(intent.documentId)
      .then((res) => {
        if (!res.ok) {
          publishUniworkNotice({ phase: 'failed', error: res.error })
          return
        }
        const level = res.value.myLevel
        const { ownerKind, shelvedAt, adminScope, archivedAt } = res.value
        setShare({
          row: {
            id: res.value.documentId,
            workspaceId: res.value.workspaceId,
            title: res.value.title,
            workspaceName: workspaces.find((w) => w.id === res.value.workspaceId)?.name,
            myLevel:
              level === 'view' || level === 'comment' || level === 'edit' || level === 'manage'
                ? level
                : undefined,
            // same shape as rowShareTarget: a work product shows no transfer, a shelved one the note
            ...(ownerKind ? { ownerKind } : {}),
            ...(shelvedAt ? { shelvedAt } : {}),
            ...(adminScope ? { adminScope: true } : {}),
            ...(archivedAt ? { archived: true, archivedAt } : {}),
            organizationName,
          },
          section: intent.section,
        })
      })
      .catch(() => publishUniworkNotice({ phase: 'failed', error: 'network' }))
    return true
  }
  const takeIntentRef = useRef(takeIntent)
  takeIntentRef.current = takeIntent
  useEffect(() => onDocumentsIntent((intent) => takeIntentRef.current(intent)), [])

  useEffect(() => {
    if (!trashReveal || subView !== 'trash' || query.length > 0) return
    if (page === trashReveal.stalePage) return
    const done = () => setTrashReveal(null)
    if (page.status === 'error') return done()
    if (page.status !== 'ready') return
    const hit = page.items.find((d) => d.id === trashReveal.documentId)
    if (hit) {
      setSelected(new Set([hit.id]))
      Array.from(document.querySelectorAll('[data-doc-id]'))
        .find((el) => el.getAttribute('data-doc-id') === hit.id)
        ?.scrollIntoView?.({ block: 'center' })
      return done()
    }
    if (page.moreError) {
      done()
      publishUniworkNotice({ phase: 'failed', error: page.moreError })
      return
    }
    if (page.nextCursor) {
      if (!page.loadingMore) loadMore()
      return
    }
    // restored or purged since the notice: the Trash is open, the launch notice says why
    done()
    publishUniworkNotice({ phase: 'failed', error: 'not_found' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trashReveal, subView, query, page])
  const [shelvedTrashTarget, setShelvedTrashTarget] = useState<DocumentsHomeDoc | null>(null)
  // the ref answers a second click that lands before React re-renders
  const unshelvingRef = useRef<Set<string>>(new Set())
  const [unshelving, setUnshelving] = useState<ReadonlySet<string>>(() => new Set())
  const trackUnshelving = (documentId: string, on: boolean) => {
    if (on) unshelvingRef.current.add(documentId)
    else unshelvingRef.current.delete(documentId)
    setUnshelving(new Set(unshelvingRef.current))
  }

  const handleUnshelve = async (doc: DocumentsHomeDoc) => {
    if (unshelvingRef.current.has(doc.id)) return
    trackUnshelving(doc.id, true)
    // the descendants a folder unshelve may leave are the rows shown BEFORE it
    const left = doc.kind === 'folder' ? shelvedDescendantIds(doc, page.items) : new Set<string>()
    const res = await unshelveDocument(doc.id)
    trackUnshelving(doc.id, false)
    if (res.ok) {
      const title = res.value.document.title || doc.title
      const base = t('uhShelvedToastUnshelved', { title })
      const partial = [...left].some((id) => !res.value.affected.includes(id))
      const message = partial ? `${base}. ${t('uhShelvedToastLeftShelved')}` : base
      announce(message)
      setToast({ message, tone: 'ok' })
      refreshAll()
      return
    }
    // the row is gone (another client unshelved or trashed it): reread, as the web does
    if (res.error === 'not_found') refreshAll()
    setToast({
      message:
        res.error === 'forbidden' ? t('uhShelvedNoPermission') : t('uhShelvedUnshelveFailed'),
      tone: 'error',
    })
  }

  // UNI-2047 B6: Gắn sao / Bỏ gắn sao from the row menu; an unstar rereads the Starred list, the
  // row is gone from it (no optimistic update)
  // the ref answers a second click on the same row (a double-click on its Sao) before React re-renders
  const favoritingRef = useRef<Set<string>>(new Set())
  const handleFavorite = async (doc: DocumentsHomeDoc, star: boolean) => {
    if (favoritingRef.current.has(doc.id)) return
    favoritingRef.current.add(doc.id)
    const res = star ? await favoriteDocument(doc.id) : await unfavoriteDocument(doc.id)
    favoritingRef.current.delete(doc.id)
    if (res.ok) {
      const marked = (before: ReadonlyMap<string, string>) => {
        const at = new Map(before)
        if (star) at.set(doc.id, doc.updatedAt)
        else at.delete(doc.id)
        return at
      }
      if (inOtherWorkspace(doc, workspaceId)) setOtherStars(marked)
      else
        setStars((prev) => ({
          ws: workspaceId,
          at: marked(prev.ws === workspaceId ? prev.at : new Map()),
        }))
      setStarsTick((n) => n + 1)
      const message = t(star ? 'uhStarDone' : 'uhUnstarDone', { title: doc.title })
      announce(message)
      setToast({ message, tone: 'ok' })
      if (!star && subView === 'starred') setListTick((n) => n + 1)
      return
    }
    // the document is gone (another client trashed it): reread the list, as the other row commands do
    if (res.error === 'not_found') setListTick((n) => n + 1)
    setToast({ message: t('uhStarFailed', { title: doc.title }), tone: 'error' })
  }

  // UNI-1961: shelve at once, then a toast whose Hoàn tác unshelves it (no optimistic update)
  const shelvingRef = useRef<Set<string>>(new Set())
  const handleShelve = async (doc: DocumentsHomeDoc) => {
    if (shelvingRef.current.has(doc.id)) return
    shelvingRef.current.add(doc.id)
    const res = await shelveDocument(doc.id)
    shelvingRef.current.delete(doc.id)
    if (!res.ok) {
      setToast({
        message:
          res.error === 'forbidden' ? t('uhShelvedNoPermission') : t('uhShelvedShelveFailed'),
        tone: 'error',
      })
      return
    }
    const title = res.value.document.title || doc.title
    const message = t('uhShelvedToastShelved', { title })
    announce(message)
    setToast({
      message,
      tone: 'ok',
      action: {
        label: t('uhShelvedUndo'),
        onClick: () => {
          void (async () => {
            if (unshelvingRef.current.has(doc.id)) return
            trackUnshelving(doc.id, true)
            const undone = await unshelveDocument(doc.id)
            trackUnshelving(doc.id, false)
            if (undone.ok) {
              const back = t('uhShelvedToastUnshelved', { title })
              announce(back)
              setToast({ message: back, tone: 'ok' })
              refreshAll()
              return
            }
            setToast({
              message:
                undone.error === 'forbidden'
                  ? t('uhShelvedNoPermission')
                  : t('uhShelvedUnshelveFailed'),
              tone: 'error',
            })
          })()
        },
      },
    })
    refreshAll()
  }

  const handleConfirmShelvedTrash = async () => {
    const doc = shelvedTrashTarget
    if (!doc) return
    setShelvedTrashTarget(null)
    const res = await trashShelvedDocument(doc.id)
    if (res.ok) {
      const message = t('uhShelvedToastTrashed', { title: res.value.title || doc.title })
      announce(message)
      setToast({ message, tone: 'ok' })
      refreshAll()
      return
    }
    if (res.error === 'not_found') refreshAll()
    setToast({
      message: res.error === 'forbidden' ? t('uhShelvedNoPermission') : t('uhShelvedTrashFailed'),
      tone: 'error',
    })
  }

  // UNI-2080: a tree node has no level; the folder's menu reads it when it opens (as the web does)
  const folderLevels = useFolderLevels(workspaceId)
  const treeMenuFor = (row: TreeRow): FolderMenuItem[] => {
    const id = row.id
    // the dialog renders inside this pane, which is hidden while My AI / Workbench owns the view
    const newFolder: FolderMenuItem = {
      id: 'new',
      label: id ? t('ufNewSubfolder') : t('ufNewFolder'),
      onSelect: () => {
        onSidebarNavigate?.()
        folderActions.openCreate(id, id !== null)
      },
    }
    if (id === null) return [newFolder]
    const access = treeRowAccess(row, folderLevels.levelOf(id), index, myRole)
    // Mở leads the menu: a viewer's folder still has this read action
    const items: FolderMenuItem[] = [
      {
        id: 'open',
        label: t('dlActOpen'),
        onSelect: () => {
          onSidebarNavigate?.()
          openFolderInWorkspace(id)
        },
      },
    ]
    items.push(...folderContentsItem({ id, title: row.title }))
    if (access.create) items.push(newFolder)
    if (!access.edit) return items
    const parentId = index.get(id)?.parentId ?? null
    items.push(
      { id: 'rename', label: t('ufRename'), onSelect: () => folderActions.startTreeRename(id) },
      {
        id: 'move',
        label: t('ufMoveTo'),
        onSelect: () => {
          onSidebarNavigate?.()
          folderActions.startMove({ id, kind: 'folder', parentId, title: row.title })
        },
      },
    )
    return items
  }

  // UNI-2066: may I create inside this folder: the edit level, or as a human workspace member in a
  // workspace folder even at view level (rename / move / trash keep following the level)
  const canCreateIn = (folder: DocumentsHomeDoc): boolean =>
    canCreateInsideFolder({ ...folder, kind: 'folder' }, index, myRole)

  const folderCardMenuFor = (folder: DocumentsHomeDoc): FolderMenuItem[] => {
    // UNI-2078: a trashed folder card is the web's trash row menu of a folder: Restore | Delete
    // forever, through the row menu's own gates and handlers; no details (not for folders) and no
    // live-folder command (the card of a trashed folder has no Open / Rename / Move / Trash either)
    if (screen === 'trash' || folder.archived === true) {
      return rowMenuFor(folder)
    }
    const canCreate = canCreateIn(folder)
    // Gắn sao / Bỏ gắn sao on every folder card, a viewer's too (web documents-folders-grid)
    const starred = Boolean(folder.favoritedAt)
    const star: FolderMenuItem[] = canFavoriteDocuments()
      ? [
          {
            id: starred ? 'unstar' : 'star',
            label: t(starred ? 'dlActUnstar' : 'dlActStar'),
            onSelect: () => void handleFavorite(folder, !starred),
          },
        ]
      : []
    // Mở leads every row menu (Rules board section 3); a viewer-only folder with nothing else to offer has no menu, the card opens it
    // UNI-2244: every reader gets Share documents inside…, so a viewer-only card has this one entry
    if (folder.canEdit === false && !canCreate) {
      const rest = [...star, ...folderContentsItem(folder)]
      return rest.length === 0
        ? []
        : [
            { id: 'open', label: t('dlActOpen'), onSelect: () => openFolderInWorkspace(folder.id) },
            ...rest,
          ]
    }
    const items: FolderMenuItem[] = [
      { id: 'open', label: t('dlActOpen'), onSelect: () => openFolderInWorkspace(folder.id) },
      ...star,
      ...folderContentsItem(folder),
      {
        id: 'new',
        label: t('ufNewSubfolder'),
        onSelect: () => folderActions.openCreate(folder.id, true, { parentRow: folder }),
      },
    ]
    if (folder.canEdit === false || !folderEditActionsOffered(folder)) return items
    items.push(
      { id: 'rename', label: t('ufRename'), onSelect: () => folderActions.openRename(folder) },
      {
        id: 'move',
        label: t('ufMoveTo'),
        onSelect: () =>
          folderActions.startMove({
            id: folder.id,
            kind: 'folder',
            parentId: currentParentOf(folder),
            title: folder.title,
          }),
      },
    )
    // the web's card menu: Move to trash for the manage level, through the same confirm as a row
    if (folder.canManage === true) {
      items.push({ id: 'trash', label: t('dlActTrash'), onSelect: () => setArchiveTarget(folder) })
    }
    return items
  }

  // where Move says a row sits now: its own parent, else the folder only an open folder view lists
  // (moveStartFolder); `folderId` outlives the view, and a search hit from any depth is not inside it
  const currentParentOf = (doc: DocumentsHomeDoc): string | null =>
    moveStartFolder({
      parentId: doc.parentId,
      subView,
      folderId,
      myFolderId: resolvedMyFolderId,
      query,
    })

  // UNI-2078: Di chuyển of the bulk bar: one folder picker for the selection, then one batch
  const bulkMove = useBulkMove({
    workspaceId,
    screen,
    nodes: tree.status === 'ready' ? tree.nodes : undefined,
    currentParentOf,
    currentDocs: () => selectedDocs,
    refresh: refreshAll,
    onSettled: ({ message, tone }) => {
      setSelected(new Set())
      if (tone === 'ok') announce(message)
      setToast({ message, tone })
    },
  })

  /** the open folder's own menu in its header (UNI-1979): the card menu minus the card, no Share */
  const openFolderMenu = (id: string): FolderMenuItem[] => {
    const node = index.get(id)
    // UNI-2244: the open folder's own Share documents inside…, for every reader
    const items: FolderMenuItem[] = folderContentsItem({ id, title: node?.title ?? '' })
    if (openFolderCreatable) {
      items.push({
        id: 'new',
        label: t('ufNewSubfolder'),
        onSelect: () => {
          const parentRow = folderRowRef.current.get(id)
          folderActions.openCreate(id, true, parentRow ? { parentRow } : undefined)
        },
      })
    }
    // the level of the open folder is known from the card it was opened by (unknown = offered)
    if (!node || id === resolvedMyFolderId || folderEditableRef.current.get(id) === false) {
      return items
    }
    items.push(
      {
        id: 'rename',
        label: t('ufRename'),
        onSelect: () => folderActions.openRename({ id, title: node.title }),
      },
      {
        id: 'move',
        label: t('ufMoveTo'),
        onSelect: () =>
          folderActions.startMove({
            id,
            kind: 'folder',
            parentId: node.parentId,
            title: node.title,
          }),
      },
    )
    // as on the card: only a folder known to be manageable (opened from its card) offers the trash
    if (folderManageRef.current.get(id) === true) {
      items.push({
        id: 'trash',
        label: t('dlActTrash'),
        onSelect: () =>
          setArchiveTarget({
            id,
            workspaceId,
            title: node.title,
            format: null,
            updatedAt: '',
            kind: 'folder',
            parentId: node.parentId,
          }),
      })
    }
    return items
  }

  const headerMenuItems = folderId ? openFolderMenu(folderId) : []

  // UNI-2047 A4: every row menu comes from the shared rules (doclist/row-menu.ts): the model owns
  // order, permissions, the delete-last rule; this host only says what it can run
  const rowMenuFor = (doc: DocumentsHomeDoc): FolderMenuItem[] => {
    const items: FolderMenuItem[] = buildRowMenu({
      screen,
      doc,
      label: t,
      offlineLabel: offlineToggle.labelOf(doc.id),
      // UNI-2066: a folder row takes a new subfolder by the create rule (the level, or a human member
      // in a workspace folder); an unknown level stays out, as rename and move do
      ...(doc.kind === 'folder'
        ? {
            canCreateInside:
              doc.canEdit === true ||
              canCreateInsideFolder({ ...doc, kind: 'folder', canEdit: false }, index, myRole),
          }
        : {}),
      run: {
        open: () => void openDoc(doc),
        // a new folder is made in this workspace: not inside a folder of another one
        ...(doc.kind === 'folder' && !inOtherWorkspace(doc, workspaceId)
          ? {
              'new-subfolder': () => folderActions.openCreate(doc.id, true, { parentRow: doc }),
            }
          : {}),
        offline: () =>
          offlineToggle.toggle({
            documentId: doc.id,
            workspaceId: doc.workspaceId ?? workspaceId,
            name: doc.title,
          }),
        // as the web: a file of Từ workspace khác is downloaded from its row
        ...(otherView && zipAvailable ? { download: () => void downloadRows([doc]) } : {}),
        // no entry when this shell has no Share bridge (a stale preload)
        ...(shareAvailable ? { share: () => openRowShare(doc) } : {}),
        ...(shareAvailable && doc.kind === 'folder'
          ? { 'share-contents': () => openFolderContents(doc) }
          : {}),
        ...(docHistoryAvailable ? { logs: () => setLogsRow(doc) } : {}),
        ...(docHistoryAvailable ? { versions: () => setVersionsRow(doc) } : {}),
        'copy-link': () => void handleCopyLink(doc),
        rename: () => setDocRename({ doc, error: null, busy: false }),
        move: () =>
          folderActions.startMove({
            id: doc.id,
            kind: doc.kind === 'folder' ? 'folder' : 'file',
            parentId: currentParentOf(doc),
            title: doc.title,
            workspaceId: doc.workspaceId,
          }),
        // no entry when this shell has no copy IPC or the deployment has no copy route
        ...(docCopy.available ? { duplicate: () => docCopy.open(doc) } : {}),
        // UNI-2047 B6: no entry when this shell has no star IPC
        ...(canFavoriteDocuments()
          ? {
              star: () => void handleFavorite(doc, true),
              unstar: () => void handleFavorite(doc, false),
            }
          : {}),
        shelve: () => void handleShelve(doc),
        unshelve: () => void handleUnshelve(doc),
        // both confirm first: the dialog of the screen the row is on
        trash: () => (screen === 'shelved' ? setShelvedTrashTarget(doc) : setArchiveTarget(doc)),
        restore: () => void handleRestoreDoc(doc),
        // UNI-2078: no entry when this shell has no purge call; the dialog asks first
        ...(docPurge.available ? { purge: () => docPurge.open(doc) } : {}),
        details: () => showDetails(doc),
      },
    })
    // one Download at a time, as the bulk bar
    return zipBusy
      ? items.map((item) => (item.id === 'download' ? { ...item, disabled: true } : item))
      : items
  }

  const handleCopyLink = async (doc: DocumentsHomeDoc) => {
    // UNI-3045: the slug the answer of Recent gave stands before the shell's list, which may be
    // older; the organization is the chosen workspace's
    const here = workspaces.find((ws) => ws.id === workspaceId)
    const named =
      !doc.noSeat && doc.workspaceSlug && here
        ? { ...here, id: doc.workspaceId, slug: doc.workspaceSlug }
        : null
    // a row of a workspace one is not in has no address there: this workspace's opens it (web)
    const own = !doc.noSeat && (named || workspaces.some((ws) => ws.id === doc.workspaceId))
    const known = named ? [named] : workspaces
    const copied = await copyDocLink(known, own ? doc.workspaceId : workspaceId, doc.id)
    const message = t(copied ? 'dlLinkCopied' : 'dlLinkCopyFailed')
    if (copied) announce(message)
    setToast({ message, tone: copied ? 'ok' : 'error' })
  }

  // the row's Xem chi tiết: the properties panel beside the table (read-only, one at a time)
  const detailsRequest = useRef(0)
  const [details, setDetails] = useState<{ id: string; title: string; load: DocInfoLoad } | null>(
    null,
  )
  const showDetails = (doc: DocumentsHomeDoc) => {
    const request = ++detailsRequest.current
    setDetails({ id: doc.id, title: doc.title, load: { status: 'loading' } })
    void loadDocProperties(doc.id).then((result) => {
      if (request !== detailsRequest.current) return
      setDetails({
        id: doc.id,
        title: doc.title,
        load: result.ok
          ? { status: 'ready', info: result.value }
          : { status: 'error', error: result.error },
      })
    })
  }
  const closeDetails = () => {
    detailsRequest.current++
    setDetails(null)
  }

  const shelfActionsFor = (doc: DocumentsHomeDoc) => {
    if (!canManageShelved(doc)) return null
    const busy = unshelving.has(doc.id)
    return (
      <button
        type="button"
        className="btn btn-secondary dh-shelved-unshelve"
        aria-label={t('uhShelvedUnshelveItem', { title: doc.title })}
        disabled={busy}
        aria-busy={busy || undefined}
        onClick={() => void handleUnshelve(doc)}
      >
        {t('uhShelvedUnshelve')}
      </button>
    )
  }

  // the trash row's Khôi phục before its "…": the same entry the menu has, so the same permission
  const trashActionsFor = (doc: DocumentsHomeDoc) => {
    if (doc.canManage !== true) return null
    const busy = restoring.has(doc.id)
    return (
      <button
        type="button"
        className="btn btn-secondary dh-trash-restore"
        aria-label={`${t('dlActRestore')} ${doc.title}`}
        disabled={busy}
        aria-busy={busy || undefined}
        onClick={() => void handleRestoreDoc(doc)}
      >
        <MenuIcon id="restore" />
        {t('dlActRestore')}
      </button>
    )
  }

  // the second line under a name: the shelf's folder line, a search hit's path, or the workspace
  // a shared-with-me row lives in
  const sublineFor = (doc: DocumentsHomeDoc): DocSubline | null => {
    if (shelfView) {
      const full =
        doc.path && doc.path.length > 0
          ? doc.path.map((crumb) => crumb.title).join(' › ')
          : t('uhShelvedPathRoot')
      return { short: full, full }
    }
    if (doc.path) {
      const hit = shortPath(
        labelMyFolderPath(doc.path, resolvedMyFolderId, myFolderLabel),
        t('ufRoot'),
      )
      return { short: hit.short, full: hit.full, path: true }
    }
    // as the web, on every collection screen: the folder the document sits in; nothing for the
    // root, and a folder the loaded tree does not hold is not guessed
    if (subView === 'workspace' || subView === 'my-folder') return null
    // UNI-3045: a Recent row of another workspace has no folder here; its workspace stands there
    if (subView === 'recent' && inOtherWorkspace(doc, workspaceId)) {
      const name = doc.workspaceName
      return name ? { short: name, full: name } : null
    }
    const parent = doc.parentId ? index.get(doc.parentId)?.title : undefined
    return parent ? { short: parent, full: parent } : null
  }

  // At the root, in My Folder and in a folder the cards stand in the folder tree's order, as the web's
  // (the children route sends no position); elsewhere by position, or by name when the table sorts so.
  const treeLevel = query.length === 0 && (subView === 'workspace' || subView === 'my-folder')
  const folderOrder = docSort?.column === 'name' ? 'name' : 'recent'
  const folderDesc = folderOrder === 'name' && docSort?.dir === 'desc'
  // UNI-2205: the search IPC takes the Type picks only, so Người sửa / Cập nhật narrow the search
  // hits here on folders and documents alike (matching the web, which combines all filters with q);
  // on Gần đây (KLV-6) and Được chia sẻ với tôi (KLV-9) the query filters the loaded screen rows
  // client-side by folded title.
  const { folders: allFolders, files } = useMemo(() => {
    // My Folder as a row reads its local name, as the web's, and is searched by it
    const rows = page.items.map((doc) => (isMyFolder(doc) ? { ...doc, title: myFolderLabel } : doc))
    const named =
      query.length > 0
        ? screenScopedQuery
          ? rows.filter((doc) => docMatchesQuery(doc, query))
          : rows.filter((doc) => docMatchesUpdated(doc, wireFilters))
        : rows
    const marked = named.map((doc) => {
      const at = inOtherWorkspace(doc, workspaceId)
        ? otherStars.get(doc.id)
        : stars.ws === workspaceId
          ? stars.at.get(doc.id)
          : undefined
      // Recent says it all: a row of another workspace, and of one the person is not in
      // (shared-with-me keeps its commands)
      const seated = subView === 'recent' ? seatRecentDoc(doc, workspaceId) : doc
      return at === undefined ? seated : { ...seated, favoritedAt: at }
    })
    // only the home and a folder draw cards; a collection screen lists its folders among the
    // files, as the web's
    if (subView !== 'workspace' && subView !== 'my-folder') return { folders: [], files: marked }
    const split = splitAndSortItems(marked, folderOrder, dateLocale)
    // the index was built walking the tree, so its key order is the tree's
    const rank = new Map([...index.keys()].map((id, at) => [id, at]))
    const rankOf = (id: string) => rank.get(id) ?? Number.MAX_SAFE_INTEGER
    const ordered = treeLevel
      ? [...split.folders].sort((a, b) => rankOf(a.id) - rankOf(b.id))
      : folderDesc
        ? [...split.folders].reverse()
        : split.folders
    return { folders: myFolderFirst(ordered), files: split.files }
  }, [
    page.items,
    query,
    screenScopedQuery,
    wireFilters,
    folderOrder,
    folderDesc,
    dateLocale,
    treeLevel,
    subView,
    index,
    stars,
    otherStars,
    workspaceId,
    myFolderLabel,
  ])
  // Q0: the tree level (workspace root, My Folder, an open folder) keeps its cards, they navigate;
  // on a flat list the same switch as the rows hides them under a Type pick
  const folders = folderCardsUnderTypePick(
    allFolders,
    filters.types,
    subView === 'workspace' || subView === 'my-folder',
    TYPE_PICK_HIDES_FOLDERS,
  )

  // UNI-1961: the table's rows: the documents, or on Từ nơi khác the source files, where the home
  // filters the server could not apply to them run here (the web's use-documents-library.ts).
  // The table orders them itself (UNI-2047: header sort); the shelf lists folders as rows too.
  const tableRows = useMemo<DocumentsHomeTableRow[]>(() => {
    // every row is the server's answer to the Type picks; only the Q0 switch (folder rows of a flat
    // list under a pick) runs here, and on the shelf Người sửa / Cập nhật run on what is loaded
    const typed = (rows: DocumentsHomeTableRow[]) =>
      rowsUnderTypePick(rows, filters.types, TYPE_PICK_HIDES_FOLDERS)
    // UNI-3045: documents and files in the server's order; a document row is the loaded one, so a
    // rename or a star shows on it
    if (otherView) {
      const byId = new Map(files.map((doc) => [doc.id, doc]))
      return (page.other ?? []).flatMap((entry): DocumentsHomeTableRow[] => {
        if (entry.kind === 'file') return [{ type: 'source', id: entry.id, source: entry.source }]
        const doc = byId.get(entry.id)
        return doc ? [{ type: 'doc', id: doc.id, doc }] : []
      })
    }
    // Từ nơi khác: the source files alone; Người sửa / Cập nhật run on what is loaded
    if (elsewhereView) {
      return typed(
        sources.items
          .filter((source) => sourceMatchesFilters(source, wireFilters))
          .map((source) => ({ type: 'source' as const, id: `source:${source.id}`, source })),
      )
    }
    if (shelfView) {
      return typed(
        filterByShelver(page.items, shelvedBy)
          .filter((doc) => docMatchesUpdated(doc, wireFilters))
          .map((doc) => ({ type: 'doc' as const, id: doc.id, doc })),
      )
    }
    // Gắn sao: the favorites route reads the type only, so the two filters narrow what is loaded
    if (starredView) {
      return typed(
        files
          .filter((doc) => docMatchesUpdated(doc, wireFilters))
          .map((doc) => ({ type: 'doc' as const, id: doc.id, doc })),
      )
    }
    const docRow = (doc: DocumentsHomeDoc) => ({ type: 'doc' as const, id: doc.id, doc })
    const docRows = typed(files.map(docRow))
    if (!rootSources || sources.key !== sourcesKey) return docRows
    // the root: the files join the documents; a minutes page is a document already
    const rootFiles = sources.items.filter((source) => !source.documentId)
    const sourceRow = (source: UniworkSourceFile) => ({
      type: 'source' as const,
      id: `source:${source.id}`,
      source,
    })
    const sourceRows = typed(
      rootFiles.filter((source) => sourceMatchesFilters(source, wireFilters)).map(sourceRow),
    )
    // the documents stop at the last file loaded, whether or not the filters keep it (web)
    const lastFile = rootFiles[rootFiles.length - 1]
    const order = effectiveSort('workspace', docSort, false)
    const lastDoc = page.items[page.items.length - 1]
    return [
      ...rowsWithin(
        docRows,
        sources.nextCursor && lastFile ? sourceRow(lastFile) : undefined,
        order,
      ),
      ...rowsWithin(sourceRows, page.nextCursor && lastDoc ? docRow(lastDoc) : undefined, order),
    ]
  }, [
    shelfView,
    starredView,
    elsewhereView,
    otherView,
    page.other,
    shelvedBy,
    files,
    page.items,
    page.nextCursor,
    sources,
    sourcesKey,
    rootSources,
    docSort,
    wireFilters,
    filters.types,
  ])

  const otherFacts = useMemo(
    () => new Map((page.other ?? []).map((entry) => [entry.id, entry.facts])),
    [page.other],
  )

  // UNI-2205 (KLF-1 / KLV-6 / KLV-9): while a query is active and client-side filtering hides every
  // hit of the loaded pages (or on Gần đây / Được chia sẻ với tôi, where the query narrows the
  // screen's list client-side), auto-load the next page up to 10 pages so matches on later pages
  // show without a false empty state.
  const clientFilteredSearch =
    query.length > 0 &&
    (screenScopedQuery ||
      filters.updatedBy.trim() !== '' ||
      filters.updatedPreset !== 'any' ||
      (shelfView && shelvedBy !== null))
  // the shelf draws no folder cards (its folders are table rows), so only its rows count there
  const shownCount = shelfView ? tableRows.length : folders.length + tableRows.length
  const autoLoadingSearchPages =
    query.length > 0 &&
    (page.status === 'loading' ||
      (clientFilteredSearch &&
        page.status === 'ready' &&
        page.nextCursor !== null &&
        !page.moreError &&
        (screenScopedQuery
          ? page.loadedPages < MAX_AUTO_SEARCH_PAGES || page.loadingMore
          : (shownCount === 0 && page.loadedPages < MAX_AUTO_SEARCH_PAGES) ||
            (shownCount === 0 && page.loadingMore))))
  useEffect(() => {
    if (!clientFilteredSearch) return
    if (page.seq !== listSeqRef.current) return
    if (page.status !== 'ready' || !page.nextCursor || page.moreError) return
    if (page.loadedPages >= MAX_AUTO_SEARCH_PAGES) return
    if (!screenScopedQuery && shownCount > 0) return
    if (!page.loadingMore) loadMore()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientFilteredSearch, screenScopedQuery, shownCount, page])
  // UNI-2047: the selection and the bulk bar act on the rows the person sees, not on everything
  // loaded: the shelf's Lưu trữ bởi and the source rows narrow the table
  const visibleDocs = useMemo(
    () => tableRows.flatMap((row) => (row.type === 'doc' ? [row.doc] : [])),
    [tableRows],
  )
  useEffect(() => {
    setSelected((prev) => pruneSelection(prev, visibleDocs))
    // another row leaving keeps the anchor; the anchor row itself leaving drops it
    if (!visibleDocs.some((doc) => doc.id === rangeAnchor.current)) rangeAnchor.current = null
  }, [visibleDocs, setSelected, rangeAnchor])
  const selectedDocs = useMemo(() => selectedDocsOf(visibleDocs, selected), [visibleDocs, selected])

  // the web's sidebar order: the collections on top, Từ nơi khác as its own section below the
  // folders (UNI-2047), Lưu trữ and Thùng rác in the footer dock; Chia sẻ is one row whose screen
  // has the "Bởi tôi" list as a tab (UNI-3045)
  const [navEntries, dockEntries] = useMemo(() => {
    const entries = visibleDocumentsHomeNavEntries()
    const dock = entries.filter((entry) => entry.id === 'archive' || entry.id === 'trash')
    const nav = entries.filter(
      (entry) => !['archive', 'trash', 'elsewhere', 'shared-by-me'].includes(entry.id),
    )
    return [nav, dock]
  }, [])

  const currentHeadingSpec = useMemo<
    { kind: 'literal'; text: string } | { kind: 'key'; key: StringKey }
  >(() => {
    if (subView === 'workspace' && folderId) {
      const node = index.get(folderId)
      if (node) {
        return {
          kind: 'literal',
          text: folderId === resolvedMyFolderId ? myFolderLabel : node.title,
        }
      }
      const lastCrumb = shownPath[shownPath.length - 1]
      if (lastCrumb) return { kind: 'literal', text: lastCrumb.title }
    }
    // Chia sẻ is one screen with two tabs, so switching tabs never renames it (web)
    if (subView === 'shared-with-me' || subView === 'shared-by-me') {
      return { kind: 'key', key: 'uhNavShared' }
    }
    return { kind: 'key', key: getDocumentsHomeNavEntry(subView).labelKey }
  }, [subView, folderId, index, resolvedMyFolderId, myFolderLabel, shownPath])
  const driveFolder = drive.scope.kind === 'folder' ? drive.scope.folder : null
  // one module picked in Từ nơi khác names the page (web)
  const pickedSource =
    subView === 'elsewhere' ? ELSEWHERE_SOURCES.find((row) => row.source === elsewhereSource) : null
  const currentHeading =
    subView === 'google-drive'
      ? driveFolder
        ? driveFolderLabel(driveFolder, t)
        : drive.selectedConnection
          ? t('uhNavDriveAccount', { email: drive.selectedConnection.googleEmail })
          : t('uhNavGoogleDrive')
      : pickedSource
        ? t(pickedSource.labelKey)
        : currentHeadingSpec.kind === 'literal'
          ? currentHeadingSpec.text
          : t(currentHeadingSpec.key)
  const emptyMessageKey = useMemo<StringKey | null>(() => {
    if (query.length > 0) return null
    if (hasActiveFilters(filters) || (subView === 'recent' && recentSegment !== 'all')) {
      return 'uhEmptyFiltered'
    }
    switch (subView) {
      case 'my-folder':
        return 'uhEmptyMyFolder'
      case 'recent':
        return 'uhEmptyRecent'
      case 'starred':
        return 'uhEmptyStarred'
      case 'shared-with-me':
        return 'uhEmptySharedWithMe'
      case 'shared-by-me':
        return 'uhEmptySharedByMe'
      case 'trash':
        return 'uhEmptyTrash'
      case 'elsewhere':
        return 'dlElsewhereEmpty'
      case 'other-workspaces':
        return otherSource ? 'dlOtherEmptySource' : 'dlOtherEmpty'
      case 'workspace':
      default:
        return folderId ? 'uhEmptyFolder' : 'uhEmptyWorkspace'
    }
  }, [query, filters, subView, folderId, recentSegment, otherSource])
  // a search has its own empty state (ListState); every other list says what it lacks, as the
  // web's documents-empty-copy.tsx: a title, a line under it, and in a folder a new folder
  const emptyFolderId =
    subView === 'workspace' ? folderId : subView === 'my-folder' ? resolvedMyFolderId : null
  const emptyOutsideFolders =
    emptyMessageKey === 'uhEmptyWorkspace' && folders.length > 0 && folderId === null
  const emptyMessage = emptyOutsideFolders
    ? t('uhEmptyOutsideTitle')
    : emptyMessageKey
      ? t(emptyMessageKey)
      : ''
  const emptyHintKey: StringKey | null = emptyOutsideFolders
    ? 'uhEmptyOutsideHint'
    : emptyMessageKey === 'uhEmptyWorkspace' ||
        emptyMessageKey === 'uhEmptyFolder' ||
        emptyMessageKey === 'uhEmptyMyFolder'
      ? openFolderCreatable
        ? 'uhEmptyUploadHint'
        : 'uhEmptyViewOnly'
      : emptyMessageKey === 'uhEmptyRecent'
        ? 'uhEmptyRecentHint'
        : emptyMessageKey === 'uhEmptyStarred'
          ? 'uhEmptyStarredHint'
          : emptyMessageKey === 'uhEmptySharedWithMe'
            ? 'uhEmptySharedWithMeHint'
            : emptyMessageKey === 'uhEmptySharedByMe'
              ? 'uhEmptySharedByMeHint'
              : emptyMessageKey === 'uhEmptyTrash'
                ? 'uhEmptyTrashHint'
                : emptyMessageKey === 'dlOtherEmpty' || emptyMessageKey === 'dlOtherEmptySource'
                  ? 'dlOtherEmptyHint'
                  : null
  // the web's hideDocuments: folder cards on screen are what this place or this search holds, so
  // no empty list stands under them (the home says instead that nothing sits outside its folders)
  const hideDocuments =
    !shelfView &&
    folders.length > 0 &&
    tableRows.length === 0 &&
    (query.length > 0 ||
      (!hasActiveFilters(filters) &&
        !(subView === 'workspace' && folderId === null) &&
        !(subView === 'recent' && recentSegment !== 'all')))
  // beside an open folder's name, as the web: its latest editors and how many items it holds
  const headCount =
    folderId !== null && page.status === 'ready' && query.length === 0
      ? folders.length + tableRows.length
      : null
  const headEditors = latestEditorsOf(headCount === null ? [] : tableRows)
  // the web's line under a filled folder: a dashed row while it holds few items, else one sentence
  const dropNote =
    !libraryEnabled ||
    query.length > 0 ||
    hasActiveFilters(filters) ||
    folders.length + tableRows.length === 0 ||
    (tableRows.length === 0 && page.status !== 'ready')
      ? null
      : emptyFolderId !== null &&
          page.nextCursor === null &&
          folders.length + tableRows.length <= DROP_ROW_MAX_ITEMS
        ? 'row'
        : tableRows.length > 0
          ? 'hint'
          : null

  const treeSelectedKey = useMemo(() => {
    if (sidebarIdle) return '\u0000none'
    if (subView === 'my-folder' && resolvedMyFolderId) return resolvedMyFolderId
    if (subView === 'workspace') return folderId ?? ROOT_KEY
    return '\u0000none'
  }, [sidebarIdle, subView, resolvedMyFolderId, folderId])

  const myFolderStandInCurrent = !sidebarIdle && subView === 'my-folder'
  const hasMyFolderNode = Boolean(myFolderIdOf(tree.nodes))
  const driveSidebarRows = drive.sidebarState.visible ? (
    <DriveSidebarRows
      state={drive.sidebarState}
      active={!sidebarIdle && subView === 'google-drive'}
      selectedAccountId={drive.selectedAccountId}
      selectedFolderKey={drive.selectedFolderKey}
      expanded={expanded.has(DRIVE_NODE_KEY)}
      expandedAccountIds={new Set(expandedDriveAccountIds)}
      folderTree={drive.folderTree}
      onNameFolder={nameDriveFolder}
      onToggle={() =>
        setExpanded((prev) => {
          const next = new Set(prev)
          if (!next.delete(DRIVE_NODE_KEY)) next.add(DRIVE_NODE_KEY)
          return next
        })
      }
      onToggleAccount={(connectionId) =>
        setExpanded((prev) => {
          const next = new Set(prev)
          const key = driveAccountKey(connectionId)
          if (!next.delete(key)) next.add(key)
          return next
        })
      }
      onSelect={(accountId) => {
        onSidebarNavigate?.()
        openDrive(accountId)
      }}
      onSelectFolder={(connectionId, folderKey) => {
        onSidebarNavigate?.()
        openDrive(connectionId, folderKey)
      }}
    />
  ) : null

  // the tree has no root row (and so no root menu): as on the web, the "+" and the workspace folder
  // node's "New folder" both make a top-level folder, for every role that sees them
  function createFolderAtRoot(): void {
    onSidebarNavigate?.()
    folderActions.openCreate(null, false)
  }

  const navRow = (entry: DocumentsHomeNavEntry, dock: boolean) => {
    const shared = entry.id === 'shared-with-me'
    const isActive =
      !sidebarIdle &&
      (entry.id === 'workspace' && subView === 'other-workspaces'
        ? true
        : (subView === entry.id || (shared && subView === 'shared-by-me')) &&
          (entry.id !== 'workspace' || folderId === null))
    return (
      <button
        key={entry.id}
        type="button"
        className={`${dock ? 'dh-dock-item' : 'dh-nav-item'} nav-item${isActive ? ' active' : ''}`}
        data-nav={entry.id}
        aria-current={isActive ? 'page' : undefined}
        onClick={() => {
          onSidebarNavigate?.()
          selectSubView(entry.id)
        }}
      >
        <SubNavIcon id={entry.id} />
        <span className="dh-nav-label">{t(shared ? 'uhNavShared' : entry.labelKey)}</span>
        {entry.id === 'starred' && starCount > 0 && (
          <span className="dh-nav-count">{starCount}</span>
        )}
      </button>
    )
  }

  const sidebarScroll = (
    <div className="dh-sidebar-wrap">
      <nav className="dh-subnav home-area-nav" aria-label={t('ufAreaUniwork')}>
        {navEntries.map((entry) => navRow(entry, false))}
      </nav>
      {/* RV-14 / VS-9: the wrap is the one scroller; nav, folders and sources scroll together (as the web) */}
      <div className="dh-sidebar-folders">
        <div className="dh-sidebar-head">
          <span className="dh-sidebar-label">{t('uhSidebarFolders')}</span>
          <button
            type="button"
            className="dh-sidebar-add"
            aria-label={t('uhNewFolder')}
            title={t('uhNewFolder')}
            onClick={createFolderAtRoot}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
        </div>
        <div className="dh-sidebar-tree">
          {/* My Folder lives in the tree; until the server has created it, this row stands in its place and creates it. */}
          {tree.status !== 'loading' && !hasMyFolderNode && (
            <button
              type="button"
              data-my-folder-standin=""
              className={`uwf-tree-row dh-my-folder-standin${myFolderStandInCurrent ? ' selected' : ''}`}
              aria-current={myFolderStandInCurrent ? 'page' : undefined}
              onClick={() => {
                onSidebarNavigate?.()
                selectSubView('my-folder')
              }}
            >
              <span className="uwf-twisty" aria-hidden="true" />
              <MyFolderGlyph />
              <span className="uwf-tree-text">
                <span className="uwf-tree-title" title={myFolderLabel}>
                  {myFolderLabel}
                </span>
              </span>
            </button>
          )}
          {!(tree.status === 'ready' && hasMyFolderNode) && driveSidebarRows}
          {tree.status === 'loading' && (
            <p className="uwf-side-state" role="status">
              {t('uwPickLoading')}
            </p>
          )}
          {tree.status === 'error' && (
            <div className="uwf-side-state" role="alert">
              <p>{t('ufTreeError')}</p>
              <button type="button" className="btn btn-secondary" onClick={refreshAll}>
                {t('acctRetry')}
              </button>
            </div>
          )}
          {tree.status === 'ready' && (
            <UniworkFolderTree
              idPrefix={`${uid}-tree`}
              hideRoot
              afterFirstRootRow={hasMyFolderNode ? driveSidebarRows : undefined}
              workspaceNode={{
                // the node's only entry, offered wherever the "+" above is (as the web at the root)
                menu: [{ id: 'new', label: t('ufCreateFolder'), onSelect: createFolderAtRoot }],
              }}
              nodes={tree.nodes}
              label={t('ufTreeLabel')}
              expanded={expanded}
              onExpandedChange={setExpanded}
              selectedKey={treeSelectedKey}
              onOpen={(id) => {
                onSidebarNavigate?.()
                openFolderInWorkspace(id)
              }}
              menuFor={treeMenuFor}
              onMenuIntent={(row, focus) => {
                // My Folder is the caller's own: its menu needs no level; a bare focus asks only while the level is unknown
                if (!row.id || isMyFolder(row)) return
                if (focus && folderLevels.levelOf(row.id) !== undefined) return
                folderLevels.load(row.id)
              }}
              rename={folderActions.treeRename}
              onRenameSave={(id, value) =>
                folderActions.saveTreeRename(id, value, index.get(id)?.title ?? '')
              }
              onRenameCancel={folderActions.cancelTreeRename}
              onRenameEdit={folderActions.clearTreeRenameError}
            />
          )}
        </div>
      </div>
      {sourcesAvailable && (
        <div className="dl-side-sources" role="group" aria-labelledby={`${uid}-side-sources`}>
          <div className="dh-sidebar-head">
            <span className="dh-sidebar-label" id={`${uid}-side-sources`}>
              {t('dlNavElsewhere')}
            </span>
          </div>
          <div className="dl-side-tiles">
            {ELSEWHERE_SOURCES.map((row) => {
              const current =
                !sidebarIdle && subView === 'elsewhere' && elsewhereSource === row.source
              return (
                <button
                  key={row.source}
                  type="button"
                  className="dl-side-module"
                  data-source={row.source}
                  aria-label={t(row.labelKey)}
                  title={t(row.labelKey)}
                  aria-current={current ? 'page' : undefined}
                  onClick={() => {
                    onSidebarNavigate?.()
                    openElsewhere(row.source)
                  }}
                >
                  <span
                    className={`dl-side-tile tone-${row.tone}`}
                    data-tone={row.tone}
                    aria-hidden="true"
                  >
                    <SourceGlyph source={row.source} />
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )

  const sidebarContent = (
    <div className="dh-side">
      {sidebarScroll}
      <div className="dh-dock home-area-nav" role="group" aria-label={t('uhSidebarDock')}>
        {dockEntries.map((entry) => navRow(entry, true))}
      </div>
    </div>
  )

  const [openMenuId, setOpenMenuId] = useState<string | null>(null)
  const nameDialog = folderActions.nameDialog
  // an open folder (not searching): the breadcrumb leaf is its one title, the actions share the row
  const folderHeader =
    subView === 'workspace' && folderId !== null && !query && shownPath.length > 0
  // the recent-canvas layout: subtitle under the title, a search named after the screen, "Mở tiếp"
  // above the list (the app keeps its own Tải lên / Tạo mới / Tạo nhanh, which the board does not draw)
  const recentView = subView === 'recent'
  const driveView = subView === 'google-drive'
  const searchLabel =
    recentView || driveView
      ? t('dlSearchIn', { name: currentHeading })
      : t(otherView ? 'dlOtherSearch' : 'uhSearchPlaceholder')
  const subtitleKey: StringKey | null = recentView
    ? 'dlRecentSubtitle'
    : subView === 'starred'
      ? 'dlStarredSubtitle'
      : subView === 'elsewhere'
        ? 'dlElsewhereSubtitle'
        : driveView
          ? drive.selectedConnection
            ? drive.brokenAccount
              ? 'uhDriveSubtitleBroken'
              : 'uhDriveSubtitleAccount'
            : 'uhDriveSubtitleAll'
          : null
  // Recent is on its default sort (Lần mở gần nhất, newest first)
  const recentDefaultSort = !docSort || (docSort.column === 'activity' && docSort.dir === 'desc')
  const continueDocs =
    recentView &&
    recentDefaultSort &&
    !query &&
    !hasActiveFilters(filters) &&
    recentSegment === 'all'
      ? continueDocsOf(page.status === 'error' ? [] : page.items).map((doc) =>
          seatRecentDoc(doc, workspaceId),
        )
      : []

  // as the web, the search stands at the right end of the filter row
  const searchBox = (
    <div className="dh-search-box" role="search">
      <svg
        className="dh-search-icon"
        width="15"
        height="15"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </svg>
      <input
        ref={searchInputRef}
        className="dh-search-input uwf-own-search"
        type="search"
        aria-label={searchLabel}
        placeholder={searchLabel}
        value={searchDraft}
        maxLength={otherView ? OTHER_SEARCH_MAX_LENGTH : undefined}
        spellCheck={false}
        onChange={(e) => setSearchDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && searchDraft) {
            e.preventDefault()
            e.stopPropagation()
            setSearchDraft('')
          }
        }}
      />
      {searchDraft && (
        <button
          type="button"
          className="dh-search-clear"
          aria-label={t('searchClear')}
          onClick={() => {
            setSearchDraft('')
            focusSearch()
          }}
        >
          ×
        </button>
      )}
    </div>
  )

  return (
    <div
      className={`dh-home uwf-browser uwf-pane${sidebarHost !== undefined ? ' has-sidebar-host' : ''}`}
    >
      {sidebarHost !== undefined
        ? sidebarHost
          ? createPortal(sidebarContent, sidebarHost)
          : null
        : sidebarContent}

      <div className="dh-main uwf-main" {...zoneHandlers}>
        {libraryDrop.over && <DropOverlay targetLabel={dropTargetLabel} box={libraryDrop.over} />}
        <div
          className={`dh-toolbar${folderHeader || (driveFolder && drive.selectedConnection) ? ' dh-toolbar-folder' : ''}`}
        >
          {driveFolder && drive.selectedConnection ? (
            <DriveFolderCrumbs
              accountEmail={drive.selectedConnection.googleEmail}
              folderLabel={currentHeading}
              onOpenDrive={() => openDrive(null)}
              onOpenAccount={() => openDrive(drive.selectedConnection?.id ?? null)}
              onNameFolder={
                nameDriveFolder &&
                drive.canNameFolders &&
                !drive.brokenAccount &&
                drive.status === 'ready' &&
                !driveFolder.name
                  ? () => nameDriveFolder(drive.selectedConnection?.id ?? '', driveFolder.key)
                  : undefined
              }
            />
          ) : otherView ? (
            <BrowserCrumbs
              path={[{ id: 'other-workspaces', title: currentHeading }]}
              rootTitle={t('uhNavWorkspace')}
              onOpen={() => selectSubView('workspace')}
            />
          ) : folderHeader && folderId !== null ? (
            <BrowserCrumbs
              path={shownPath}
              rootTitle={t('uhNavWorkspace')}
              onOpen={openFolderInWorkspace}
              leafActions={
                <>
                  {folderId !== resolvedMyFolderId && openFolderEditable && (
                    <button
                      type="button"
                      className="uwf-crumb-rename"
                      aria-label={t('ufRename')}
                      title={t('ufRename')}
                      onClick={() =>
                        folderActions.openRename({
                          id: folderId,
                          title: index.get(folderId)?.title ?? currentHeading,
                        })
                      }
                    >
                      <svg
                        width="14"
                        height="14"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.75"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M12 20h9" />
                        <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
                      </svg>
                    </button>
                  )}
                  {headerMenuItems.length > 0 && (
                    <FolderMenu
                      label={t('ufActionsFor', { name: currentHeading })}
                      items={headerMenuItems}
                      dataFor="open-folder"
                      tabbable
                      open={openMenuId === 'open-folder'}
                      onOpenChange={(o) => setOpenMenuId(o ? 'open-folder' : null)}
                    />
                  )}
                  {headCount !== null && (
                    <span className="dh-head-meta">
                      {headEditors.length > 0 && (
                        <span
                          className="dh-head-faces"
                          role="group"
                          aria-label={t('ufHeadEditors', {
                            names: headEditors.map((e) => e.name).join(', '),
                          })}
                        >
                          {headEditors.map((e) => (
                            <Person
                              key={e.name}
                              name={e.name}
                              avatarUrl={e.avatarUrl}
                              userId={e.userId}
                              faceOnly
                            />
                          ))}
                        </span>
                      )}
                      <span className="dh-head-count">
                        {t(headCount === 1 ? 'ufHeadItemsOne' : 'ufHeadItemsOther', {
                          n: headCount,
                        })}
                      </span>
                    </span>
                  )}
                </>
              }
            />
          ) : (
            <div className={`dh-title-group${subtitleKey ? ' dh-title-stack' : ''}`}>
              <h1
                ref={titleRef}
                className="dh-title"
                dir="auto"
                tabIndex={-1}
                title={currentHeading}
              >
                {currentHeading}
              </h1>
              {subView === 'trash' && <TrashHelp />}
              {subtitleKey && (
                <p className="dh-subtitle" title={t(subtitleKey)}>
                  {t(subtitleKey)}
                </p>
              )}
            </div>
          )}
          {!folderHeader && !(driveFolder && drive.selectedConnection) && (
            <div className="dh-toolbar-spacer" />
          )}
          {(subView === 'shared-with-me' || subView === 'shared-by-me') && (
            <SharedTabs
              key={workspaceId}
              workspaceId={workspaceId}
              value={subView}
              count={
                page.status === 'ready' &&
                page.seq === countRequestRef.current.seq &&
                countRequestRef.current.of === `${workspaceId} ${subView}`
                  ? loadedCount(shownCount, page.nextCursor !== null)
                  : null
              }
              narrowed={
                query.length > 0 || countRequestRef.current.filtered || hasActiveFilters(filters)
              }
              onChange={selectSubView}
            />
          )}
          {driveView && drive.sidebarState.visible && searchBox}
          {/* the web hides New and Upload where the create rule says no (a viewer in a workspace folder) */}
          {/* as the web, only the home and a folder have them; a collection screen draws its title alone */}
          {(layoutView || sharedView || otherView) && (
            <LayoutToggle value={layoutPick.layout} onChange={setLayout} />
          )}
          {layoutView && openFolderCreatable && (
            <div className="dh-toolbar-actions">
              {folderUpload.available && folderUpload.foldersAvailable ? (
                <UploadMenu
                  className="btn btn-secondary dh-toolbar-btn dh-btn-upload"
                  label={t('uhUpload')}
                  withIcon
                  onPickFiles={openUpload}
                  onPickFolder={() => void folderUpload.pick(activeTargetFolder, 'folder')}
                />
              ) : (
                <button
                  type="button"
                  className="btn btn-secondary dh-toolbar-btn dh-btn-upload"
                  onClick={openUpload}
                >
                  <svg
                    width="15"
                    height="15"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.75"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <polyline points="17 8 12 3 7 8" />
                    <line x1="12" y1="3" x2="12" y2="15" />
                  </svg>
                  {t('uhUpload')}
                </button>
              )}
              <NewMenu
                label={t('uhCreateNew')}
                hasFolderRow={hasFolderRow}
                unavailable={unavailableKinds}
                unavailableHint={t('uhCreateUnavailableHint')}
                busy={creating}
                onPick={(kind) => {
                  if (kind === 'folder') createFolderHere()
                  else void createNow(kind)
                }}
              />
            </div>
          )}
        </div>

        {driveView ? (
          <DriveList
            workspaceId={workspaceId}
            connections={drive.connections}
            selectedAccountId={drive.selectedAccountId}
            files={drive.files}
            folders={drive.folders}
            query={query}
            onClearSearch={() => {
              setSearchDraft('')
              focusSearch()
            }}
            onOpenFolder={(folderKey) => openDrive(drive.selectedAccountId, folderKey)}
            status={drive.status}
            error={drive.error}
            offline={drive.offline}
            nextCursor={drive.nextCursor}
            loadingMore={drive.loadingMore}
            moreError={drive.moreError}
            onRetry={drive.retry}
            onLoadMore={drive.loadMore}
            onOpenOnGoogle={(driveFileId) => void drive.openOnGoogle(driveFileId)}
            selectedFileId={driveSel?.row.id ?? null}
            onSelect={(driveFileId, via) => {
              const row = drive.findFile(driveFileId)
              if (row) setDriveSel({ row, focus: via === 'keyboard' })
            }}
            onClosePanel={closeDrivePanel}
            onAddFromDrive={
              driveWeb?.orgSlug && driveWeb.wsSlug
                ? (connectionId) =>
                    driveHandOff((base) => ({
                      kind: 'drive-pick',
                      ...base,
                      ...(connectionId ? { accountId: connectionId } : {}),
                    }))
                : undefined
            }
            onManageConnections={
              driveWeb?.orgSlug && driveWeb.wsSlug
                ? () => driveHandOff((base) => ({ kind: 'drive-connect', ...base }))
                : undefined
            }
            onReconnect={
              driveWeb?.orgSlug && driveWeb.wsSlug
                ? () => driveHandOff((base) => ({ kind: 'drive-connect', ...base }))
                : undefined
            }
            panel={
              driveSel ? (
                <DrivePanel
                  workspaceId={workspaceId}
                  row={drive.findFile(driveSel.row.id) ?? driveSel.row}
                  web={driveWeb}
                  autoFocus={driveSel.focus}
                  onClose={closeDrivePanel}
                  onOpenOnGoogle={(driveFileId) => void drive.openOnGoogle(driveFileId)}
                  onUnlinked={() => {
                    const unlinkedId = driveSel.row.id
                    setDriveSel(null)
                    drive.retry()
                    // the row and the dialog are gone: focus goes to the first remaining row, else Add
                    window.requestAnimationFrame(() => {
                      const view = document.querySelector<HTMLElement>('[data-drive-view]')
                      const target =
                        Array.from(
                          view?.querySelectorAll<HTMLElement>('[data-drive-file-id]') ?? [],
                        ).find((el) => el.dataset.driveFileId !== unlinkedId) ??
                        view?.querySelector<HTMLElement>('.dh-drive-add-btn')
                      target?.focus()
                    })
                  }}
                  onFeatureDisabled={() => leaveDrive('uhDriveFeatureOff')}
                  onGone={() => {
                    driveGoneIdRef.current = driveSel.row.id
                    drive.retry()
                  }}
                />
              ) : null
            }
          />
        ) : (
          <>
            {folderNotice && (
              <p className="uwf-notice" role="status">
                {t(folderNotice)}
              </p>
            )}

            {/* UNI-1961: the shelf's intro; its Lưu trữ bởi is under Bộ lọc on the shared row */}
            {shelfView && <ShelvedIntro />}

            {continueDocs.length > 0 && (
              <ContinueStrip
                docs={continueDocs}
                openingId={openingId}
                onOpen={(doc) => void openDoc(doc)}
                viewerName={viewerName}
                viewerId={viewerId}
              />
            )}
            {subView === 'workspace' && folderId === null && !query && (
              <HomeContinue
                key={workspaceId}
                workspaceId={workspaceId}
                refreshKey={listTick + renameTick}
                openingId={openingId}
                onOpen={(doc) => void openDoc(doc)}
                onAll={() => selectSubView('recent')}
                viewerName={viewerName}
                viewerId={viewerId}
              />
            )}
            {subView === 'workspace' && folderId === null && !query && (
              <FromOtherStrip
                key={`${workspaceId}:${viewerId ?? ''}`}
                workspaceId={workspaceId}
                refreshKey={listTick + renameTick}
                openingId={openingId}
                onOpen={(doc) => void openDoc(doc)}
                onOpenSource={(source) => void openSourceFile(source)}
                onDownloadSource={(source) => void downloadSourceFile(source)}
                onAll={() => {
                  setOtherSource(null)
                  selectSubView('other-workspaces')
                }}
              />
            )}
            {otherView && <OtherSourceSegment value={otherSource} onChange={setOtherSource} />}

            {/* the web's Thùng rác has no filter row and no search */}
            {subView !== 'trash' && (
              <FilterBar
                divided={subView === 'workspace' || subView === 'my-folder'}
                filters={filters}
                onChange={setFilters}
                authors={
                  subView === 'shared-with-me'
                    ? collectUpdatedByOptions(page.items)
                    : subView === 'elsewhere'
                      ? sourceAuthorsOf(sources.items)
                      : knownAuthors
                }
                lead={
                  // the segment needs the server's last_activity: without it (or an empty pick) it is not offered
                  recentView &&
                  (recentSegment !== 'all' || specialPresent('recent', page.items)) ? (
                    <RecentSegmentControl value={recentSegment} onChange={setRecentSegment} />
                  ) : undefined
                }
                search={otherView && !otherSearchable ? undefined : searchBox}
                typesOnly={otherView}
                moreActive={shelfView && shelvedBy !== null ? 1 : 0}
                more={
                  shelfView ? (
                    <ShelvedByChip
                      items={page.items}
                      shelvedBy={shelvedBy}
                      onShelvedBy={setShelvedBy}
                    />
                  ) : undefined
                }
              />
            )}
            {shelfView && shelvedBy !== null && <ShelvedLoadedOnlyNote />}

            {((page.status === 'loading' && page.items.length === 0 && !page.other?.length) ||
              otherSearching ||
              (autoLoadingSearchPages && shownCount === 0) ||
              (elsewhereView && sources.status === 'loading')) && (
              <div className="uw-pick-skeleton" role="status" aria-busy="true">
                <span className="uw-sr-only">{t('uwPickLoading')}</span>
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <div className="uw-pick-skel-row" key={i} aria-hidden="true">
                    <span className="uw-skel uw-skel-icon" />
                    <span className="uw-skel-lines">
                      <span className="uw-skel uw-skel-line" />
                    </span>
                  </div>
                ))}
              </div>
            )}

            {listError && (
              <ListState
                kind="error"
                glyph={unavailablePage === 'starred' ? 'star' : 'error'}
                // the Trash has no search box: its title is what stays
                returnFocus={subView === 'trash' ? () => titleRef.current?.focus() : focusSearch}
                title={
                  unavailableKeys ? t(unavailableKeys.title) : t(UNIWORK_ERROR_KEYS[listError])
                }
                hint={unavailableKeys ? t(unavailableKeys.hint) : undefined}
                // Thử lại where asking again can help: a missing route (the server may be updated) and
                // the transient codes; never a sign-in problem
                action={
                  unavailableKeys ||
                  errorActionOf(listError) === 'retry' ||
                  // a right may be given back: this list is asked again
                  (otherView && isRefusedRead(listError))
                    ? { label: t('acctRetry'), onClick: () => setListTick((n) => n + 1) }
                    : undefined
                }
              />
            )}

            {pageShown && (
              <>
                {!shelfView && folders.length > 0 && (
                  <section
                    className="dh-section dh-folders-section"
                    aria-label={t('uhSectionFolders')}
                  >
                    <div className="dh-section-head">
                      <span className="dh-section-title">{t('uhSectionFolders')}</span>
                      <span className="dh-section-count">{folders.length}</span>
                    </div>
                    <div className="dh-folder-grid">
                      {folders.map((folder) => {
                        const title = entryTitleOf(folder, myFolderLabel)
                        const menuItems = folderCardMenuFor(folder)
                        // the web's second line: Trống or the folders inside, who last changed it, when
                        const inside = index.get(folder.id)?.childIds.length ?? 0
                        const meta = [
                          // UNI-2066: `isEmpty` is computed for me by the server; only a real true says it
                          folder.isEmpty === true ? (
                            <span key="empty" className="dh-folder-empty">
                              {t('ufCardEmpty')}
                            </span>
                          ) : inside > 0 ? (
                            t(inside === 1 ? 'ufCardFoldersOne' : 'ufCardFoldersOther', {
                              n: inside,
                            })
                          ) : null,
                          editorNameOf(folder),
                          folder.updatedAt
                            ? formatListDate(folder.updatedAt, new Date(), dateLocale, t)
                            : null,
                        ].filter(Boolean)
                        const folderSearchPath =
                          query.length > 0 && folder.path
                            ? shortPath(
                                labelMyFolderPath(folder.path, resolvedMyFolderId, myFolderLabel),
                                t('ufRoot'),
                              )
                            : null
                        return (
                          <div
                            key={folder.id}
                            className="dh-folder-card"
                            data-folder-id={folder.id}
                          >
                            <button
                              type="button"
                              className="dh-folder-open"
                              onClick={() => openFolderInWorkspace(folder.id)}
                            >
                              <span className="dh-folder-icon" aria-hidden="true">
                                <FolderGlyph />
                              </span>
                              <span className="dh-folder-text">
                                <span className="dh-folder-title">
                                  <span className="dh-folder-name" title={title}>
                                    {title}
                                  </span>
                                  {folder.favoritedAt && (
                                    <span
                                      className="dh-folder-star"
                                      role="img"
                                      aria-label={t('dlStarred')}
                                    >
                                      <StarGlyph />
                                    </span>
                                  )}
                                </span>
                                {folderSearchPath && (
                                  <span
                                    className="dh-doc-subpath uwf-path"
                                    title={folderSearchPath.full}
                                  >
                                    <span aria-hidden="true">{folderSearchPath.short}</span>
                                    <span className="uw-sr-only">
                                      {t('ufPathLabel', { path: folderSearchPath.full })}
                                    </span>
                                  </span>
                                )}
                                {meta.length > 0 && (
                                  <span className="dh-folder-meta">
                                    {meta.map((part, i) => (
                                      <Fragment key={i}>
                                        {i > 0 && ' · '}
                                        {part}
                                      </Fragment>
                                    ))}
                                  </span>
                                )}
                              </span>
                            </button>
                            {menuItems.length > 0 && (
                              <span
                                className="dh-folder-actions"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <FolderMenu
                                  label={t('ufActionsFor', { name: title })}
                                  items={menuItems}
                                  dataFor={folder.id}
                                  tabbable
                                  open={openMenuId === folder.id}
                                  onOpenChange={(o) => setOpenMenuId(o ? folder.id : null)}
                                />
                              </span>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  </section>
                )}

                {!hideDocuments && (
                  <section
                    className={`dh-section dh-docs-section${shelfView ? ' dh-shelved-section' : ''} uwf-list`}
                    aria-label={shelfView ? t('uhNavArchive') : t('uhSectionDocuments')}
                  >
                    {/* as the web, only the home and folders head the table; a collection screen has its title */}
                    {layoutView && (
                      <div className="dh-section-head">
                        <span className="dh-section-title">{t('uhSectionDocuments')}</span>
                        <span className="dh-section-count">{tableRows.length}</span>
                      </div>
                    )}

                    {tableRows.length === 0 ? (
                      shelfView && query.length === 0 ? (
                        <div className="dh-empty dh-shelved-empty" role="status">
                          <p className="dh-shelved-empty-title">
                            {hasActiveFilters(filters) || shelvedBy !== null
                              ? t('uhShelvedNoMatchTitle')
                              : t('uhShelvedEmptyTitle')}
                          </p>
                          <p className="dh-shelved-empty-desc">
                            {hasActiveFilters(filters) || shelvedBy !== null
                              ? t('uhShelvedNoMatchDesc')
                              : t('uhShelvedEmptyDesc')}
                          </p>
                        </div>
                      ) : otherView && (query.length > 0 || otherTypesPicked) ? (
                        // as the web: one button clears the words and the types, the source stays,
                        // and so does this when more pages wait (Load more stands under it)
                        <ListState
                          kind="empty"
                          glyph="search"
                          returnFocus={focusSearch}
                          title={
                            query.length > 0
                              ? t('dlSearchNoResults', { query })
                              : t('dlOtherNoMatch')
                          }
                          hint={t(query.length > 0 ? 'dlOtherNoMatchWords' : 'dlOtherNoMatchTypes')}
                          action={{
                            label: t('dlOtherClearFilters'),
                            onClick: () => {
                              setSearchDraft('')
                              // this screen's alone: the other screens keep their choice
                              setFilters(DEFAULT_DOCUMENTS_HOME_FILTERS)
                            },
                          }}
                        />
                      ) : // V-STATES F-09: a search with no hit is the shared empty state with Xóa tìm kiếm
                      query.length > 0 ? (
                        autoLoadingSearchPages || page.nextCursor !== null ? null : (
                          <ListState
                            kind="empty"
                            glyph="search"
                            returnFocus={focusSearch}
                            title={t('dlSearchNoResults', { query })}
                            hint={
                              hasActiveFilters(filters) ||
                              (shelfView && shelvedBy !== null) ||
                              (subView === 'recent' && recentSegment !== 'all')
                                ? t('uhEmptyFiltered')
                                : undefined
                            }
                            action={{ label: t('searchClear'), onClick: () => setSearchDraft('') }}
                          />
                        )
                      ) : (
                        <div className="dh-empty-state" role="status">
                          <span className="dh-empty-tile" aria-hidden="true">
                            <svg
                              width="20"
                              height="20"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.5"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            >
                              <path d="m6 14 1.45-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.55 6a2 2 0 0 1-1.94 1.5H4a2 2 0 0 1-2-2V5c0-1.1.9-2 2-2h3.93a2 2 0 0 1 1.66.9l.82 1.2a2 2 0 0 0 1.66.9H18a2 2 0 0 1 2 2v2" />
                            </svg>
                          </span>
                          <p className="dh-empty">{emptyMessage}</p>
                          {emptyHintKey && <p className="dh-empty-desc">{t(emptyHintKey)}</p>}
                          {emptyFolderId !== null &&
                            openFolderCreatable &&
                            emptyHintKey === 'uhEmptyUploadHint' && (
                              <button
                                type="button"
                                className="btn btn-secondary dh-empty-action"
                                onClick={createFolderHere}
                              >
                                <svg
                                  width="14"
                                  height="14"
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="1.5"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  aria-hidden="true"
                                >
                                  <path d="M12 10v6M9 13h6M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
                                </svg>
                                {t('ufNewFolder')}
                              </button>
                            )}
                        </div>
                      )
                    ) : (
                      <>
                        <BulkBar
                          screen={screen}
                          docs={selectedDocs}
                          busy={bulkBusy || zipBusy || bulkMove.busy}
                          canShare={shareAvailable}
                          canDownload={zipAvailable}
                          canPurge={canPurgeDocuments()}
                          onAction={onBulkAction}
                          onClear={() => setSelected(new Set())}
                        />
                        {gridView ? (
                          <DocGrid
                            screen={screen}
                            rows={tableRows}
                            sort={docSort}
                            sharedWithMe={sharedView ? { bySharer: query.length === 0 } : undefined}
                            selectableFor={selectableFor}
                            selected={selected}
                            onSelectedChange={setSelected}
                            anchor={rangeAnchor}
                            label={t('uhSectionDocuments')}
                            openingId={openingId}
                            openMenuId={openMenuId}
                            onOpenMenuChange={setOpenMenuId}
                            menuFor={rowMenuFor}
                            onOpen={(doc) => void openDoc(doc)}
                            onStar={starToggle && ((doc) => void handleFavorite(doc, true))}
                            onShare={shareAvailable ? openRowShare : undefined}
                            onUnstar={starToggle && ((doc) => void handleFavorite(doc, false))}
                            onOpenSource={(source) => void openSourceFile(source)}
                            onDownloadSource={(source) => void downloadSourceFile(source)}
                            onSaveSource={sourceSave.open}
                            factsFor={otherView ? (id) => otherFacts.get(id) : undefined}
                            rename={
                              docRename
                                ? {
                                    docId: docRename.doc.id,
                                    error: docRename.error,
                                    busy: docRename.busy,
                                    onSave: (value) =>
                                      void handleSaveDocRename(docRename.doc, value),
                                    onCancel: () => setDocRename(null),
                                    onEdit: () =>
                                      setDocRename((prev) =>
                                        prev ? { ...prev, error: null } : null,
                                      ),
                                  }
                                : undefined
                            }
                          />
                        ) : (
                          <DocList
                            selectableFor={selectableFor}
                            screen={screen}
                            rows={tableRows}
                            sort={docSort}
                            onSortChange={setDocSort}
                            moreToLoad={
                              page.nextCursor !== null ||
                              (rootSources && sources.nextCursor !== null)
                            }
                            selected={selected}
                            onSelectedChange={setSelected}
                            anchor={rangeAnchor}
                            label={
                              shelfView
                                ? t('uhNavArchive')
                                : elsewhereView
                                  ? currentHeading
                                  : t('uhSectionDocuments')
                            }
                            openingId={trashView ? null : openingId}
                            openMenuId={openMenuId}
                            onOpenMenuChange={setOpenMenuId}
                            menuFor={rowMenuFor}
                            onShare={shareAvailable ? openRowShare : undefined}
                            actionsFor={
                              shelfView ? shelfActionsFor : trashView ? trashActionsFor : undefined
                            }
                            // the web's "Sao · ⋯": a live row stars and unstars in place
                            onStar={starToggle && ((doc) => void handleFavorite(doc, true))}
                            onUnstar={starToggle && ((doc) => void handleFavorite(doc, false))}
                            onOpen={(doc) => void openDoc(doc)}
                            sublineFor={sublineFor}
                            factsFor={otherView ? (doc) => otherFacts.get(doc.id) : undefined}
                            unsortedDefault={otherView}
                            groups={subView !== 'trash' || trashView}
                            rename={
                              docRename
                                ? {
                                    docId: docRename.doc.id,
                                    error: docRename.error,
                                    busy: docRename.busy,
                                    onSave: (value) =>
                                      void handleSaveDocRename(docRename.doc, value),
                                    onCancel: () => setDocRename(null),
                                    onEdit: () =>
                                      setDocRename((prev) =>
                                        prev ? { ...prev, error: null } : null,
                                      ),
                                  }
                                : undefined
                            }
                            renderSource={(source, columns) => (
                              <DocumentsSourceRow
                                key={`source:${source.id}`}
                                source={source}
                                columns={columns}
                                facts={
                                  otherView ? otherFacts.get(`source:${source.id}`) : undefined
                                }
                                menuOpen={openMenuId === `source:${source.id}`}
                                onMenuOpenChange={(o) =>
                                  setOpenMenuId(o ? `source:${source.id}` : null)
                                }
                                onOpen={(src) => void openSourceFile(src)}
                                onDownload={(src) => void downloadSourceFile(src)}
                                onSave={sourceSave.open}
                              />
                            )}
                          />
                        )}
                      </>
                    )}
                  </section>
                )}

                {/* outside the list: folder cards can hide the list while later pages hold documents */}
                {(page.moreError ||
                  page.rereadError ||
                  page.nextCursor ||
                  (sourcesWanted && sources.nextCursor)) && (
                  <div
                    className="dh-pager"
                    onKeyDown={clearOnEscape(selected.size, () => setSelected(new Set()))}
                  >
                    {page.moreError && (
                      <p className="uw-pick-more-error" role="alert">
                        {t(UNIWORK_ERROR_KEYS[page.moreError])}
                      </p>
                    )}

                    {page.rereadError && (
                      <div className="dh-reread">
                        <p className="uw-pick-more-error" role="alert">
                          {t(UNIWORK_ERROR_KEYS[page.rereadError])}
                        </p>
                        <button
                          type="button"
                          className="btn btn-secondary uw-pick-more"
                          onClick={() => setListTick((n) => n + 1)}
                        >
                          {t('acctRetry')}
                        </button>
                      </div>
                    )}

                    {(page.nextCursor || (sourcesCanPage && sources.nextCursor)) && (
                      <div className="dh-load-more-row">
                        <button
                          type="button"
                          className="btn btn-secondary uw-pick-more"
                          disabled={page.loadingMore || sources.loadingMore}
                          onClick={loadMore}
                        >
                          {page.loadingMore || sources.loadingMore
                            ? t('uwPickLoadingMore')
                            : t('uhLoadMore')}
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {dropNote === 'row' && (
                  <div className="dh-drop-row">
                    <svg
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M12 13v8M4 14.9A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.24M8 17l4-4 4 4" />
                    </svg>
                    <span>{t('uhDropRow')}</span>
                    <span aria-hidden="true">·</span>
                    <button type="button" onClick={openUpload}>
                      {t('uhDropRowPick')}
                    </button>
                  </div>
                )}
                {dropNote === 'hint' && <p className="dh-drop-hint">{t('uhDropHint')}</p>}
              </>
            )}
          </>
        )}
      </div>

      {uploadModal && (
        <UploadDocDialog
          workspaces={workspaces}
          initialTarget={activeTargetFolder}
          loadTree={loadFolderTree}
          pickFile={pickUploadFile}
          pickFiles={
            folderUpload.available ? (target) => folderUpload.pick(target, 'files') : undefined
          }
          onUpload={handleUploadDoc}
          progress={uploadProgress}
          onCancel={() => {
            uploadRunRef.current++
            if (uploadIdRef.current) {
              void cancelUploadDocument(uploadIdRef.current)
              uploadIdRef.current = null
            }
            setUploadProgress(null)
            setUploadModal(false)
          }}
        />
      )}

      {details && (
        <aside className="dl-details">
          <UniworkDocInfoPanel
            key={details.id}
            title={details.title}
            load={details.load}
            onClose={closeDetails}
            onRetry={() => {
              const target = tableRows.find((r) => r.type === 'doc' && r.doc.id === details.id)
              if (target?.type === 'doc') showDetails(target.doc)
            }}
          />
        </aside>
      )}

      {archiveTarget && (
        <ArchiveConfirm
          name={archiveTarget.title}
          folderId={archiveTarget.kind === 'folder' ? archiveTarget.id : undefined}
          onConfirm={() => void handleConfirmArchive()}
          onCancel={() => setArchiveTarget(null)}
        />
      )}

      {docCopy.dialog}

      {bulkMove.dialog}
      {sourceSave.dialog}
      {docPurge.dialog}

      {shelvedTrashTarget && (
        <ArchiveConfirm
          name={shelvedTrashTarget.title}
          onConfirm={() => void handleConfirmShelvedTrash()}
          onCancel={() => setShelvedTrashTarget(null)}
        />
      )}

      {bulkTrashConfirm && (
        <BulkTrashConfirm
          count={bulkRowsFor('trash', screen, selectedDocs).docs.length}
          hasFolder={bulkRowsFor('trash', screen, selectedDocs).docs.some(
            (doc) => doc.kind === 'folder',
          )}
          onConfirm={() => {
            setBulkTrashConfirm(false)
            void runBulkById('trash')
          }}
          onCancel={() => setBulkTrashConfirm(false)}
        />
      )}

      {bulkPurgeConfirm && (
        <BulkPurgeConfirm
          count={bulkRowsFor('purge', screen, selectedDocs).docs.length}
          onConfirm={() => {
            setBulkPurgeConfirm(false)
            void runBulkById('purge')
          }}
          onCancel={() => setBulkPurgeConfirm(false)}
        />
      )}

      {share && (
        <ShareDialog
          open
          row={share.row}
          initialSection={share.section}
          workspaces={workspaces}
          onClose={() => setShare(null)}
          onChanged={() => setListTick((n) => n + 1)}
        />
      )}

      {folderContents && (
        <FolderContentsAccessDialog
          open
          folder={folderContents}
          workspaceName={
            workspaces.find((ws) => ws.id === folderContents.workspaceId)?.name ?? undefined
          }
          onClose={() => setFolderContents(null)}
          onChanged={() => setListTick((n) => n + 1)}
          onNotice={(message, tone) => setToast({ message, tone })}
        />
      )}

      {logsRow && <AccessLogSheet open row={logsRow} onClose={() => setLogsRow(null)} />}

      {versionsRow && (
        <VersionHistorySheet
          open
          row={versionsRow}
          onClose={() => setVersionsRow(null)}
          onChanged={() => setListTick((n) => n + 1)}
          onNotice={(message, tone) => setToast({ message, tone })}
        />
      )}

      {bulkShare && (
        <BulkShareDialog
          open
          docs={bulkShare.docs}
          skipped={bulkShare.skipped}
          onClose={() => setBulkShare(null)}
          onChanged={() => setListTick((n) => n + 1)}
          onApplied={(result) => {
            setSelected(new Set())
            const message = t('shrBulkDone', {
              ok: result.ok.length,
              total: result.ok.length + result.failed.length,
            })
            if (result.failed.length === 0) announce(message)
            setToast({ message, tone: result.failed.length === 0 ? 'ok' : 'error' })
          }}
        />
      )}

      {nameDialog && (
        <FolderNameDialog
          title={
            nameDialog.mode === 'rename'
              ? `${t('ufRename')} · ${nameDialog.title}`
              : nameDialog.sub
                ? t('ufNewSubfolder')
                : nameDialog.parentId === null
                  ? t('ufNewFolderRoot')
                  : t('ufNewFolder')
          }
          placeholder={nameDialog.mode === 'create' ? t('ufFolderNamePlaceholder') : undefined}
          initial={nameDialog.mode === 'rename' ? nameDialog.title : (nameDialog.initial ?? '')}
          submitLabel={nameDialog.mode === 'rename' ? t('ufSave') : t('ufCreate')}
          workspaceNote={folderActions.workspaceNote}
          onSubmit={folderActions.submitName}
          onCancel={folderActions.closeNameDialog}
        />
      )}

      {folderActions.moving && (
        <UniworkFolderPicker
          title={t('ufMoveTitle', { name: folderActions.moving.title })}
          confirmLabel={t('ufMove')}
          // a folder holds documents of its own workspace only
          workspaceId={folderActions.moving.workspaceId || workspaceId}
          loadTree={loadFolderTree}
          nodes={
            !inOtherWorkspace(folderActions.moving, workspaceId) && tree.status === 'ready'
              ? tree.nodes
              : undefined
          }
          moving={folderActions.moving}
          initialFolderId={folderActions.moving.parentId}
          onPick={(picked) => void folderActions.move(folderActions.moving!, picked)}
          onCancel={folderActions.cancelMove}
        />
      )}

      {offlineToggle.node}

      <FolderUploadLayer controller={folderUpload} />
      <ZipDownloadBar />

      {toast && (
        <ActionToast
          message={toast.message}
          tone={toast.tone}
          action={toast.action}
          onDone={clearToast}
        />
      )}
    </div>
  )
}
