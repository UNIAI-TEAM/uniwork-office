/** Non-secret page metadata for the one document bound to a native UniNote window. */
export interface NativeNoteHeader {
  icon: string | null
  updatedBy: string
  updatedAt: string
  visibility: 'workspace' | 'restricted' | null
  viaGrant: boolean
  shelved: boolean
}

export interface NativeHeaderDetails {
  documentId: string
  updatedBy: string
  author: string | null
  /** Unknown on an unavailable grant read; never guess that a page is private. */
  access: 'workspace' | 'shared' | 'private' | null
}
