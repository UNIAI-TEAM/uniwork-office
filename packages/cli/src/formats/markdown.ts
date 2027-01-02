import { existsSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, resolve } from 'node:path'
import { mayTouchPath } from '@genoffice/electron-utils/network-path'
import { fileURLToPath } from 'node:url'
import { ensureDom } from '../dom'
import { assertAllowed, type PathContext } from '../fs'
import { imageSize } from './image-size'

/**
 * Markdown → Word reuses the markdown app's editor: its Tiptap markdown parser
 * and its docx exporter (Tiptap JSON → docx-engine), both pure apart from the
 * DOM the editor needs. Local images next to the markdown file are embedded
 * (path policy applies); remote ones fall back to their alt text, mermaid
 * diagrams to their source.
 */
/** Run the same parse and appended transactions without mounting React node views. */
async function withMarkdownEditor<T>(
  content: { markdown: string } | { html: string },
  use: (editor: import('@tiptap/core').Editor) => T | Promise<T>,
): Promise<T> {
  await ensureDom()
  const [{ Editor }, { buildExtensions }] = await Promise.all([
    import('@tiptap/core'),
    import('../../../../apps/markdown/src/renderer/editor/extensions'),
  ])
  const editor = new Editor({
    element: null,
    extensions: buildExtensions({
      slashController: { onOpen() {}, onUpdate() {}, onKeyDown: () => false, onClose() {} },
      slashItems: () => [],
    }),
    content: 'html' in content ? content.html : '',
    contentType: 'html',
  })
  try {
    if ('markdown' in content) {
      const { parseMarkdownToNodes } =
        await import('../../../../apps/markdown/src/renderer/editor/ops')
      editor.view.updateState(
        editor.state.reconfigure({ plugins: editor.extensionManager.plugins }),
      )
      const nodes = parseMarkdownToNodes(editor, content.markdown)
      editor.commands.setContent({ type: 'doc', content: nodes.map((n) => n.toJSON()) })
    }
    return await use(editor)
  } finally {
    editor.destroy()
  }
}

export interface MarkdownImageSource {
  /** the markdown file's location, for relative image paths */
  file: string
  ctx: PathContext
}

export async function markdownToDocx(
  markdown: string,
  images?: MarkdownImageSource,
  blankOptions?: { omitGeneratorFields?: boolean },
): Promise<Uint8Array> {
  return withMarkdownEditor({ markdown }, async (editor) => {
    const { exportDocxBytes } =
      await import('../../../../apps/markdown/src/renderer/export/docxExport')
    return exportDocxBytes(
      editor.getJSON(),
      (src) => loadLocalImage(src, images),
      undefined,
      blankOptions,
    )
  })
}

async function loadLocalImage(src: string, images?: MarkdownImageSource) {
  if (!images || !src) return null
  // only real URL schemes are remote; a Windows drive letter (C:\...) is a path
  if (/^(https?|data|blob):/i.test(src)) return null
  const local = src.startsWith('file:') ? fileURLToPath(src) : src
  const candidates = [local]
  try {
    const decoded = decodeURI(local)
    if (decoded !== local) candidates.push(decoded)
  } catch {
    // a literal % in the file name is not an escape; the raw spelling is tried
  }
  const path = candidates
    .map((c) => (isAbsolute(c) ? c : resolve(dirname(images.file), c)))
    .find((c) => mayTouchPath(c, [dirname(images.file)]) && existsSync(c))
  if (!path) return null
  assertAllowed(path, images.ctx.env, 'read')
  const bytes = new Uint8Array(readFileSync(path))
  const size = imageSize(bytes)
  if (!size) return null
  return {
    base64: Buffer.from(bytes).toString('base64'),
    mime: size.mime,
    widthPx: size.width,
    heightPx: size.height,
  }
}

/** HTML (the docs editor's restricted subset or a plain page body) → GFM through the markdown editor's serializer. */
export async function htmlToMarkdown(html: string): Promise<string> {
  return withMarkdownEditor({ html }, (editor) => editor.getMarkdown())
}

export async function markdownToHtml(markdown: string, title: string): Promise<string> {
  return withMarkdownEditor({ markdown }, (editor) => {
    const body = editor.getHTML()
    return (
      '<!doctype html>\n<html><head><meta charset="utf-8">' +
      `<title>${escapeHtml(title)}</title></head>\n<body>\n${body}\n</body></html>\n`
    )
  })
}

function escapeHtml(s: string): string {
  return s.replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!,
  )
}
