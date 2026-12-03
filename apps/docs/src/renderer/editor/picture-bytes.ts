import type { Editor } from '@tiptap/core'
import { NodeSelection } from '@tiptap/pm/state'
import { retargetImageBlip, withPictureLink } from '@genoffice/docx-engine'
import { heldPictureToken } from './convert'
import { imageSizeOf, newPictureBytes } from './persistable-image'

export function selectSubEditorPicture(editor: Editor, target: EventTarget | null): Editor | null {
  const img = (target as Element | null)?.closest?.('img.doc-inline-img')
  const root = img?.closest('.ProseMirror') as (Element & { editor?: Editor }) | null | undefined
  const sub = root?.editor
  if (!img || !sub || sub === editor || sub.isDestroyed) return null
  let at = -1
  sub.state.doc.descendants((node, pos) => {
    // the picture's own element, or the span a floating one is drawn in
    if (at === -1 && node.type.name === 'docInlineImage' && sub.view.nodeDOM(pos)?.contains(img))
      at = pos
    return at === -1
  })
  if (at === -1) return null
  sub.view.dispatch(sub.state.tr.setSelection(NodeSelection.create(sub.state.doc, at)))
  return sub
}

// A picker or image decoder may finish after another file or selection has taken its place.
export function pictureReplacement(owner: Editor, target: Editor, allowed: () => boolean) {
  if (!allowed() || owner.isDestroyed || target.isDestroyed || !owner.isEditable) return null
  const selection = target.state.selection
  if (!(selection instanceof NodeSelection)) return null
  const node = selection.node
  const attrs = node.attrs
  const inline = node.type.name === 'docInlineImage' && !attrs.rule && !attrs.layers
  if (!inline && !(node.type.name === 'docProtected' && attrs.blockType === 'image')) return null
  const parentDoc = owner.state.doc
  return async (dataUrl: string) => {
    const bytes = newPictureBytes(dataUrl)
    if (!bytes) return
    const size = await imageSizeOf(dataUrl).catch(() => null)
    if (
      !size ||
      !allowed() ||
      owner.isDestroyed ||
      target.isDestroyed ||
      !owner.isEditable ||
      owner.state.doc !== parentDoc ||
      target.state.doc.nodeAt(selection.from) !== node
    )
      return
    const widthPx = Math.max(
      1,
      Math.round(Number(inline ? attrs.widthPx : attrs.imageWidthPx) || Math.min(size.width, 620)),
    )
    const heightPx = Math.max(1, Math.round((widthPx * size.height) / size.width))
    const update = inline
      ? {
          dataUrl,
          widthPx,
          heightPx,
          link: null,
          xml: attrs.xml
            ? withPictureLink(retargetImageBlip(String(attrs.xml), heldPictureToken()), null)
            : '',
        }
      : {
          imageDataUrl: dataUrl,
          imageWidthPx: widthPx,
          imageHeightPx: heightPx,
          imageCrop: null,
          imageFillRect: null,
          ...(attrs.docxIndex != null
            ? { imageReplace: bytes }
            : { genImage: { ...bytes, widthPx, heightPx } }),
        }
    target.view.dispatch(
      target.state.tr.setNodeMarkup(selection.from, undefined, { ...attrs, ...update }),
    )
    if (target !== owner && target.view.dom.closest('.doc-textbox'))
      window.dispatchEvent(new Event('ai-docs-commit-tables'))
  }
}
