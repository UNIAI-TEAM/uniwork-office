// What the Markdown editor declares to the document's Mind.
import { describe, expect, it } from 'vitest'
import { createMarkdownSkill } from '../src/renderer/ai/markdown-skill'
import { forMind } from '../src/renderer/ai/mind-skill'

const skill = createMarkdownSkill(() => null)
const names = (tools: ReadonlyArray<{ name: string }>) => tools.map((tool) => tool.name)

describe('the Markdown skill for Mind', () => {
  it('offers no outgoing tool, and the mind map the panel draws', () => {
    const offered = names(forMind(skill, () => null).tools)
    expect(offered).toContain('apply_ops')
    expect(offered).toContain('insert_image')
    expect(offered).toContain('generate_mindmap')
    for (const name of ['web_search', 'image_search', 'generate_image']) {
      expect(offered).not.toContain(name)
    }
  })

  it('only reads a .txt / .json file: its text, and no tool', () => {
    const plain = forMind(skill, () => '{"a": 1}')
    expect(plain.tools).toEqual([])
    expect(plain.buildContext?.()).toBe('{"a": 1}')
  })

  it('sends none of a plain file that marks words as hidden', () => {
    const marked = 'Giá <span class="redact-span" data-redaction="" data-label="gia">9 tỷ</span>'
    const context = forMind(skill, () => marked).buildContext?.()
    expect(context).not.toContain('9 tỷ')
    expect(context).toContain('hidden')
  })
})
