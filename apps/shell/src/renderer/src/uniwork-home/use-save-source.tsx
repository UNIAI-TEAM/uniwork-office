import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { UniworkSourceFile } from '../../../shared/home-api'
import { useI18n, type StringKey } from '../locale'
import { UNIWORK_ERROR_KEYS } from '../uniwork-docs-model'
import { FOLDER_MAX_DEPTH } from '../uniwork-folders/uniwork-folders-model'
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
  if (error === 'document_shelved') return 'ufFolderShelved'
  if (error === 'server_error') return 'uhSourceSaveFailed'
  return (UNIWORK_ERROR_KEYS as Partial<Record<string, StringKey>>)[error] ?? 'uhSourceSaveFailed'
}

/**
 * UNI-3045: "Lưu vào thư mục" of a source row, as the web's: pick a folder of the workspace on
 * screen, a copy lands there, the lists are read again. The dialog stays while it saves and shows
 * a refusal in place. One save of a file at a time, and one key per file and folder until it is
 * done, so a press tried again copies once. The dialog belongs to the workspace, account and
 * organization it was opened in: when one changes it closes, and a late answer says nothing.
 * Their ids are taken as it opens and go with the pick, so main can refuse one it has moved past.
 */
/** the signed-in account and organization; '' while not known, which main refuses */
export interface SaveSourceOwner {
  accountId: string
  organizationId: string
}

export function useSaveSource({
  workspaceId,
  accountId,
  organizationId,
  ownerEpoch = 0,
  onSaved,
}: SaveSourceOwner & {
  workspaceId: string
  /** steps up when another account or organization takes over */
  ownerEpoch?: number
  onSaved: (message: string) => void
}): SaveSourceHandle {
  const { t } = useI18n()
  const place = `${ownerEpoch}/${workspaceId}`
  const [picking, setPicking] = useState<{
    source: UniworkSourceFile
    place: string
    owner: SaveSourceOwner
  } | null>(null)
  const [saving, setSaving] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const runningRef = useRef<Set<string>>(new Set())
  const keysRef = useRef<Map<string, string>>(new Map())
  /** where the pane is now; null once it is gone */
  const placeRef = useRef<string | null>(place)
  const close = () => {
    setPicking(null)
    setSaving(false)
    setRefusal(null)
  }
  useEffect(() => {
    placeRef.current = place
    setPicking(null)
    setSaving(false)
    setRefusal(null)
    return () => {
      placeRef.current = null
    }
  }, [place])

  const run = async (
    source: UniworkSourceFile,
    owner: SaveSourceOwner,
    folderId: string | null,
  ) => {
    if (runningRef.current.has(source.id)) return
    runningRef.current.add(source.id)
    setSaving(true)
    setRefusal(null)
    const target = `${workspaceId}/${source.id}/${folderId ?? ''}`
    const idempotencyKey = keysRef.current.get(target) ?? crypto.randomUUID()
    keysRef.current.set(target, idempotencyKey)
    try {
      const result = await saveSource({
        workspaceId,
        sourceId: source.id,
        folderId,
        idempotencyKey,
        ...owner,
      })
      if (result.ok) keysRef.current.delete(target)
      if (placeRef.current !== place) return
      setSaving(false)
      if (result.ok) {
        setPicking(null)
        onSaved(t('uhSourceSaved'))
      } else {
        setRefusal(t(refusalKeyOf(result.error), { max: result.max ?? FOLDER_MAX_DEPTH }))
      }
    } finally {
      runningRef.current.delete(source.id)
    }
  }

  const shown = picking?.place === place ? picking : null
  return {
    open: canSaveSource()
      ? (source) => {
          if (runningRef.current.has(source.id)) return
          close()
          setPicking({ source, place, owner: { accountId, organizationId } })
        }
      : undefined,
    dialog: shown ? (
      <UniworkFolderPicker
        title={t('uhSourceSave')}
        description={t('uhSourceSaveDescription', { name: shown.source.name })}
        confirmLabel={t('ufSave')}
        workspaceId={workspaceId}
        loadTree={loadFolderTree}
        initialFolderId={null}
        rootTitle={t('ufLocationRoot')}
        treeLabel={t('uhSourcePickerLabel')}
        busy={saving}
        error={refusal}
        onPick={({ folderId }) => void run(shown.source, shown.owner, folderId)}
        onCancel={close}
      />
    ) : null,
  }
}
