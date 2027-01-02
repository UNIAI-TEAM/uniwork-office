import { describe, expect, it } from 'vitest'
import { compareParagraphs, summarize } from '../src/renderer/editor/compare-core'

it('keeps the original removal-first position among repeated paragraphs', () => {
  expect(compareParagraphs(['intro', 'A', 'A', 'end'], ['intro', 'B', 'A', 'end'])).toEqual([
    { kind: 'same', left: 'intro', right: 'intro' },
    { kind: 'changed', left: 'A', right: 'B' },
    { kind: 'same', left: 'A', right: 'A' },
    { kind: 'same', left: 'end', right: 'end' },
  ])
  expect(compareParagraphs(['A', 'B'], ['B', 'A'])).toEqual([
    { kind: 'removed', left: 'A' },
    { kind: 'same', left: 'B', right: 'B' },
    { kind: 'added', right: 'A' },
  ])
})

describe('compareParagraphs', () => {
  it('reports identical documents as all same', () => {
    const entries = compareParagraphs(['a', 'b'], ['a', 'b'])
    expect(entries.every((e) => e.kind === 'same')).toBe(true)
    expect(summarize(entries)).toEqual({ added: 0, removed: 0, changed: 0 })
  })

  it('detects an added paragraph', () => {
    const entries = compareParagraphs(['a', 'c'], ['a', 'b', 'c'])
    expect(entries.map((e) => e.kind)).toEqual(['same', 'added', 'same'])
    expect(entries[1].right).toBe('b')
  })

  it('detects a removed paragraph', () => {
    const entries = compareParagraphs(['a', 'b', 'c'], ['a', 'c'])
    expect(entries.map((e) => e.kind)).toEqual(['same', 'removed', 'same'])
    expect(entries[1].left).toBe('b')
  })

  it('merges adjacent remove+add into changed', () => {
    const entries = compareParagraphs(
      ['title', 'old content', 'ending'],
      ['title', 'new content', 'ending'],
    )
    expect(entries.map((e) => e.kind)).toEqual(['same', 'changed', 'same'])
    expect(entries[1]).toMatchObject({ left: 'old content', right: 'new content' })
  })

  it('handles empty documents', () => {
    expect(compareParagraphs([], [])).toEqual([])
    expect(compareParagraphs([], ['x'])[0].kind).toBe('added')
    expect(compareParagraphs(['x'], [])[0].kind).toBe('removed')
  })
})
