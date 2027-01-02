/**
 * Clipboard pastes started from the UI (ribbon Paste, its split menu, Paste
 * Special, the context menu). Every entry runs the editor's full paste
 * pipeline with a synthesized clipboard event, so App's handlePaste lanes and
 * the paste-mode handshake behave exactly as on a native Ctrl+V.
 */
import type { Editor } from '@tiptap/core'
import { currentDocGeneration } from '../file-actions'
import { holdsHidden } from '../../shared/hidden-copy'
import { pasteHiddenAsText, refuseUnmarkedPaste } from './paste-hidden'
import { clipboardPicture } from './paste-picture'
import { readImageDataUrl } from './persistable-image'
import { insertImageFromDataUrl } from '../components/ribbon-tabs'
import {
  beginForeignPaste,
  defaultPasteMode,
  forceNextPasteMode,
  stashPastePayload,
  type PasteMode,
} from './paste-options'
import { isForeignPasteHtml } from './paste-web-html'
import {
  imageFileUrl,
  REDRAWN_PICTURE_MIMES,
  storablePicture,
  type StorablePicture,
} from './picture-decode'

export type ClipboardPayload = { html: string; text: string; image: Blob | null }

/** Paste Special can also freeze formatted content as a picture. */
export type PasteChoice = PasteMode | 'picture'

export async function readClipboardPayload(): Promise<ClipboardPayload> {
  const payload: ClipboardPayload = { html: '', text: '', image: null }
  try {
    for (const item of await navigator.clipboard.read()) {
      if (!payload.text && item.types.includes('text/plain')) {
        payload.text = await (await item.getType('text/plain')).text()
      }
      if (!payload.html && item.types.includes('text/html')) {
        payload.html = await (await item.getType('text/html')).text()
      }
      const imageType = item.types.find((type) => type.startsWith('image/'))
      if (!payload.image && imageType) payload.image = await item.getType(imageType)
    }
  } catch {
    try {
      payload.text = await navigator.clipboard.readText()
    } catch {
      /* clipboard unavailable or denied */
    }
  }
  return payload
}

// what Change Picture can put in a picture's place: the bitmaps the save writes as they
// are, then those drawn again as PNG
const PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/gif', ...REDRAWN_PICTURE_MIMES]

async function clipboardPictureBlob(): Promise<Blob | null> {
  try {
    for (const item of await navigator.clipboard.read()) {
      const type = PICTURE_TYPES.find((candidate) => item.types.includes(candidate))
      if (type) return await item.getType(type)
    }
  } catch {
    /* clipboard unavailable or denied */
  }
  return null
}

export async function clipboardHasPicture(): Promise<boolean> {
  try {
    const items = await navigator.clipboard.read()
    return items.some((item) => PICTURE_TYPES.some((type) => item.types.includes(type)))
  } catch {
    return false
  }
}

/** the picture on the clipboard in a form the save can write; null when it holds none */
export async function readClipboardPicture(): Promise<StorablePicture | null> {
  const image = await clipboardPictureBlob()
  const url = image && (await imageFileUrl(image))
  return url ? storablePicture(url) : null
}

function clipboardEvent(html: string | null, text: string): ClipboardEvent {
  const data = new DataTransfer()
  if (html) data.setData('text/html', html)
  if (text) data.setData('text/plain', text)
  return new ClipboardEvent('paste', { clipboardData: data })
}

function htmlText(html: string): string {
  try {
    const body = new window.DOMParser().parseFromString(html, 'text/html').body
    for (const block of body.querySelectorAll('p,div,li,tr,h1,h2,h3,h4,h5,h6,br')) {
      block.after(body.ownerDocument.createTextNode('\n'))
    }
    return (body.textContent ?? '').replace(/\n{2,}/g, '\n').trim()
  } catch {
    return ''
  }
}

function canPaste(editor: Editor, generation: number): boolean {
  return !editor.isDestroyed && editor.isEditable && generation === currentDocGeneration()
}

/**
 * Paste an already-read payload. Without a mode the user's default applies
 * (plain Ctrl+V); a mode pastes like picking that entry on the paste-options
 * chip. Returns false when the payload has nothing the choice can paste.
 */
export async function pastePayload(
  editor: Editor,
  payload: ClipboardPayload,
  mode?: PasteChoice,
  generation = currentDocGeneration(),
): Promise<boolean> {
  if (!canPaste(editor, generation)) return false
  const { html, text, image } = payload
  // a picture of hidden words is one Mind could look at
  if (mode === 'picture' && holdsHidden(html)) return false
  if (mode === 'picture' || (image && !html && !text.trim() && mode !== 'text')) {
    if (!image && !html.trim() && !text.trim()) return false
    const picture = image
      ? { dataUrl: await readImageDataUrl(image), size: undefined }
      : await clipboardPicture(html, text)
    return picture?.dataUrl && canPaste(editor, generation)
      ? insertImageFromDataUrl(editor, picture.dataUrl, 'Image (pasted)', undefined, picture.size)
      : false
  }
  if (html) {
    // before a paste mode is armed, which a refused paste would leave behind
    if (mode !== 'text' && refuseUnmarkedPaste(html, editor.schema)) return false
    // Only the document editor installs the transformPasted / handlePaste
    // lanes that consume the mode handshake; text-box and header/footer
    // sub-editors must not arm it (the mode would leak into the next paste)
    const consumes = Boolean(editor.view.someProp('transformPasted'))
    if (consumes) {
      if (mode) forceNextPasteMode(mode)
      if (beginForeignPaste(html)) {
        stashPastePayload({ html, text, mode: mode ?? defaultPasteMode() })
        editor.view.pasteHTML(html, clipboardEvent(html, text))
        editor.commands.focus()
        return true
      }
    }
    // the default mode only ever applies to HTML from other programs
    const textOnly = mode
      ? mode === 'text'
      : !consumes && isForeignPasteHtml(html) && defaultPasteMode() === 'text'
    // our own clipboard HTML keeps its exact runs; Keep Text Only still
    // strips them like Word does for an in-document copy
    if (textOnly && holdsHidden(html)) {
      const pasted = pasteHiddenAsText(editor.view, html)
      editor.commands.focus()
      return pasted
    }
    if (!textOnly) {
      editor.view.pasteHTML(html, clipboardEvent(html, text))
      editor.commands.focus()
      return true
    }
    const plain = text || htmlText(html)
    if (!plain) return false
    editor.view.pasteText(plain)
    editor.commands.focus()
    return true
  }
  if (!text) return false
  editor.view.pasteText(text, mode === 'text' ? undefined : clipboardEvent(null, text))
  editor.commands.focus()
  return true
}

export async function pasteFromClipboard(editor: Editor, mode?: PasteChoice): Promise<boolean> {
  const generation = currentDocGeneration()
  return pastePayload(editor, await readClipboardPayload(), mode, generation)
}
