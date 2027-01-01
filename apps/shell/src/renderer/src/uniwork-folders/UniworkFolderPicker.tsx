import { useEffect, useId, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type {
  UniworkDocErrorCode,
  UniworkFolderNode,
  UniworkResult,
} from '../../../shared/home-api'
import { useI18n } from '../locale'
import { ActionModal } from '../UniworkDocActions'
import { UNIWORK_ERROR_KEYS } from '../uniwork-docs-model'
import { onTreeChanged } from '../uniwork-library-api'
import { MoveOutConfirm } from './MoveOutConfirm'
import { Spinner } from './Spinner'
import { UniworkFolderTree } from './UniworkFolderTree'
import {
  MY_FOLDER_LABEL_KEY,
  ROOT_KEY,
  buildFolderIndex,
  expandKeysFor,
  expandParentAndAncestorsFor,
  filterFolderTree,
  folderPath,
  prepareMoveBlock,
  movingItemsOf,
  withMyFolderLabel,
  type MovingItems,
  type PathPart,
  type TreeRow,
} from './uniwork-folders-model'
import { folderLeavesMyFolder } from './ws-folder'

/** the tree's selected key when nothing is: no folder id reads like this */
const NO_KEY = '-'

/** the folder the person chose: null = the workspace root, with its root-first path */
export interface PickedFolder {
  folderId: string | null
  path: PathPart[]
}

type TreeLoad =
  | { status: 'loading' }
  | { status: 'ready'; nodes: UniworkFolderNode[] }
  | { status: 'error'; error: UniworkDocErrorCode }

/**
 * FD-11: modal tree picker behind "Location" (New, Upload, Save a copy) and
 * "Move to…". Every folder is listed; one that cannot take the item (its
 * current place, its own subtree, deeper than the server allows) stays
 * visible but aria-disabled with the reason on the row, and the confirm
 * button is inert while such a row is chosen.
 *
 * SAVE-01 State 2 ("Chọn nơi lưu") is this picker with its optional parts:
 * a back button instead of Cancel, a header action ("Thư mục mới"), a folder
 * search, a tag and a check per row, a note under the tree and a confirm that
 * names the chosen folder. `rootBlocked` (default false) keeps the root out
 * for hosts that place into folders only.
 */
export function UniworkFolderPicker(props: FolderPickerProps) {
  // A destination, pending confirmation and fallback tree belong to one workspace.
  return <WorkspaceFolderPicker key={props.workspaceId} {...props} />
}

interface FolderPickerProps {
  title: string
  confirmLabel: string
  workspaceId: string
  /** reads the tree when the host has none in hand */
  loadTree: (workspaceId: string) => Promise<UniworkResult<UniworkFolderNode[]>>
  nodes?: UniworkFolderNode[]
  /** a sentence under the title (the bulk Move's) */
  description?: string
  /** the item being moved, or the batch of them; null = a new document being placed */
  moving?: MovingItems
  initialFolderId: string | null
  /** what this dialog calls the root; "Tài liệu (gốc)" without it */
  rootTitle?: string
  /** what a screen reader hears of the tree; the sidebar's "folders" without it */
  treeLabel?: string
  /** the host is saving the pick: the dialog stays, its buttons off and nothing closes it */
  busy?: boolean
  /** why the last pick was refused, said in place; the choice is kept */
  error?: string | null
  onPick: (picked: PickedFolder) => void
  onCancel: () => void
  /** the root cannot be chosen (its row is disabled with a reason) */
  rootBlocked?: boolean
  /** a back button in the header replaces Cancel */
  onBack?: () => void
  backLabel?: string
  /** a header control, told the chosen folder (null = the root) */
  headerAction?: (chosenId: string | null) => ReactNode
  /** shows a folder search box with this placeholder / name */
  searchLabel?: string
  /** a line under the tree */
  note?: string
  /** the confirm's label from the chosen folder's title (else `confirmLabel`) */
  confirmLabelFor?: (title: string) => string
  tagOf?: (row: TreeRow) => string | null
  checkLabel?: string
  className?: string
  /** a folder just created inside this one (null = the root): its row is expanded */
  revealChildrenOf?: string | null
}

function WorkspaceFolderPicker({
  title,
  confirmLabel,
  workspaceId,
  loadTree,
  nodes: givenNodes,
  description,
  moving = null,
  initialFolderId,
  rootTitle,
  treeLabel,
  busy,
  error,
  onPick,
  onCancel,
  rootBlocked = false,
  onBack,
  backLabel,
  headerAction,
  searchLabel,
  note,
  confirmLabelFor,
  tagOf,
  checkLabel,
  className,
  revealChildrenOf,
}: FolderPickerProps) {
  const { t } = useI18n()
  const id = useId()
  const [load, setLoad] = useState<TreeLoad>({ status: 'loading' })
  const [tick, setTick] = useState(0)
  const [chosen, setChosen] = useState<string | null>(initialFolderId)
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set([ROOT_KEY]))
  const [query, setQuery] = useState('')
  // UNI-2066: the pick of a folder leaving My Folder waits here for the person's confirm
  const [confirmingOut, setConfirmingOut] = useState<PickedFolder | null>(null)
  const myFolderLabel = t(MY_FOLDER_LABEL_KEY)

  useEffect(() => {
    if (givenNodes) return
    return onTreeChanged((event) => {
      if (event.workspaceId === workspaceId) setTick((n) => n + 1)
    })
  }, [workspaceId, givenNodes])

  useEffect(() => {
    if (givenNodes) {
      // Once the host takes ownership, its previous fallback must not resurface.
      setLoad((prev) => (prev.status === 'loading' ? prev : { status: 'loading' }))
      return
    }
    let live = true
    setLoad((prev) => (prev.status === 'ready' ? prev : { status: 'loading' }))
    void loadTree(workspaceId)
      .catch((): UniworkResult<UniworkFolderNode[]> => ({ ok: false, error: 'network' }))
      .then((result) => {
        if (!live) return
        if (result.ok) {
          setLoad({ status: 'ready', nodes: result.value })
        } else {
          setLoad((prev) =>
            prev.status === 'ready' ? prev : { status: 'error', error: result.error },
          )
        }
      })
    return () => {
      live = false
    }
    // the tree is read per workspace, on Retry, and on tree-changed when no host nodes are passed
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, tick, Boolean(givenNodes)])

  const rawNodes = givenNodes ?? (load.status === 'ready' ? load.nodes : null)
  // My Folder carries its label into the index, so the path and the pick name it too
  const nodes = useMemo(
    () => (rawNodes ? withMyFolderLabel(rawNodes, myFolderLabel) : null),
    [rawNodes, myFolderLabel],
  )
  const index = useMemo(() => buildFolderIndex(nodes ?? []), [nodes])
  const filtered = useMemo(() => filterFolderTree(nodes ?? [], query), [nodes, query])

  // the starting folder is visible once the tree is in
  useEffect(() => {
    if (!nodes) return
    setExpanded((prev) => new Set([...prev, ...expandKeysFor(index, initialFolderId)]))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per loaded tree
  }, [index])

  // the host created a folder: its parent opens so the new row shows once the tree is re-read
  useEffect(() => {
    if (revealChildrenOf === undefined || !nodes) return
    setExpanded(
      (prev) => new Set([...prev, ...expandParentAndAncestorsFor(index, revealChildrenOf)]),
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps -- per reveal and per re-read tree
  }, [revealChildrenOf, index])

  const moveBlock = useMemo(() => prepareMoveBlock(index, moving), [index, moving])
  const blockOf = (folderId: string | null) =>
    rootBlocked && folderId === null ? 'root' : moveBlock(folderId)
  // a chosen folder that was in the tree and left it: nothing is taken until one is chosen again
  // (a starting folder the tree never held still means the root)
  const [seen, setSeen] = useState<string | null>(null)
  if (chosen !== null && index.has(chosen) && seen !== chosen) setSeen(chosen)
  // it stays lost even if the folder comes back: only a choice ends it
  const [lost, setLost] = useState(false)
  if (!lost && !!nodes && chosen !== null && seen === chosen && !index.has(chosen)) setLost(true)
  const choose = (folderId: string | null) => {
    setLost(false)
    setChosen(folderId)
  }
  const chosenId = lost || (chosen !== null && !index.has(chosen) && nodes) ? null : chosen
  const blocked = !nodes || lost || blockOf(chosenId) !== null
  // the second confirm holds its destination: it closes once that folder is lost or blocked
  const outStale =
    confirmingOut !== null &&
    (blocked || chosenId !== confirmingOut.folderId || blockOf(confirmingOut.folderId) !== null)
  if (outStale) setConfirmingOut(null)
  const path = folderPath(index, chosenId)
  const rootName = rootTitle ?? t('ufRoot')
  const chosenTitle = path[path.length - 1]?.title ?? rootName
  const shownExpanded = query.trim() ? new Set([...expanded, ...filtered.expand]) : expanded

  const heading = (
    <h3 id={`${id}-title`} className="uw-act-heading">
      {title}
    </h3>
  )
  return (
    <>
      <ActionModal
        labelledBy={`${id}-title`}
        describedBy={description ? `${id}-desc` : undefined}
        className={`uwf-picker${className ? ` ${className}` : ''}`}
        onCancel={busy ? () => undefined : onCancel}
      >
        {onBack || headerAction ? (
          <div className="uwf-picker-head">
            {onBack && (
              <button
                type="button"
                className="uwf-picker-back"
                aria-label={backLabel}
                onClick={onBack}
              >
                <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                  <path
                    d="M10 3.5 5.5 8l4.5 4.5"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    fill="none"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            )}
            {heading}
            {headerAction?.(chosenId)}
          </div>
        ) : (
          heading
        )}
        {description && (
          <p id={`${id}-desc`} className="uwf-picker-desc">
            {description}
          </p>
        )}
        {searchLabel && nodes && (
          <div className="uwf-picker-search-wrap">
            <svg
              className="uwf-picker-search-icon"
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
              className="uw-pick-search uwf-picker-search"
              type="search"
              aria-label={searchLabel}
              placeholder={searchLabel}
              value={query}
              spellCheck={false}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && query) {
                  e.preventDefault()
                  e.stopPropagation()
                  setQuery('')
                }
              }}
            />
          </div>
        )}
        <div className="uwf-picker-body">
          {!givenNodes && load.status === 'loading' && (
            <p className="uwf-picker-state" role="status">
              {t('uwPickLoading')}
            </p>
          )}
          {!givenNodes && load.status === 'error' && (
            <div className="uwf-picker-state" role="alert">
              <p>{t(UNIWORK_ERROR_KEYS[load.error])}</p>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setTick((n) => n + 1)}
              >
                {t('acctRetry')}
              </button>
            </div>
          )}
          {nodes && (
            <UniworkFolderTree
              idPrefix={`${id}-tree`}
              nodes={filtered.nodes}
              label={treeLabel ?? t('ufTreeLabel')}
              expanded={shownExpanded}
              onExpandedChange={setExpanded}
              selectedKey={lost ? NO_KEY : (chosenId ?? ROOT_KEY)}
              onOpen={choose}
              blockOf={blockOf}
              rootTitle={rootName}
              tagOf={tagOf}
              checkLabel={checkLabel}
            />
          )}
        </div>
        {note && <p className="uwf-picker-note">{note}</p>}
        {nodes && (
          <p className="uwf-picker-path" aria-live="polite">
            {lost
              ? t('ufFolderGone')
              : t('ufPathLabel', {
                  path: [rootName, ...path.map((p) => p.title)].join(' › '),
                })}
          </p>
        )}
        {error && (
          <p className="uw-act-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-buttons">
          {!onBack && (
            <button
              type="button"
              className="btn btn-secondary"
              aria-disabled={busy || undefined}
              onClick={busy ? undefined : onCancel}
            >
              {t('cancel')}
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary uwf-picker-confirm"
            aria-disabled={blocked || busy || undefined}
            aria-busy={busy || undefined}
            onClick={() => {
              if (blocked || busy) return
              const picked = { folderId: chosenId, path }
              // a folder out of My Folder becomes visible to the workspace: ask before it is sent
              // (once for a batch, with every folder of it)
              const folderIds = movingItemsOf(moving)
                .filter((item) => item.kind === 'folder')
                .map((item) => item.id)
              if (folderIds.length > 0 && folderLeavesMyFolder(folderIds, chosenId, index)) {
                setConfirmingOut(picked)
                return
              }
              onPick(picked)
            }}
          >
            {busy && <Spinner />}
            {confirmLabelFor && !lost ? confirmLabelFor(chosenTitle) : confirmLabel}
          </button>
        </div>
      </ActionModal>
      {confirmingOut && !outStale && (
        <MoveOutConfirm
          onCancel={() => setConfirmingOut(null)}
          onConfirm={() => {
            const picked = confirmingOut
            setConfirmingOut(null)
            if (!outStale) onPick(picked)
          }}
        />
      )}
    </>
  )
}
