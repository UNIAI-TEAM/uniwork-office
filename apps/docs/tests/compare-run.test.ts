// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseDocx } from '@genoffice/docx-engine'
import { buildDocx } from '../../../packages/docx-engine/tests/helpers/build-docx'
import { ALL_COMPARE_SETTINGS, type CompareRequest } from '../src/renderer/compare-request'
import { compareSideTracked, runCompare, type ReviewContext } from '../src/renderer/review-actions'

afterEach(() => vi.unstubAllGlobals())

const p = (text: string) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`
const A = p('The first clause stands here.')
const B = p('The second clause follows it.')
const C = p('The third clause closes the list.')

const fileSide = async (bodyXml: string) => {
  const bytes = await buildDocx({ bodyXml })
  return {
    kind: 'file' as const,
    name: 'a.docx',
    author: 'Bo',
    bytes,
    parsed: await parseDocx(bytes),
  }
}

describe('Review > Compare', () => {
  it('opens the comparison as a new document, the moved paragraph as one move', async () => {
    const original = await fileSide(A + B + C)
    const current = await buildDocx({ bodyXml: B + C + A })
    const openResultTab = vi.fn<(data: Uint8Array) => Promise<void>>(async () => {})
    vi.stubGlobal('desktop', { openResultTab })
    const setStatus = vi.fn()
    const request: CompareRequest = {
      mode: 'compare',
      original,
      revised: { kind: 'current' },
      author: 'Bo',
      settings: ALL_COMPARE_SETTINGS,
      granularity: 'word',
      target: 'new',
    }
    await runCompare(
      { currentDocBytes: async () => current, setStatus } as unknown as ReviewContext,
      request,
    )

    expect(openResultTab).toHaveBeenCalledOnce()
    const made = await parseDocx(openResultTab.mock.calls[0][0])
    expect(made.internal.documentXml).toContain('<w:moveFrom ')
    expect(made.internal.documentXml).toContain('<w:moveTo ')
    expect(setStatus).toHaveBeenCalledWith(expect.stringContaining('1'))
  })

  it('says a picked document holds tracked changes, so Compare can ask first', async () => {
    const ctx = {} as ReviewContext
    const clean = await fileSide(A)
    const tracked = await fileSide(
      '<w:p><w:ins w:id="1" w:author="Bo"><w:r><w:t>new</w:t></w:r></w:ins></w:p>',
    )
    expect(await compareSideTracked(ctx, clean)).toBe(false)
    expect(await compareSideTracked(ctx, tracked)).toBe(true)
  })
})
