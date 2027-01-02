/**
 * The Markdown skill as the document's Mind gets it. The server has its own search and picture
 * tools and guards them, so the editor declares none that reaches outside; the panel has no place
 * for a mind map card, so that one is not offered either. A .txt / .json file has no block
 * document behind it, so it is only read.
 */
import type { AgentSkill } from '@genoffice/agent-core'

const NOT_FOR_MIND: ReadonlySet<string> = new Set([
  'web_search',
  'image_search',
  'generate_image',
  'generate_mindmap',
])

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
      return skill.tools.filter((tool) => !NOT_FOR_MIND.has(tool.name))
    },
    buildContext: () => sourceText() ?? skill.buildContext?.() ?? '',
    executeTool: (call, signal) => skill.executeTool(call, signal),
  }
}
