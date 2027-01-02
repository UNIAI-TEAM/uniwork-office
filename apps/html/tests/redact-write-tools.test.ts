import { describe, expect, it, vi } from 'vitest'
import { buildParseMap } from '../src/renderer/document/parse-map'
import { compileOps, type HtmlOp } from '../src/renderer/document/ops'
import { applyPatches } from '../src/renderer/document/patch'
import { buildProjection } from '../src/renderer/ai/redact'
import { t } from '../src/renderer/i18n/locale'
import { createHtmlSkillCore, type HtmlDocAccess } from '../src/renderer/ai/tools'

/**
 * The model reads a withheld word as `{{label}}`. No write of it may take that
 * word, or the mark that hides it, out of the page.
 */

const SECRET = '13800138000'
const PAGE =
  `<!doctype html><html><head><title>T</title></head><body>` +
  `<p>Call <span data-gx-redact="client">${SECRET}</span> now</p>` +
  `<img data-gx-redact-src="logo" src="https://example.com/${SECRET}.png">` +
  `<script>const key = /*gx:redact:key*/"${SECRET}"</script><h1>Title</h1></body></html>`

function page(initial = PAGE) {
  let text = initial
  let version = 1
  const mapOf = () => buildParseMap(text, version, null)
  const writePage = vi.fn(async () => ({ ok: true, html: '<h1>New</h1>' }))
  const planBrief = vi.fn(async () => ({ ok: false as const, error: 'not asked' }))
  const access = {
    getText: () => text,
    getVersion: () => version,
    getMap: mapOf,
    getLastManualVersion: () => 0,
    getFilePath: () => '/tmp/page.html',
    getSelectedSid: () => null,
    applyOps: (ops: HtmlOp[]) => {
      const { errors, patches } = compileOps(text, mapOf(), ops)
      if (errors.length) return { ok: false, errors }
      text = applyPatches(text, patches)
      version++
      return { ok: true, ranges: [] }
    },
    replaceAll: (html: string) => {
      text = html
      version++
    },
    writePage,
    planBrief,
    confirmBrief: vi.fn(),
  } as unknown as HtmlDocAccess
  const core = createHtmlSkillCore(access)
  core.buildContext()
  return {
    writePage,
    planBrief,
    hide: (next: string) => (text = next),
    text: () => text,
    run: async (name: string, input: Record<string, unknown>) =>
      core.executeTool({ id: 'c1', name, input }),
  }
}

describe('a write of the model that would take a withheld word away', () => {
  it.each([
    ['write_document', { plan: 'a page about cats' }, 'aiToolWritePageFailed'],
    ['plan_page', { mode: 'new' }, 'aiToolPlanRejected'],
    ['plan_page', { mode: 'redesign' }, 'aiToolPlanRejected'],
  ] as const)('%s %j is refused before anything is written or asked', async (name, input, says) => {
    const doc = page()
    const out = await doc.run(name, input)
    expect(out).toMatchObject({ isError: true, summary: t(says) })
    expect(out.mutated).toBeFalsy()
    expect(out.output).toContain('{{client}}')
    expect(out.output).not.toContain(SECRET)
    expect(doc.text()).toBe(PAGE)
    expect(doc.writePage).not.toHaveBeenCalled()
    expect(doc.planBrief).not.toHaveBeenCalled()
  })

  it('a word hidden while the page is being written is kept', async () => {
    const doc = page('<h1>Title</h1>')
    doc.writePage.mockImplementation(async () => {
      doc.hide(PAGE)
      return { ok: true, html: '<h1>New</h1>' }
    })
    expect(await doc.run('write_document', { plan: 'x' })).toMatchObject({ isError: true })
    expect(doc.text()).toBe(PAGE)
  })

  it.each([
    ['the mark of a word', ' data-gx-redact="client"', ''],
    ['the tag that holds it', '<span data-gx-redact="client">', '<span>'],
    ['the name of the mark', 'data-gx-redact=', 'data-old='],
    ['the mark of an attribute', 'data-gx-redact-src="logo" ', ''],
    ['the mark in a script', '/*gx:redact:key*/', ''],
    ['a script made a text', '<script>', '<p>'],
    ['a comment around it', '<p>Call ', '<!-- <p>Call '],
  ])('apply_ops does not take off %s', async (_, old, next) => {
    const doc = page()
    const out = await doc.run('apply_ops', { ops: [{ op: 'str_replace', old, new: next }] })
    expect(out).toMatchObject({ isError: true })
    expect(out.output).toContain('withheld from the model')
    expect(out.output).not.toContain(SECRET)
    expect(doc.text()).toBe(PAGE)
  })

  it('edits beside it are written', async () => {
    const doc = page()
    const ops = [
      { op: 'str_replace', old: '<p>Call', new: '<p class="a">Please call' },
      { op: 'str_replace', old: '<h1>Title', new: '<h1>Name' },
    ]
    expect((await doc.run('apply_ops', { ops })).isError).toBeFalsy()
    const text = doc.text()
    expect(text).toContain('Please call <span')
    expect(text.split(SECRET)).toHaveLength(4)
    expect(buildProjection(text, buildParseMap(text, 9, null)).view).not.toContain(SECRET)
  })

  it('a page that hides nothing is written whole', async () => {
    const doc = page('<h1>Title</h1>')
    expect((await doc.run('write_document', { plan: 'x' })).isError).toBeFalsy()
    expect(doc.text()).toBe('<h1>New</h1>')
  })
})
