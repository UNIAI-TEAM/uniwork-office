/**
 * The Markdown skill as the document's Mind gets it. The server has its own search and picture
 * tools and guards them, so the editor declares none that reaches outside; the panel has no place
 * for a mind map card, so that one is not offered either. A .txt / .json file has no block
 * document behind it, so it is only read.
 */
import type { AgentSkill, AgentToolDef } from '@genoffice/agent-core'

const NOT_FOR_MIND: ReadonlySet<string> = new Set([
  'web_search',
  'image_search',
  'generate_image',
  'generate_mindmap',
])

/** for a host that downloads no picture: Mind's own arrive as bytes and can still be placed */
const PLACE_PICTURE: AgentToolDef = {
  name: 'insert_image',
  description:
    'Insert a picture you were handed as a mind-image: address into the document after a top-level block. A web link cannot be placed here.',
  inputSchema: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'The mind-image: address of the picture' },
      afterIndex: {
        type: 'integer',
        description:
          '0-based block index to insert after; -1 = document start. Defaults to the end of the document.',
      },
      alt: { type: 'string', description: 'Alt text describing the image' },
    },
    required: ['url'],
  },
}

/** a plain file is read as written, so a word it marks as hidden would be sent with it */
const HIDDEN_SOURCE_NOTE =
  'This file marks some words as hidden from AI and is opened as plain text, so none of its text was sent. Tell the person that.'

export function forMind(
  skill: AgentSkill,
  /** the text of a .txt / .json file; null for a Markdown document */
  sourceText: () => string | null,
): AgentSkill {
  return {
    id: skill.id,
    // read through: view-only changes the tools and what is said of them
    get systemPrompt() {
      return skill.systemPrompt
    },
    get tools() {
      if (sourceText() !== null) return []
      const tools = skill.tools.filter((tool) => !NOT_FOR_MIND.has(tool.name))
      const edits = tools.some((tool) => tool.name === 'apply_ops')
      if (edits && !tools.some((tool) => tool.name === 'insert_image')) tools.push(PLACE_PICTURE)
      return tools
    },
    buildContext: () => {
      const source = sourceText()
      if (source === null) return skill.buildContext?.() ?? ''
      return /data-redaction/i.test(source) ? HIDDEN_SOURCE_NOTE : source
    },
    executeTool: (call, signal) => skill.executeTool(call, signal),
  }
}
