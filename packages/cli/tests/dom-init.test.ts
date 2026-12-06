// @vitest-environment node
import { expect, it } from 'vitest'
import { ensureDom } from '../src/dom'

it('uses one DOM when two conversions start together', async () => {
  await Promise.all([ensureDom(), ensureDom()])
  expect(document.defaultView).toBe(window)
  expect(document.createElement('p')).toBeInstanceOf(HTMLElement)
  expect(document.createRange()).toBeInstanceOf(Range)
})
