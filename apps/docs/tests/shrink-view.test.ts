import { Editor, Node as TiptapNode } from '@tiptap/core'
import { Decoration } from '@tiptap/pm/view'
import { expect, it, vi } from 'vitest'
import {
  CjkPunctShrinkExtension,
  cjkPunctShrinkPluginKey,
} from '../src/renderer/editor/cjk-punct-shrink'
import {
  JustifyShrinkExtension,
  justifyShrinkPluginKey,
} from '../src/renderer/editor/justify-shrink'
import { DOC_CSS_COMMITTED_EVENT } from '../src/renderer/editor/shrink-view'

it('defers both rules while exporting, then uses the current document and leaves a destroyed view alone', async () => {
  const extensions = [
    TiptapNode.create({ name: 'doc', topNode: true, content: 'paragraph+' }),
    TiptapNode.create({ name: 'text', group: 'inline' }),
    TiptapNode.create({
      name: 'paragraph',
      group: 'block',
      content: 'inline*',
      renderHTML: () => ['p', 0],
    }),
    JustifyShrinkExtension,
    CjkPunctShrinkExtension,
  ]
  const make = () => {
    const app = document.createElement('div')
    app.className = 'app'
    const element = app.appendChild(document.createElement('div'))
    document.body.appendChild(app)
    const editor = new Editor({
      element,
      extensions,
      content: {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: '前 test。' }] }],
      },
    })
    return { app, editor }
  }
  const a = make()
  const b = make()
  const raf = vi.spyOn(window, 'requestAnimationFrame')
  const keys = [justifyShrinkPluginKey, cjkPunctShrinkPluginKey]
  try {
    for (const { editor, app } of [a, b]) {
      app.classList.add('pv-exporting')
      // Stand in for an import or edit while the covered editor cannot be measured.
      // Both rules are disabled, so these marks are cleared when the view resumes.
      const tr = editor.state.tr.insertText('X', 1)
      for (const key of keys) tr.setMeta(key, [Decoration.inline(1, 2, { class: 'old-shrink' })])
      editor.view.dispatch(tr)
      // App listeners read the original transaction after both plugin states applied it.
      for (const key of keys) expect(tr.getMeta(key)[0]).toMatchObject({ from: 1, to: 2 })
    }
    raf.mockClear()
    document.dispatchEvent(new Event(DOC_CSS_COMMITTED_EVENT))
    expect(raf).not.toHaveBeenCalled()
    for (const key of keys) expect(key.getState(b.editor.state)?.find()).toHaveLength(1)
    a.editor.destroy()
    const transactions = vi.fn()
    a.editor.on('transaction', transactions)
    a.app.classList.remove('pv-exporting')
    b.app.classList.remove('pv-exporting')
    await Promise.resolve() // deliver the app's class mutation
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    for (const key of keys) expect(key.getState(b.editor.state)?.find()).toHaveLength(0)
    expect(b.editor.state.doc.textContent).toBe('X前 test。')
    document.dispatchEvent(new Event(DOC_CSS_COMMITTED_EVENT))
    expect(transactions).not.toHaveBeenCalled()
  } finally {
    raf.mockRestore()
    if (!a.editor.isDestroyed) a.editor.destroy()
    b.editor.destroy()
    a.app.remove()
    b.app.remove()
  }
})
