import { describe, expect, it } from 'vitest'
import { addTokenUsage, formatTokenCount, usageAriaLabel } from '../src/AiUsageChip'
import { AI_USAGE_LABELS } from '../src/strings-ai-usage'

describe('formatTokenCount', () => {
  it('keeps small counts verbatim', () => {
    expect(formatTokenCount(0)).toBe('0')
    expect(formatTokenCount(999)).toBe('999')
  })

  it('abbreviates thousands and millions', () => {
    expect(formatTokenCount(1000)).toBe('1k')
    expect(formatTokenCount(1234)).toBe('1.2k')
    expect(formatTokenCount(1234567)).toBe('1.2M')
    expect(formatTokenCount(2_000_000)).toBe('2M')
  })
})

describe('addTokenUsage', () => {
  it('preserves reported cache subsets without double-counting the displayed input total', () => {
    const usage = addTokenUsage(
      { inputTokens: 100, cacheReadTokens: 80 },
      {
        inputTokens: 40,
        outputTokens: 5,
        cacheReadTokens: 20,
        cacheWriteTokens: 10,
      },
    )
    expect(usage).toEqual({
      inputTokens: 140,
      outputTokens: 5,
      cacheReadTokens: 100,
      cacheWriteTokens: 10,
    })
    expect(usageAriaLabel(usage, 'en')).toBe(
      'Token usage for this reply: 140 input tokens, 5 output tokens',
    )
  })

  it('does not turn cache-only metadata into unknown input or output totals', () => {
    expect(addTokenUsage(undefined, { cacheReadTokens: 7 })).toEqual({ cacheReadTokens: 7 })
  })
  it('sums both sides across turns', () => {
    expect(
      addTokenUsage(addTokenUsage(undefined, { inputTokens: 100, outputTokens: 10 }), {
        inputTokens: 250,
        outputTokens: 35,
      }),
    ).toEqual({ inputTokens: 350, outputTokens: 45 })
  })

  it('keeps sides the provider never reported absent instead of zeroing them', () => {
    expect(addTokenUsage(undefined, { inputTokens: 5 })).toEqual({ inputTokens: 5 })
    expect(addTokenUsage({ inputTokens: 5 }, { outputTokens: 7 })).toEqual({
      inputTokens: 5,
      outputTokens: 7,
    })
  })

  it('does not mutate the accumulator', () => {
    const prev = { inputTokens: 1, outputTokens: 1 }
    addTokenUsage(prev, { inputTokens: 2, outputTokens: 2 })
    expect(prev).toEqual({ inputTokens: 1, outputTokens: 1 })
  })
})

describe('AI_USAGE_LABELS', () => {
  it('covers every ui language', () => {
    expect(Object.keys(AI_USAGE_LABELS).length).toBeGreaterThanOrEqual(21)
    for (const [lang, labels] of Object.entries(AI_USAGE_LABELS)) {
      expect(labels.runTitle.length, lang).toBeGreaterThan(0)
      expect(labels.sessionTitle.length, lang).toBeGreaterThan(0)
      expect(labels.inputTokens.length, lang).toBeGreaterThan(0)
      expect(labels.outputTokens.length, lang).toBeGreaterThan(0)
    }
  })
})

describe('usageAriaLabel', () => {
  it('spells out input and output tokens instead of the arrows', () => {
    expect(usageAriaLabel({ inputTokens: 1234, outputTokens: 300 }, 'en')).toBe(
      'Token usage for this reply: 1.2k input tokens, 300 output tokens',
    )
  })

  it('names the session total and skips a side the provider never reported', () => {
    expect(usageAriaLabel({ outputTokens: 7 }, 'en', true)).toBe(
      'Session token usage: 7 output tokens',
    )
  })
})
