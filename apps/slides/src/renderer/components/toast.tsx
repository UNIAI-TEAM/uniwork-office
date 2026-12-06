import { EditorToast } from '@genoffice/ui/editor-toast'
import { setToastEmitter } from './toast-bus'

export function ToastHost() {
  return <EditorToast subscribe={setToastEmitter} />
}
