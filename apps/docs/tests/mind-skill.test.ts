// @vitest-environment jsdom
// UNI-3062: what Word's tools tell a Mind turn where a partial write or a lost selection would
// otherwise mislead it.
import { afterEach, describe, expect, it } from 'vitest'

import { createDocsSkill } from '../src/renderer/ai/docs-skill'
import { call, createEditor, destroyEditors, fixture } from './helpers/g6-12-side-fixture'

afterEach(destroyEditors)

describe('Word’s tools under a Mind turn', () => {
  it('reports the sections already set when a later one refuses the page setup', async () => {
    const f = fixture()
    const first = f.sections.value[0]!
    f.sections.value = [first, { ...first }]
    const set = f.access.pageSetup.set
    const pageSetup = {
      ...f.access.pageSetup,
      set: (index: number, resolved: Parameters<typeof set>[1]) =>
        index === 1 ? 'the margins leave no room' : set(index, resolved),
    }

    const execution = await call(
      createEditor(),
      'set_page_setup',
      { orientation: 'landscape' },
      { pageSetup },
    )

    expect(execution).toMatchObject({ isError: true, mutated: true })
    expect(execution.output).toContain('the margins leave no room')
    expect(execution.output).toContain('already changed')
  })

  it('holds a run to nothing, not to everything, once its selection limit is gone', async () => {
    const editor = createEditor('Secret body')
    const skill = createDocsSkill(
      () => editor,
      () => ({ bullet: null, ordered: null }),
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      () => ({ from: 0, to: 0, lost: true }),
    )

    expect(skill.buildContext!()).not.toContain('Secret body')
    const read = await skill.executeTool(
      { id: 'r', name: 'read_blocks', input: { from: 0, to: 0 } },
      new AbortController().signal,
    )
    expect(read.output).not.toContain('Secret body')
    await skill.executeTool(
      { id: 'w', name: 'insert_content', input: { html: '<p>x</p>', afterBlockIndex: -1 } },
      new AbortController().signal,
    )
    expect(editor.state.doc.textContent).toBe('Secret body')
  })

  it('does not put a lost selection’s question onto the live one, with no limit either', async () => {
    const editor = createEditor('Other words')
    const skill = createDocsSkill(
      () => editor,
      () => ({ bullet: null, ordered: null }),
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      () => null,
      () => ({ from: 0, to: 0, lost: true }),
    )
    editor.commands.setTextSelection({ from: 1, to: 6 })

    skill.buildContext!()
    const written = await skill.executeTool(
      { id: 'w', name: 'replace_selection', input: { html: 'x' } },
      new AbortController().signal,
    )

    expect(written.isError).toBe(true)
    expect(editor.state.doc.textContent).toBe('Other words')
  })
})
