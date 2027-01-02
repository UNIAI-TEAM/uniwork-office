import type { AgentSkill } from '@genoffice/agent-core'
import { cap } from '../capabilities'
import basePrompt from './prompts/base.md?raw'
import { t } from '../i18n/locale'
import { verifySheetsResponse } from './response-verify'
import { placeholderInstruction } from './redact'
import {
  WORKBOOK_TOOLS,
  buildWorkbookContext,
  executeWorkbookTool,
  type ToolExecution,
  type SheetsSkillDeps,
} from './tools'

/** the base prompt's bullet about the create_document tool (hidden with the tool) */
const CREATE_DOCUMENT_LINE = /^- \*\*New standalone files\*\*.*\n?/m

/** create_document writes files to a desktop folder: not offered without the `createDocument` capability */
export const basePromptFor = (createDocument: boolean): string =>
  createDocument ? basePrompt : basePrompt.replace(CREATE_DOCUMENT_LINE, '')

export const workbookToolsFor = (createDocument: boolean): typeof WORKBOOK_TOOLS =>
  createDocument ? WORKBOOK_TOOLS : WORKBOOK_TOOLS.filter((tool) => tool.name !== 'create_document')

/** The tools that wait while they read: what is hidden may change meanwhile. */
const READING_TOOLS = new Set([
  'read_range',
  'aggregate_range',
  'summarize_range',
  'compare_ranges',
  'read_formats',
  'read_sheet_features',
  'read_cells',
  'find_cells',
  'trace_precedents',
  'trace_dependents',
])
/** The tools that touch no cell of the workbook. */
const OTHER_TOOLS = new Set(['get_workbook_context', 'load_guide', 'ask_clarification'])
const READING_ATTEMPTS = 4
const CHANGED_MEANWHILE: ToolExecution = {
  output:
    'The workbook was being changed while it was read, so nothing was returned. Try again in a moment.',
  isError: true,
  mutated: false,
  summary: '',
}

function closedWorkbook(): ToolExecution {
  const output = t('redactPlacesUnknownForMind')
  return { output, isError: true, mutated: false, summary: output }
}

function hidesNothing(deps: SheetsSkillDeps): boolean {
  const index = deps.redactions?.()
  return (
    !index ||
    index.isEmpty ||
    deps.getActiveSheetInfo().sheets.every((sheet) => index.labelsFor(sheet.id).length === 0)
  )
}

/**
 * The workbook DSL as an AgentSkill: mirrors createDocsSkill's shape
 * (systemPrompt + tools + buildContext + executeTool) so it plugs into the
 * same packages/agent-core AgentLoop docx uses.
 *
 * Prompt layout: the always-loaded base prompt (prompts/base.md) stays small
 * — workflow, op catalog, cross-cutting discipline — while per-domain field
 * definitions and conventions live in prompts/guides/*.md, loaded on demand
 * via load_guide.
 */
export function createWorkbookSkill(deps: SheetsSkillDeps): AgentSkill {
  // C-BOUND: a UniWork working copy never writes new files beside itself
  const createDocument = (): boolean => cap('createDocument') && deps.isUniworkBound?.() !== true
  return {
    id: 'sheets',
    // live: the loop re-reads both before every request
    get systemPrompt() {
      // The base prompt is imported raw and therefore fixed at build time, so
      // the placeholder section is appended here: which labels exist is a
      // property of the open workbook, and a model told about a placeholder
      // that is not there — or not told about one that is — misreads the sheet.
      const index = deps.redactions?.()
      const labels = index?.isEmpty
        ? []
        : (deps.getActiveSheetInfo().sheets.flatMap((sheet) => index?.labelsFor(sheet.id) ?? []) ??
          [])
      const base = basePromptFor(createDocument())
      return labels.length > 0 ? `${base}\n\n${placeholderInstruction(labels)}` : base
    },
    get tools() {
      return workbookToolsFor(createDocument())
    },
    buildContext: () => {
      const context = buildWorkbookContext(deps)
      return deps.redactions?.().closed ? `${context}\n${t('redactPlacesUnknownForMind')}` : context
    },
    executeTool: async (call) => {
      for (let attempt = 1; ; attempt += 1) {
        await deps.redactionsReady?.()
        if (deps.redactions?.().closed && !OTHER_TOOLS.has(call.name)) return closedWorkbook()
        const basis = deps.readingBasis?.() ?? []
        const result = await executeWorkbookTool(call, deps)
        if (result.mutated || !READING_TOOLS.has(call.name)) return result
        const now = deps.readingBasis?.() ?? []
        if (basis.every((part, at) => part === now[at])) return result
        if (basis[0] === now[0] && hidesNothing(deps)) return result
        if (attempt === READING_ATTEMPTS) return CHANGED_MEANWHILE
      }
    },
    verifyResponse: verifySheetsResponse,
  }
}
