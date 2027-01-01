import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { UniworkSourceFile } from '../../../shared/home-api'
import { useI18n, type StringKey } from '../locale'
import { UNIWORK_ERROR_KEYS } from '../uniwork-docs-model'
import { UniworkFolderPicker } from '../uniwork-folders/UniworkFolderPicker'
import { canSaveSource, loadFolderTree, saveSource } from '../uniwork-library-api'

export interface SaveSourceHandle {
  /** a row's Lưu vào thư mục; absent on a shell without the call */
  open?: (source: UniworkSourceFile) => void
  /** what the host renders */
  dialog: ReactNode
}

/** the sentence of a refused save; a bare failure says it failed, as the web's save_source.failed */
function refusalKeyOf(error: string): StringKey {
  if (error === 'source_not_saveable') return 'uhSourceNotSaveable'
  if (error === 'server_error') return 'uhSourceSaveFailed'
  return (UNIWORK_ERROR_KEYS as Partial<Record<string, StringKey>>)[error] ?? 'uhSourceSaveFailed'
}

/**
 * UNI-3045: "Lưu vào thư mục" of a source row, as the web's: pick a folder of the workspace on
 * screen, a copy lands there, the lists are read again. One save of a file at a time, and one key
 * per file and folder until it is done, so a press tried again copies once. A save that ends after
 * another workspace came on screen says nothing there.
 */
export function useSaveSource({
  workspaceId,
  onSaved,
  onRefused,
}: {
  workspaceId: string
  onSaved: (message: string) => void
  onRefused: (message: string) => void
}): SaveSourceHandle {
  const { t } = useI18n()
  // the picker belongs to the workspace it was opened in: it never saves into another
  const [picking, setPicking] = useState<{ source: UniworkSourceFile; workspaceId: string } | null>(
    null,
  )
  const runningRef = useRef<Set<string>>(new Set())
  const keysRef = useRef<Map<string, string>>(new Map())
  const workspaceRef = useRef(workspaceId)
  useEffect(() => {
    workspaceRef.current = workspaceId
    setPicking(null)
  }, [workspaceId])

  const run = async (source: UniworkSourceFile, folderId: string | null) => {
    if (runningRef.current.has(source.id)) return
    runningRef.current.add(source.id)
    const target = `${workspaceId}/${source.id}/${folderId ?? ''}`
    const idempotencyKey = keysRef.current.get(target) ?? crypto.randomUUID()
    keysRef.current.set(target, idempotencyKey)
    try {
      const result = await saveSource({
        workspaceId,
        sourceId: source.id,
        folderId,
        idempotencyKey,
      })
      if (result.ok) keysRef.current.delete(target)
      if (workspaceRef.current !== workspaceId) return
      if (result.ok) onSaved(t('uhSourceSaved'))
      else onRefused(t(refusalKeyOf(result.error)))
    } finally {
      runningRef.current.delete(source.id)
    }
  }

  const shown = picking?.workspaceId === workspaceId ? picking.source : null
  return {
    open: canSaveSource()
      ? (source) => {
          if (!runningRef.current.has(source.id)) setPicking({ source, workspaceId })
        }
      : undefined,
    dialog: shown ? (
      <UniworkFolderPicker
        title={t('uhSourceSave')}
        description={t('uhSourceSaveDescription', { name: shown.name })}
        confirmLabel={t('ufSave')}
        workspaceId={workspaceId}
        loadTree={loadFolderTree}
        initialFolderId={null}
        rootTitle={t('ufLocationRoot')}
        onPick={({ folderId }) => {
          setPicking(null)
          void run(shown, folderId)
        }}
        onCancel={() => setPicking(null)}
      />
    ) : null,
  }
}
