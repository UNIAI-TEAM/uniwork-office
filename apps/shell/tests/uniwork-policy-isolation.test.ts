import { afterEach, expect, it, vi } from 'vitest'
import * as docs from '../../docs/src/main/uniwork-policy'
import * as html from '../../html/src/main/uniwork-policy'
import * as markdown from '../../markdown/src/main/uniwork-policy'
import * as pdf from '../../pdf/src/main/uniwork-policy'
import * as sheets from '../../sheets/src/main/uniwork-policy'
import * as slides from '../../slides/src/main/uniwork-policy'

const editors = { docs, sheets, slides, html, markdown, pdf }

afterEach(() => {
  for (const editor of Object.values(editors)) {
    editor.setUniworkDocumentPolicy(null)
    editor.setUniworkUserSaveHook(null)
  }
})

it('replacing or clearing one editor’s policy and save hook leaves its siblings alone', () => {
  const owners = Object.entries(editors).map(([name, editor]) => {
    const hook = vi.fn()
    editor.setUniworkDocumentPolicy({ isBound: (path) => path === name, isReadOnly: () => false })
    editor.setUniworkUserSaveHook(hook)
    return { name, editor, hook }
  })
  for (const { name, editor, hook } of owners) {
    for (const other of owners) expect(editor.uniworkIsBound(other.name)).toBe(other.name === name)
    editor.setUniworkDocumentPolicy(null)
    expect(editor.uniworkIsBound(name)).toBe(false)
    editor.notifyUniworkUserSave(name)
    expect(hook.mock.calls).toEqual([[name]])
    editor.setUniworkUserSaveHook(null)
    editor.notifyUniworkUserSave(name)
    expect(hook.mock.calls).toEqual([[name]])
  }
})
