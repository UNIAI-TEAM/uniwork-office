import { afterEach, expect, it } from 'vitest'
import { swapTextLayer } from '../src/renderer/text-layer-swap'

const layer = (...lines: string[]): HTMLElement => {
  const div = document.createElement('div')
  div.className = 'textLayer'
  for (const line of lines) {
    const span = document.createElement('span')
    span.textContent = line
    div.append(span, document.createElement('br'))
  }
  return div
}
const page = (...lines: string[]): HTMLElement => {
  const div = layer(...lines)
  document.body.append(div)
  return div
}
const run = (div: HTMLElement, i: number): Text =>
  div.querySelectorAll('span')[i]!.firstChild as Text
const selection = () => window.getSelection()!

afterEach(() => {
  selection().removeAllRanges()
  document.body.replaceChildren()
})

it('keeps the selected characters, in either direction', () => {
  const old = page('The quick brown fox', 'jumps over')
  selection().setBaseAndExtent(run(old, 1), 5, run(old, 0), 4)
  const next = layer('The quick brown fox', 'jumps over')
  swapTextLayer(old, next, true)
  expect(old.isConnected).toBe(false)
  expect(selection().anchorNode).toBe(run(next, 1))
  expect(selection().anchorOffset).toBe(5)
  expect(selection().focusNode).toBe(run(next, 0))
  expect(selection().focusOffset).toBe(4)
})

it('keeps a whole selected line within that line', () => {
  const old = page('first', 'second', 'third')
  const range = document.createRange()
  range.selectNodeContents(old.querySelectorAll('span')[1]!)
  selection().addRange(range)
  const next = layer('first', 'second', 'third')
  swapTextLayer(old, next, true)
  const kept = selection().getRangeAt(0)
  expect([kept.startContainer, kept.startOffset]).toEqual([run(next, 1), 0])
  expect([kept.endContainer, kept.endOffset]).toEqual([run(next, 1), 6])
})

it('keeps the end of a selection that lies on another page', () => {
  const old = page('page one')
  const other = page('page two')
  selection().setBaseAndExtent(run(old, 0), 5, run(other, 0), 4)
  const next = layer('page one')
  swapTextLayer(old, next, true)
  expect(selection().anchorNode).toBe(run(next, 0))
  expect(selection().anchorOffset).toBe(5)
  expect(selection().focusNode).toBe(run(other, 0))
  expect(selection().focusOffset).toBe(4)
})

it('does not select other words when the text of the page changed', () => {
  const old = page('The quick brown fox')
  selection().setBaseAndExtent(run(old, 0), 4, run(old, 0), 9)
  const next = layer('A slow brown fox')
  expect(swapTextLayer(old, next, true)).toBe(false)
  expect(next.isConnected).toBe(true)
  expect(selection().toString()).toBe('')
})

it.each([0, 1, 2])('clears a selection over three pages when page %i changed', (changed) => {
  for (const backward of [false, true]) {
    document.body.replaceChildren()
    const pages = ['page one', 'page two', 'page three'].map((text) => page(text))
    const ends = [run(pages[0]!, 0), 5, run(pages[2]!, 0), 4] as const
    if (backward) selection().setBaseAndExtent(ends[2], ends[3], ends[0], ends[1])
    else selection().setBaseAndExtent(...ends)
    expect(swapTextLayer(pages[changed]!, layer('other words'), true)).toBe(false)
    expect(selection().toString()).toBe('')
  }
})

it('keeps a selection over three pages while each of them is drawn again', () => {
  const pages = ['page one', 'page two', 'page three'].map((text) => page(text))
  selection().setBaseAndExtent(run(pages[2]!, 0), 4, run(pages[0]!, 0), 5)
  const before = selection().toString()
  for (const [i, text] of ['page one', 'page two', 'page three'].entries())
    expect(swapTextLayer(pages[i]!, layer(text), true)).toBe(true)
  expect(selection().toString()).toBe(before)
})

it('leaves a selection elsewhere alone', () => {
  const old = page('page one')
  const other = page('page two')
  selection().setBaseAndExtent(run(other, 0), 0, run(other, 0), 4)
  swapTextLayer(old, layer('page one'), true)
  expect(selection().toString()).toBe('page')
})

it('clears the selection when the rest of the page is still to come', () => {
  const pages = ['page one', 'page two', 'page three'].map((text) => page(text))
  selection().setBaseAndExtent(run(pages[2]!, 0), 4, run(pages[0]!, 0), 5)
  const next = layer('page two')
  expect(swapTextLayer(pages[1]!, next, false)).toBe(false)
  next.append(layer('late words').firstChild!)
  expect(selection().toString()).toBe('')
})
