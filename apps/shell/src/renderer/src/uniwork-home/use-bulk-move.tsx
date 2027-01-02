import { useRef, useState, type ReactNode } from 'react'
import type { UniworkFolderNode, UniworkWriteOwner } from '../../../shared/home-api'
import { useI18n } from '../locale'
import { bulkRowsFor, bulkSummary, bulkWorkFor, runBulkAction, withSkipped } from '../doclist/bulk'
import type { DocListScreen } from '../doclist/columns'
import { UniworkFolderPicker } from '../uniwork-folders/UniworkFolderPicker'
import type { MovingItem } from '../uniwork-folders/uniwork-folders-model'
import { loadFolderTree } from '../uniwork-library-api'
import { writeOwner } from '../write-owner'
import type { DocumentsHomeDoc } from './documents-home-model'

/** where the picker starts: the folder every item sits in, else the root */
function sharedParent(moving: readonly MovingItem[]): string | null {
  const first = moving[0]?.parentId ?? null
  return moving.every((item) => item.parentId === first) ? first : null
}

export interface BulkMoveHandle {
  /** open the folder picker for these rows (the bar's Di chuyển) */
  open: (docs: readonly DocumentsHomeDoc[]) => void
  /** a batch is running: the bar's actions wait */
  busy: boolean
  /** what the host renders */
  dialog: ReactNode
}

/**
 * UNI-2078: the host hook of the bulk Move. `open(docs)` mounts the folder picker for the
 * selection (title with the count, the batch rules of `moveBlockOf`, one My Folder out-confirm for
 * the whole batch); the pick runs the batch through `runBulkAction` (4 at once, one retry of a
 * throttled call, a failure never stops it) and the list is read again once. `onSettled` gets the
 * one summary toast ("Moved 3/5" + the commonest reason) and is where the host clears the
 * selection; a cancelled picker sends nothing and calls nothing.
 */
export function useBulkMove({
  workspaceId,
  screen,
  nodes,
  currentParentOf,
  currentDocs,
  refresh,
  onSettled,
}: {
  workspaceId: string
  screen: DocListScreen
  /** the folder tree the host already holds (the picker reads it itself without) */
  nodes?: UniworkFolderNode[]
  /** the folder the row sits in now (null = the root): the picker's "current location" */
  currentParentOf: (doc: DocumentsHomeDoc) => string | null
  /** the host's selection as it is now: the pick re-checks the gate against it (like `runBulkById`) */
  currentDocs: () => readonly DocumentsHomeDoc[]
  refresh: () => void
  onSettled: (summary: { message: string; tone: 'ok' | 'error' }) => void
}): BulkMoveHandle {
  const { t } = useI18n()
  const [batch, setBatch] = useState<{
    docs: readonly DocumentsHomeDoc[]
    moving: MovingItem[]
    /** UNI-3045: who the picker opened for; every item of the batch is sent for them alone */
    owner: UniworkWriteOwner
  } | null>(null)
  const [busy, setBusy] = useState(false)
  // the ref answers a second pick that lands before React re-renders
  const busyRef = useRef(false)

  // rows of one other workspace (Được chia sẻ với tôi) move among its folders; a mixed selection
  // keeps this one's, and the server refuses the rows that cannot follow
  const homes = new Set(batch?.docs.map((doc) => doc.workspaceId || workspaceId))
  const home = homes.size === 1 ? [...homes][0]! : workspaceId

  const run = async (
    docs: readonly DocumentsHomeDoc[],
    skipped: readonly DocumentsHomeDoc[],
    folderId: string | null,
    owner: UniworkWriteOwner,
  ) => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    try {
      const result = await runBulkAction({
        docs,
        work: bulkWorkFor('move', screen, { parentId: folderId, owner }),
        refresh,
      })
      onSettled(bulkSummary('move', withSkipped(result, skipped), t))
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  return {
    busy,
    open: (selected) => {
      const { docs } = bulkRowsFor('move', screen, selected)
      if (busyRef.current || docs.length === 0) return
      setBatch({
        owner: writeOwner(),
        docs,
        moving: docs.map((doc) => ({
          id: doc.id,
          kind: doc.kind === 'folder' ? 'folder' : 'file',
          parentId: currentParentOf(doc),
        })),
      })
    },
    dialog: batch ? (
      <UniworkFolderPicker
        title={t(batch.docs.length === 1 ? 'dlBulkMoveTitleOne' : 'dlBulkMoveTitleOther', {
          count: batch.docs.length,
        })}
        description={t('dlBulkMoveDescription')}
        confirmLabel={t('ufMove')}
        workspaceId={home}
        loadTree={loadFolderTree}
        nodes={home === workspaceId ? nodes : undefined}
        moving={batch.moving}
        initialFolderId={sharedParent(batch.moving)}
        onPick={(picked) => {
          setBatch(null)
          // rows may have changed level under the open picker: move those that still offer Move
          // (the same rule the other bulk actions re-read at execution)
          const { docs, skipped } = bulkRowsFor('move', screen, currentDocs())
          if (docs.length === 0) return
          void run(docs, skipped, picked.folderId, batch.owner)
        }}
        onCancel={() => setBatch(null)}
      />
    ) : null,
  }
}
