import { describe, expect, it } from 'vitest'
import { alignTexts, compareDocuments, parseDocx } from '../src/index'
import { buildDocx } from './helpers/build-docx'

describe('comparison gaps without unique anchors', () => {
  it('keeps distant edits among repeated paragraphs at their own positions', async () => {
    const before = Array<string>(2400).fill('Case record: open')
    const after = [...before]
    after[25] = 'Case record: closed'
    after[2370] = 'Case record: pending'
    const doc = async (texts: string[]) =>
      parseDocx(
        await buildDocx({
          bodyXml: texts.map((s) => `<w:p><w:r><w:t>${s}</w:t></w:r></w:p>`).join(''),
        }),
      )
    const result = await compareDocuments(await doc(before), await doc(after))
    expect(result.summary).toEqual({
      unchangedParagraphs: 2398,
      changedParagraphs: 2,
      insertedParagraphs: 0,
      deletedParagraphs: 0,
      insertions: 2,
      deletions: 2,
      formatChanges: 0,
      carried: 0,
      moves: 0,
      skipped: 0,
    })
  })

  it('recognizes both directions of a sparse subsequence far from the diagonal', () => {
    const shorter = Array<string>(256).fill('Entry')
    const longer = ['New', ...shorter.flatMap((s) => [s, ...Array<string>(62).fill('Note')]), 'End']
    for (const [a, b] of [
      [shorter, longer],
      [longer, shorter],
    ] as const) {
      const alignment = alignTexts(a, b)
      const pairs = alignment.filter((p) => p.kind === 'pair')
      expect(alignment).toHaveLength(longer.length)
      expect(pairs).toHaveLength(shorter.length)
      expect(pairs.every((p) => a[p.left] === 'Entry' && b[p.right] === 'Entry')).toBe(true)
    }
  })

  it('keeps the old tie near the small-gap path', () => {
    expect(alignTexts(['a', 'b', 'a', 'b', 'a'], ['b', 'a', 'b', 'a', 'b'])).toEqual([
      { kind: 'removed', left: 0 },
      { kind: 'pair', left: 1, right: 0 },
      { kind: 'pair', left: 2, right: 1 },
      { kind: 'pair', left: 3, right: 2 },
      { kind: 'pair', left: 4, right: 3 },
      { kind: 'added', right: 4 },
    ])
  })

  it('emits an entire long one-sided gap in document order', () => {
    const count = 150_000
    const added = alignTexts([], Array<string>(count).fill('Entry'))
    expect(added).toHaveLength(count)
    expect(added.every((p, i) => p.kind === 'added' && p.right === i)).toBe(true)
  })
})
