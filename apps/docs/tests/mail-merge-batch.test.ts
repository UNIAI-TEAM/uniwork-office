import { buildBlankDocx, parseDocx, readSections } from '@genoffice/docx-engine'
import { describe, expect, it } from 'vitest'
import type { PmNode } from '../src/renderer/editor/convert'
import { noteDocumentSwapped, type FileActionContext } from '../src/renderer/file-actions'
import { AVERY_5160, envelopeLayout } from '../src/renderer/mail-merge/layout'
import { buildMailMergeFiles, type MailMergeRequest } from '../src/renderer/mail-merge/output'
import { PHASED_MIN_BLOCKS, setContentPhased } from '../src/renderer/phased-content'

const request: MailMergeRequest = {
  mode: 'perRecord',
  records: [{ Name: 'Ada' }, { Name: 'Grace' }],
  fields: ['Name'],
  namePattern: 'Name',
}
const para = (text: string): PmNode => ({ type: 'docParagraph', content: [{ type: 'text', text }] })
async function context() {
  const parsed = await parseDocx(await buildBlankDocx())
  const sections = readSections(parsed)
  let template: PmNode = { type: 'doc', content: [para('Address')] }
  const ctx = {
    doc: { parsed, fileName: 'Template.docx' },
    editor: { getJSON: () => template },
    sections,
    section: sections.at(-1)?.settings,
    sectionsDirty: [],
    pgNumDirtySections: [],
    inkAnnotations: [],
    styleUpserts: {},
    sectionHfEdits: {},
    hfLinks: {},
    settleFontSettings: async (): Promise<FileActionContext> => ctx,
  } as unknown as FileActionContext
  return {
    ctx,
    setContent: (node: PmNode) => {
      template = node
    },
  }
}

describe('merged files from the current document', () => {
  it.each(['labels', 'envelopes'] as const)(
    'saves the requested %s paper after editor settings settle',
    async (mode) => {
      const { ctx } = await context()
      const layout = mode === 'envelopes' ? envelopeLayout('dl') : AVERY_5160
      const files = await buildMailMergeFiles(ctx, { ...request, mode, layout })
      expect(files).toHaveLength(mode === 'labels' ? 1 : 2)
      for (const file of files) {
        const section = readSections(await parseDocx(file.bytes)).at(-1)!.settings
        for (const key of ['pageWidth', 'pageHeight', 'marginLeft', 'marginTop'] as const) {
          expect(section[key]).toBe(layout[key])
        }
      }
    },
  )

  it('returns no batch if a different document opens while settings settle', async () => {
    const { ctx } = await context()
    let first = true
    ctx.settleFontSettings = async () => {
      if (first) {
        first = false
        noteDocumentSwapped()
      }
      return ctx
    }
    expect(await buildMailMergeFiles(ctx, request)).toEqual([])
  })

  it('includes the tail of a template still opening when the merge starts', async () => {
    const { ctx, setContent } = await context()
    const blocks = Array.from({ length: PHASED_MIN_BLOCKS + 1 }, (_, i) => para('Row ' + i))
    const jobs: Array<() => void> = []
    let current: PmNode[] = []
    const mount = (content: PmNode[]) => {
      current = content
      setContent({ type: 'doc', content })
    }
    setContentPhased(
      {
        setContent: (node) => mount(node.content ?? []),
        appendNodes: (ns) => mount([...current, ...ns]),
        isDestroyed: () => false,
        resetHistory: () => {},
        setLoading: () => {},
        getDirty: () => false,
        setDirty: () => {},
      },
      { type: 'doc', content: blocks },
      (job) => jobs.push(job),
    )
    const merged = buildMailMergeFiles(ctx, { ...request, records: [request.records[0]!] })
    while (jobs.length) jobs.shift()!()
    const [file] = await merged
    const parsed = await parseDocx(file!.bytes)
    const texts = parsed.blocks.flatMap((b) => b.runs?.map((run) => run.text) ?? [])
    expect(texts).toContain('Row ' + (blocks.length - 1))
  })
})
