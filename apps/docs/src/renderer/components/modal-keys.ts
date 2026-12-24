import { useEffect } from 'react'
import { useModalKeys as useSharedModalKeys } from '@genoffice/ui'

export { trapTab } from '@genoffice/ui'

/** Docs also catches Escape when clicking a preview canvas has blurred the modal. */
export function useModalKeys(onClose: () => void) {
  const keys = useSharedModalKeys(onClose)
  const { ref } = keys
  // Clicking a canvas/img inside the modal blurs to body, where the React handler never sees Esc.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !focusOutsideModal(ref.current)) return
      e.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose, ref])

  return keys
}

export function focusOutsideModal(container: HTMLElement | null): boolean {
  const active = document.activeElement
  return !active || active === document.body || !container?.contains(active)
}
