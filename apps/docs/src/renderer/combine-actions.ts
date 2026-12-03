import { parseDocx, readSections } from '@genoffice/docx-engine'
import type { Editor } from '@tiptap/core'
import { blocksToPmDoc, pmDocOptions } from './editor/convert'
import { combineDocuments } from './editor/combine'
import { authorName } from './author-name'
import { currentDocGeneration } from './file-actions'
import { t } from './i18n/locale'
import { cap } from './capabilities'
import type { DocState } from './doc-state'

/** Import a picked revision without adopting its source path, write grant or password. */
export async function combineWithFile(
  current: () => { editor: Editor | null; doc: DocState | null; allowed: boolean },
  setStatus: (status: string) => void,
): Promise<void> {
  const initial = current()
  if (
    !initial.allowed ||
    !initial.editor?.isEditable ||
    !initial.doc ||
    !cap('open') ||
    !window.desktop.pickWordImport
  )
    return
  const generation = currentDocGeneration()
  const before = initial.editor.state.doc
  try {
    const picked = await window.desktop.pickWordImport('combine')
    if (!picked) return
    if (picked.error || !picked.data)
      throw new Error(picked.error ?? t('appOpenFailed', { error: '' }))
    const other = await parseDocx(new Uint8Array(picked.data))
    const live = current()
    if (
      !live.allowed ||
      live.doc !== initial.doc ||
      generation !== currentDocGeneration() ||
      live.editor !== initial.editor ||
      live.editor.state.doc !== before
    )
      return
    const json = blocksToPmDoc(other.blocks, readSections(other), pmDocOptions(other))
    const author = authorName()
    const result = combineDocuments(live.editor, json.content ?? [], {
      author,
      date: new Date().toISOString(),
      keepRevisions: true,
      formatting: true,
      hasStyle: (id) => initial.doc!.parsed.styles.has(id),
    })
    if (result.blocked) return
    const status = !result.related
      ? t('appCombineUnrelated', { name: picked.name })
      : result.insertions || result.deletions || result.formatChanges || result.carried
        ? t('appCombineDone', {
            name: picked.name,
            ins: result.insertions,
            del: result.deletions,
            fmt: result.formatChanges,
            author,
          })
        : t('appCombineSame', { name: picked.name })
    setStatus(status + (result.skipped ? ' ' + t('appCombineSkipped', { n: result.skipped }) : ''))
  } catch (error) {
    if (generation === currentDocGeneration())
      setStatus(t('appCombineFailed', { error: String(error) }))
  }
}
