import { describe, expect, it } from 'vitest'
import { filterOptions, nextEnabledIndex, reconcileActiveIndex } from '../src/dropdown'

describe('Dropdown keyboard navigation', () => {
  it('filters catalog labels and values by every whitespace-separated term', () => {
    const choices = [
      { value: 'A', label: 'Quarterly Revenue' },
      { value: 'B', label: 'Quarterly Cost' },
    ]
    expect(filterOptions(choices, 'revenue a')).toEqual([choices[0]])
    expect(filterOptions(choices, 'QUARTERLY cost')).toEqual([choices[1]])
    expect(filterOptions(choices, '  ')).toEqual(choices)
    expect(filterOptions(choices, 'missing')).toEqual([])
  })
  const options = [{ disabled: true }, {}, { disabled: true }, {}]

  it('skips disabled options in both directions', () => {
    expect(nextEnabledIndex(options, 0, 1)).toBe(1)
    expect(nextEnabledIndex(options, 2, -1)).toBe(1)
  })

  it('finds the enabled Home and End targets and reports none when all are disabled', () => {
    expect(nextEnabledIndex(options, 0, 1)).toBe(1)
    expect(nextEnabledIndex(options, options.length - 1, -1)).toBe(3)
    expect(nextEnabledIndex([{ disabled: true }], 0, 1)).toBe(-1)
  })

  it('reconciles active indexes when options shrink or become disabled', () => {
    const choices = [
      { value: 'auto', disabled: true },
      { value: 'left' },
      { value: 'right', disabled: true },
      { value: 'center' },
    ]
    expect(reconcileActiveIndex(choices, 1, 'left')).toBe(1)
    expect(reconcileActiveIndex(choices, 0, 'auto')).toBe(1)
    expect(reconcileActiveIndex(choices, 2, 'right')).toBe(3)
    expect(reconcileActiveIndex(choices, 8, 'center')).toBe(3)
    expect(reconcileActiveIndex([{ value: 'auto', disabled: true }], 0, 'auto')).toBe(-1)
  })
})
