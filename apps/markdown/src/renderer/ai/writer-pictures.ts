/**
 * The server does not read what the long writer writes, and an address can carry words of the
 * file away. So a picture the writer brings is fetched from beside the file only, unless its
 * address was already in the file, was typed by the person, or a search of this run gave it.
 */
import type { ImageUrlRegistry } from '@genoffice/agent-core'
import { Fragment, type Node as PmNode } from '@tiptap/pm/model'

export type KeepsPicture = (src: string) => boolean

/** an address read from the web or from another computer, as the editor would ask for it */
export function isOutsideAddress(src: string): boolean {
  let path = src
  try {
    path = decodeURIComponent(src)
  } catch {
    // read as it is written
  }
  // a browser drops tabs and line breaks inside an address and takes a backslash for a slash
  path = path
    .replace(/[\t\r\n]/g, '')
    .trim()
    .replace(/\\/g, '/')
  // its own bytes, Mind's own pictures, and a drive of this computer
  if (/^(?:data|blob|mind-image):/i.test(path) || /^[a-z]:(?:\/|$)/i.test(path)) return false
  return /^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith('//')
}

/** which pictures may come in, judged against the file as it stands before the writer starts */
export function keepsPictureOf(doc: PmNode, typed: string, found?: ImageUrlRegistry): KeepsPicture {
  const known = new Set<string>()
  doc.descendants((node) => {
    if (node.type.name === 'image') known.add(String(node.attrs.src ?? '').trim())
    for (const mark of node.marks) {
      if (mark.type.name === 'link') known.add(String(mark.attrs.href ?? '').trim())
    }
  })
  for (const word of typed.split(/[\s<>"']+/)) {
    known.add(word)
    known.add(word.replace(/^\(+|[.,;:!?)]+$/g, ''))
  }
  return (src) => {
    const address = src.trim()
    return !isOutsideAddress(address) || known.has(address) || found?.isAllowed(address) === true
  }
}

/** the blocks with every other picture from outside left as its alt text */
export function withoutOutsidePictures(
  nodes: readonly PmNode[],
  keeps: KeepsPicture,
): { nodes: PmNode[]; dropped: number } {
  let dropped = 0
  const clean = (node: PmNode): PmNode | null => {
    if (node.type.name === 'image') {
      if (keeps(String(node.attrs.src ?? ''))) return node
      dropped++
      const alt = String(node.attrs.alt ?? '').trim()
      return alt ? node.type.schema.text(alt, node.marks) : null
    }
    if (node.isLeaf) return node
    const children: PmNode[] = []
    let changed = false
    node.forEach((child) => {
      const next = clean(child)
      changed ||= next !== child
      if (next) children.push(next)
    })
    return changed ? node.copy(Fragment.fromArray(children)) : node
  }
  return { nodes: nodes.flatMap((node) => clean(node) ?? []), dropped }
}
