/** Docs uses the shared modal keys: Escape reaches the top dialog wherever the focus is. */
export { trapTab, useModalKeys } from '@genoffice/ui'
import type { KeyboardEvent } from 'react'

/** Enter in a text field, meant for the dialog: not the key that picks an IME candidate */
export const isSubmitEnter = (e: KeyboardEvent): boolean =>
  e.key === 'Enter' && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229
