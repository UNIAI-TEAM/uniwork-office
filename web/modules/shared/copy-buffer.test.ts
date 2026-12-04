import { expect, it } from 'vitest'
import { copyBuffer } from './copy-buffer'

it('transfers only the selected bytes without detaching the source', () => {
  const source = Uint8Array.of(9, 1, 2, 8)
  const copy = copyBuffer(source.subarray(1, 3))
  const received = structuredClone(copy, { transfer: [copy] })
  source[1] = 7
  expect([...new Uint8Array(received)]).toEqual([1, 2])
  expect([...source]).toEqual([9, 7, 2, 8])
})
