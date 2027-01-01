import { describe, expect, it } from 'vitest'
import type { RenderSlide } from '@genoffice/pptx-render'
import { captureHistorySelection, restoreHistorySelection } from '../src/renderer/history-selection'

const slide = {
  nodes: [
    { id: 'a', sourceId: 'new-a', durableId: 'e_1', type: 'shape' },
    { id: 'b', sourceId: 'new-b', durableId: 'e_2', type: 'shape' },
  ],
} as unknown as RenderSlide

const restoreTop = (s: RenderSlide | undefined, ids: string[], partPath?: string) =>
  restoreHistorySelection(s, { ids, groupIds: [] }, partPath).selectedIds

describe('restoreHistorySelection (#3520 item 3)', () => {
  it('keeps a selected object by durableId when sourceId changed on reparse', () => {
    expect(restoreTop(slide, ['old-a', 'e_1'])).toEqual(['new-a'])
  })

  it('keeps an exact sourceId match', () => {
    expect(restoreTop(slide, ['new-b'])).toEqual(['new-b'])
  })

  it('drops objects that no longer exist after undo', () => {
    expect(restoreTop(slide, ['old-a', 'deleted'])).toEqual([])
  })

  it('returns nothing when there was no selection', () => {
    expect(restoreTop(slide, [])).toEqual([])
    expect(restoreTop(undefined, ['e_1'])).toEqual([])
  })

  it('selects nothing when the step left another slide in front', () => {
    const copy = { ...slide, partPath: 'ppt/slides/slide1.xml' } as RenderSlide
    expect(restoreTop(copy, ['e_1'], 'ppt/slides/slide2.xml')).toEqual([])
    expect(restoreTop(copy, ['e_1'], 'ppt/slides/slide1.xml')).toEqual(['new-a'])
  })
})

describe('selection inside an entered group', () => {
  const node = (sourceId: string, durableId: string) => ({ sourceId, durableId, type: 'shape' })
  const deck = (nodes: unknown[], partPath = 'ppt/slides/slide1.xml') =>
    ({ nodes, partPath }) as unknown as RenderSlide
  const grouped = (prefix: string, children = ['c1', 'c2']) =>
    deck([
      node(`${prefix}-top`, 'e_1'),
      {
        sourceId: `${prefix}-g`,
        durableId: 'e_10',
        type: 'group',
        children: children.map((c) => node(`${prefix}-${c}`, `e_1${c.slice(1)}`)),
      },
    ])

  const step = (before: RenderSlide, after: RenderSlide, ids: string[], groupId: string | null) =>
    restoreHistorySelection(after, captureHistorySelection(before, ids, groupId), before.partPath)

  it('restores the entered group and the selected child', () => {
    expect(step(grouped('a'), grouped('a'), ['a-c2'], 'a-g')).toEqual({
      selectedIds: ['a-c2'],
      enteredGroupId: 'a-g',
    })
  })

  it('finds both again by durableId when a reparse changed the sourceIds', () => {
    expect(step(grouped('a'), grouped('b'), ['a-c2'], 'a-g')).toEqual({
      selectedIds: ['b-c2'],
      enteredGroupId: 'b-g',
    })
  })

  it('stays in the group when no child was selected', () => {
    expect(step(grouped('a'), grouped('b'), [], 'a-g')).toEqual({
      selectedIds: [],
      enteredGroupId: 'b-g',
    })
  })

  it('stays in the group with nothing selected when the child is gone', () => {
    expect(step(grouped('a'), grouped('a', ['c1']), ['a-c2'], 'a-g')).toEqual({
      selectedIds: [],
      enteredGroupId: 'a-g',
    })
  })

  it('selects the former child at top level when the group is gone', () => {
    const ungrouped = deck([node('u-c1', 'e_11'), node('u-c2', 'e_12')])
    expect(step(grouped('a'), ungrouped, ['a-c2'], 'a-g')).toEqual({
      selectedIds: ['u-c2'],
      enteredGroupId: null,
    })
  })

  it('leaves the group and selects nothing when group and child are gone', () => {
    expect(step(grouped('a'), deck([node('a-top', 'e_1')]), ['a-c2'], 'a-g')).toEqual({
      selectedIds: [],
      enteredGroupId: null,
    })
  })

  it('keeps a top-level selection made while a group was still entered', () => {
    expect(step(grouped('a'), grouped('b'), ['a-top'], 'a-g').selectedIds).toEqual(['b-top'])
  })

  it('leaves the group when the step left another slide in front', () => {
    const other = { ...grouped('a'), partPath: 'ppt/slides/slide2.xml' } as RenderSlide
    expect(step(grouped('a'), other, ['a-c2'], 'a-g')).toEqual({
      selectedIds: [],
      enteredGroupId: null,
    })
  })
})
