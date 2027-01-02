import { afterEach, describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import {
  parseDocx,
  readSections,
  type CommentInfo,
  type HeaderFooter,
} from '@genoffice/docx-engine'
import { buildDocx } from '../../../packages/docx-engine/tests/helpers/build-docx'
import { blocksToPmDoc } from '../src/renderer/editor/convert'
import { editorExtensions } from '../src/renderer/editor/extensions'
import { applyHfText, hfModelText, hfTextFromModel } from '../src/renderer/editor/hf-text'
import {
  collectHfRevisions,
  collectNoteRevisions,
  type StoryRevision,
} from '../src/renderer/editor/story-revisions'
import { buildDocContext, buildRevisionsContext } from '../src/renderer/ai/protocol'
import { redactGuardForPart } from '../src/renderer/ai/redact-guard'
import { executeTool } from '../src/renderer/ai/tools'
import { t } from '../src/renderer/i18n/locale'

/**
 * Words can be withheld anywhere in a file, not only in the lines the editor
 * edits. Wherever the model reads, it gets the label: the real tools, on a
 * real file.
 */

const SECRET = '13800138000'
const MARKER = '{{client phone}}'
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
const GO = 'xmlns:go="https://genspark.ai/genoffice/redaction/2026"'
const AUTHOR = 'w:author="An" w:date="2027-01-01T00:00:00Z"'
const LABEL = `<go:redact ${GO} w:label="client phone"/>`

const run = (text: string) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`
const hidden = (text = SECRET, more = '') =>
  `<w:r><w:rPr>${more}<w:bdr w:val="single" w:sz="6" w:color="6B4FC0"/>${LABEL}</w:rPr><w:t>${text}</w:t></w:r>`
/** the word in two runs, as formatting splits it */
const SPLIT = hidden(SECRET.slice(0, 4), '<w:b/>') + hidden(SECRET.slice(4))
const p = (...runs: string[]) => `<w:p>${runs.join('')}</w:p>`
const field = (code: string, result: string) =>
  `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${code} </w:instrText></w:r>` +
  `<w:r><w:fldChar w:fldCharType="separate"/></w:r>${result}<w:r><w:fldChar w:fldCharType="end"/></w:r>`
const WPS = 'http://schemas.microsoft.com/office/word/2010/wordprocessingShape'
const box = (inner: string) =>
  `<w:r><mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice Requires="wps" xmlns:wps="${WPS}"><w:drawing>` +
  '<wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="1" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/>' +
  '<wp:positionH relativeFrom="column"><wp:posOffset>0</wp:posOffset></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV>' +
  '<wp:extent cx="2000000" cy="900000"/><wp:wrapSquare wrapText="bothSides"/><wp:docPr id="1" name="Box"/>' +
  `<a:graphic><a:graphicData uri="${WPS}"><wps:wsp><wps:cNvSpPr txBox="1"/><wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="2000000" cy="900000"/></a:xfrm>` +
  '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></wps:spPr>' +
  `<wps:txbx><w:txbxContent>${inner}</w:txbxContent></wps:txbx><wps:bodyPr/></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></mc:Choice></mc:AlternateContent></w:r>`

const editors = new Set<Editor>()
afterEach(() => {
  for (const e of editors) e.destroy()
  editors.clear()
})

async function open(bodyXml: string, parts: Partial<Parameters<typeof buildDocx>[0]> = {}) {
  const parsed = await parseDocx(await buildDocx({ bodyXml, ...parts }))
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: editorExtensions,
    content: blocksToPmDoc(parsed.blocks) as never,
  })
  editors.add(editor)
  const removed: string[] = []
  const comments = {
    list: (): CommentInfo[] => parsed.comments,
    remove: (id: string) => removed.push(id) > 0,
    add: () => '9',
  }
  const notes = {
    list: (kind: string) => (kind === 'footnote' ? parsed.footnotes : parsed.endnotes),
  }
  const tool = async (name: string, input: Record<string, unknown> = {}) =>
    executeTool(
      editor,
      { id: '1', name, input } as never,
      { bullet: null, ordered: null } as never,
      undefined,
      undefined,
      undefined,
      comments as never,
      undefined,
      undefined,
      undefined,
      undefined,
      notes as never,
    )
  return { parsed, editor, tool, removed }
}

const PLACES: Record<string, string> = {
  'a text box': p(run('See '), box(p(run('Call '), SPLIT, run(' now')))),
  'an inserted word in a text box': p(
    box(p(run('Call '), `<w:ins w:id="5" ${AUTHOR}>${hidden()}</w:ins>`)),
  ),
  'a caption': `<w:p><w:pPr><w:pStyle w:val="Caption"/></w:pPr>${run('Figure ')}${field('SEQ Figure', run('1'))}${hidden()}</w:p>`,
  'a cross-reference': p(run('See '), field('REF x', run('no. ') + hidden())),
  'a field written short': p(
    run('See '),
    `<w:fldSimple w:instr=" REF x ">${run('no. ')}${hidden()}</w:fldSimple>`,
  ),
  'a mail merge field': p(run('See '), field('MERGEFIELD x', run('no. ') + hidden())),
  'a table cell with a text box': `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/></w:tblPr><w:tblGrid><w:gridCol w:w="3000"/></w:tblGrid><w:tr><w:tc>${p(hidden(), box(p(hidden())))}</w:tc></w:tr></w:tbl>`,
  'a table of contents': p(field('TOC \\o', SPLIT)),
  'a phonetic guide': p(
    run('See '),
    `<w:r><w:ruby><w:rubyPr/><w:rt>${hidden('ha')}</w:rt><w:rubyBase>${hidden()}</w:rubyBase></w:ruby></w:r>`,
  ),
  'a formula': p(
    run('See '),
    `<m:oMath><m:r><w:rPr>${LABEL}</w:rPr><m:t>${SECRET}</m:t></m:r></m:oMath>`,
  ),
  'a formula on its own line': p(
    `<m:oMathPara><m:oMath><m:r><w:rPr>${LABEL}</w:rPr><m:t>${SECRET}</m:t></m:r></m:oMath></m:oMathPara>`,
  ),
}

describe('a withheld word outside the plain lines of the body', () => {
  it.each(Object.entries(PLACES))('%s is read as its label', async (_place, xml) => {
    const { editor, tool } = await open(xml + p(run('End')))
    const read = await tool('read_blocks', { startBlockIndex: 0, endBlockIndex: 0 })
    expect(read.output).toContain(MARKER)
    expect(read.output).not.toContain(SECRET.slice(4))
    expect(buildDocContext(editor)).not.toContain(SECRET.slice(4))
  })

  it.each(Object.entries(PLACES))('%s is not taken away', async (_place, xml) => {
    const { editor, tool } = await open(xml + p(run('End')))
    const before = editor.state.doc
    const gone = { op: 'deleteBlocks', target: { blockIndexes: [0] } }
    const out = await tool('apply_ops', { ops: [gone] })
    expect(out.isError, out.output).toBe(true)
    expect(out.output).toContain(`(block 0, private placeholder ${MARKER})`)
    expect(editor.state.doc).toBe(before)
  })
})

const rel = (id: string, part: string) =>
  `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${part}" Target="${part}.xml"/>`
const part = (name: string, inner: string) => ({
  path: `word/${name}.xml`,
  xml: `<w:${name} ${W} ${GO}>${inner}</w:${name}>`,
  contentType: `application/vnd.openxmlformats-officedocument.wordprocessingml.${name}+xml`,
})
const note = (kind: string, id: number) =>
  `<w:${kind} w:id="${id}"><w:p><w:r><w:${kind}Ref/></w:r>${run(' Ask ')}${SPLIT}${run(' first')}` +
  `<w:ins w:id="9" ${AUTHOR}>${hidden()}</w:ins></w:p></w:${kind}>`

describe('notes, comments, headers and footers', () => {
  it('a footnote and an endnote, and the changes in them', async () => {
    const { parsed, editor, tool } = await open(
      p(
        run('Text'),
        '<w:r><w:footnoteReference w:id="2"/></w:r><w:r><w:endnoteReference w:id="3"/></w:r>',
      ),
      {
        extraRels: rel('n1', 'footnotes') + rel('n2', 'endnotes'),
        extraParts: [part('footnotes', note('footnote', 2)), part('endnotes', note('endnote', 3))],
      },
    )
    const read = await tool('read_notes')
    expect(read.output.match(/Ask \{\{client phone\}\} first\{\{client phone\}\}/g)).toHaveLength(2)
    expect(read.output).not.toContain(SECRET.slice(4))
    const stories = collectNoteRevisions(editor.state.doc, 'footnote', parsed.footnotes)
    const revisions = buildRevisionsContext(editor, stories)
    expect(revisions).toContain(`"${MARKER}"`)
    expect(revisions).not.toContain(SECRET)
    // the person still sees the words
    expect(stories[0]!.story.text).toBe(SECRET)
  })

  it('a comment and its reply; neither is deleted over the words', async () => {
    const comment = (id: number, inner: string) =>
      `<w:comment w:id="${id}" w:author="An">${inner}</w:comment>`
    const { editor, tool, removed, parsed } = await open(
      p(
        '<w:commentRangeStart w:id="0"/>',
        run('Here'),
        '<w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r>',
      ),
      {
        extraRels: rel('c1', 'comments'),
        extraParts: [
          part('comments', comment(0, p(run('Call '), SPLIT)) + comment(1, p(run('Free')))),
        ],
      },
    )
    parsed.comments[1]!.parentId = '0'
    const read = await tool('read_comments')
    expect(read.output).toContain(`Call ${MARKER}`)
    expect(read.output).not.toContain(SECRET.slice(4))
    expect(buildDocContext(editor, undefined, parsed.comments)).not.toContain(SECRET.slice(4))
    const out = await tool('delete_comment', { id: '0', withReplies: true })
    expect(out.output).toContain(`(comment 0, private placeholder ${MARKER})`)
    expect(out.summary).toBe(t('aiSumWriteDocumentFailed'))
    expect(removed).toEqual([])
    expect((await tool('delete_comment', { id: '1' })).isError).toBeFalsy()
  })

  it('the answer of add_comment', async () => {
    const { tool } = await open(p(run('Call '), hidden()))
    const out = await tool('add_comment', { blockIndex: 0, comment: 'Check' })
    expect(out.output).toContain(`Call ${MARKER}`)
    expect(out.output).not.toContain(SECRET)
  })

  it('the answer of add_comment beside a pending deletion', async () => {
    const replaced =
      `<w:del w:id="1" ${AUTHOR}><w:r><w:delText>100</w:delText></w:r></w:del>` +
      `<w:ins w:id="2" ${AUTHOR}>${run('200')}</w:ins>`
    const { tool } = await open(p(run('Pay '), replaced, run(' to '), hidden()))
    const whole = await tool('add_comment', { blockIndex: 0, comment: 'Check' })
    expect(whole.output).toContain(`anchored to "Pay 200 to ${MARKER}"`)
    const part = await tool('add_comment', { blockIndex: 0, text: 'Pay 200', comment: 'Check' })
    expect(part.output).toContain('anchored to "Pay 200"')
    const held = await tool('add_comment', {
      blockIndex: 0,
      text: `to ${SECRET.slice(0, 3)}`,
      comment: 'Check',
    })
    expect(held.output).toContain(`anchored to "to ${MARKER}"`)
  })

  it('a header: its lines, its text box, its changes', async () => {
    const { parsed } = await open(p(run('Text')), {
      headerXml:
        p(run('Title')) +
        p(run('Call '), SPLIT) +
        p(box(p(hidden()))) +
        p(`<w:ins w:id="11" ${AUTHOR}>${hidden()}</w:ins>`),
    })
    const header: HeaderFooter = { text: parsed.headerText ?? '', paras: parsed.headerParas! }
    const shown = hfModelText(header)
    expect(shown.editable).toContain(`Title\nCall ${MARKER}`)
    expect(shown.shownOnly).toBe(MARKER)
    expect(JSON.stringify(shown)).not.toContain(SECRET.slice(4))

    const check = (text: string) => {
      const next = applyHfText(header, hfTextFromModel(header, text))
      return { next, refusal: redactGuardForPart('set_header_footer', 'header', header, next) }
    }
    // the title changes, the line read as a label stays what it was
    const beside = check(shown.editable.replace('Title', 'New title'))
    expect(beside.refusal).toBeNull()
    expect(hfModelText(beside.next).editable).toBe(shown.editable.replace('Title', 'New title'))
    expect(check(`Title\nPlease call ${MARKER}`).refusal?.label).toBe('client phone')
    expect(check('').refusal?.label).toBe('client phone')

    const changes: StoryRevision[] = collectHfRevisions({
      sections: readSections(parsed),
      edits: {},
      links: {},
      parsed,
    })
    expect(changes.map((c) => c.story.modelText ?? c.story.text)).toEqual([MARKER])
  })
})
