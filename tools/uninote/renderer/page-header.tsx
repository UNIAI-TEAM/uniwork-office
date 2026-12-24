import React, { useEffect, useState } from 'react'
import { DocumentPageHeader } from '@uniwork/views/documents/document-page-header'
import { DocumentSchema } from '@uniwork/core/types/document'
import type { NativeHeaderDetails } from '../../../apps/shell/src/shared/uninote-header'
import { HeaderContext, type NativePageHeaderProps } from './page-header-context'

export type { NativePageHeaderProps } from './page-header-context'

export function NativePageHeader(props: NativePageHeaderProps) {
  const { note, title, icon, editable, onFocusBody, accessEpoch = 0 } = props
  const h = note.header
  const key = JSON.stringify([note.id, note.workspaceId, h.updatedBy, h.visibility, h.viaGrant])
  const [read, setRead] = useState<{
    key: string
    epoch: number
    value: NativeHeaderDetails
  } | null>(null)
  useEffect(() => {
    let live = true
    const bridge = (
      window as Window & { uniNote: { headerDetails(): Promise<NativeHeaderDetails> } }
    ).uniNote
    void bridge
      .headerDetails()
      .then((value) => {
        if (!live || value.documentId !== note.id || value.updatedBy !== h.updatedBy) return
        // A part that could not be read keeps what was last known for the same page state.
        setRead((last) => {
          const known = last?.key === key ? last : null
          const author = value.author ?? known?.value.author ?? null
          const access = value.access ?? (known?.epoch === accessEpoch ? known.value.access : null)
          return { key, epoch: accessEpoch, value: { ...value, author, access } }
        })
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [key, note.id, note.revision, h.updatedBy, accessEpoch])
  const known = read?.key === key ? read : null
  const details =
    known && known.epoch !== accessEpoch ? { ...known.value, access: null } : known?.value
  // Unknown access stays hidden by the web header's pending restricted branch.
  const visibility = h.visibility === 'workspace' ? 'workspace' : 'restricted'
  const fields = DocumentSchema.parse({
    id: note.id,
    workspace_id: note.workspaceId,
    kind: 'page',
    title,
    icon,
    revision: note.revision,
    updated_by: h.updatedBy,
    updated_at: h.updatedAt,
    visibility,
  })
  const doc = {
    ...fields,
    kind: 'page' as const,
    visibility: visibility as 'workspace' | 'restricted',
    system_kind: undefined,
    my_level: undefined,
    via: undefined,
    owner_kind: undefined,
  }
  return (
    <HeaderContext.Provider value={{ ...props, details: details ?? null }}>
      <DocumentPageHeader
        titleRef={props.titleRef}
        wsId={note.workspaceId}
        doc={doc}
        editable={editable}
        shelved={h.shelved}
        onTitleChange={(title) => props.onChange({ title })}
        onFocusBody={onFocusBody}
      />
    </HeaderContext.Provider>
  )
}
