import { createContext, useContext } from 'react'
import type {
  NativeHeaderDetails,
  NativeNoteHeader,
} from '../../../apps/shell/src/shared/uninote-header'

export interface NativeHeaderNote {
  id: string
  workspaceId: string
  revision: string
  header: NativeNoteHeader
}

export interface NativePageHeaderProps {
  titleRef?: React.RefObject<HTMLTextAreaElement | null>
  note: NativeHeaderNote
  title: string
  icon: string | null
  editable: boolean
  onChange: (patch: { title?: string; icon?: string | null }) => void
  onFocusBody: () => void
  /** Flush the existing body/title/icon queue on blur or Enter. */
  onRequestSave?: () => void
  /** Counts grants made in this window; the access read before the latest one is out of date. */
  accessEpoch?: number
}

export const HeaderContext = createContext<
  (NativePageHeaderProps & { details: NativeHeaderDetails | null }) | null
>(null)
function useHeader() {
  const header = useContext(HeaderContext)
  if (!header) throw Error('NativePageHeader provider missing')
  return header
}

// These are resolved for DocumentPageHeader only. Web's markup, keyboard
// behavior, icon picker, read-only branch and metadata line run untouched.
export function useDocumentPageMetadata() {
  const h = useHeader()
  return {
    title: h.title,
    icon: h.icon ?? '',
    pending: false,
    changeTitle: (title: string) => {
      if (h.editable) h.onChange({ title: title.replace(/[\r\n]+/g, ' ') })
    },
    changeIcon: (icon: string) => {
      if (h.editable) h.onChange({ icon: icon || null })
    },
    flush: () => {
      if (h.editable) h.onRequestSave?.()
      return Promise.resolve(true)
    },
    hasUnsavedWork: () => false, // the parent owns the only draft
  }
}

export function useMembers() {
  const { details } = useHeader()
  return {
    data: details?.author ? [{ user_id: details.updatedBy, display_name: details.author }] : [],
  }
}
export function useDocumentShares() {
  const { details } = useHeader()
  const access = details?.access
  return {
    isPending: !access,
    data: { shares: access === 'shared' ? [{ active: true }] : [], links: [] },
  }
}
