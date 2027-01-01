/** Characters of `layer` before a selection endpoint inside it */
function textOffset(layer: HTMLElement, node: Node, offset: number): number {
  const range = document.createRange()
  range.setStart(layer, 0)
  range.setEnd(node, offset)
  return range.toString().length
}

/**
 * The text position `offset` characters into `layer`. Between two runs, a selection
 * starts at the next run and ends at the previous one, so it covers no extra line.
 */
function textPoint(layer: HTMLElement, offset: number, isStart: boolean): [Node, number] {
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT)
  let rest = offset
  let last: [Node, number] = [layer, 0]
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const length = node.textContent!.length
    if (isStart ? rest < length : rest <= length) return [node, rest]
    rest -= length
    last = [node, length]
  }
  return last
}

/**
 * Put `next` in the place of a page's text layer. A page is drawn again after every
 * save, and dropping the old layer would drop the text the user selected meanwhile:
 * the selection moves to the same characters of `next` when the page reads the same.
 * When it does not, a selection that runs through the page is cleared as a whole, for it
 * would cover words the user never selected; the result is then false. The same goes for
 * a `next` that is not `complete`: the text still to come would join the selection.
 */
export function swapTextLayer(
  previous: HTMLElement,
  next: HTMLElement,
  complete: boolean,
): boolean {
  const selection = window.getSelection()
  const { anchorNode, focusNode } = selection ?? {}
  const range = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null
  if (!selection || !range || range.collapsed || !anchorNode || !focusNode) {
    previous.replaceWith(next)
    return true
  }
  const same = complete && previous.textContent === next.textContent
  if (!same && range.intersectsNode(previous)) {
    selection.removeAllRanges()
    previous.replaceWith(next)
    return false
  }
  if (!previous.contains(anchorNode) && !previous.contains(focusNode)) {
    previous.replaceWith(next)
    return true
  }
  const { anchorOffset, focusOffset } = selection
  const forward = range.startContainer === anchorNode && range.startOffset === anchorOffset
  // An endpoint on another page stays where it is
  const moved = (node: Node, offset: number, isStart: boolean): (() => [Node, number]) => {
    if (!previous.contains(node)) return () => [node, offset]
    const chars = textOffset(previous, node, offset)
    return () => textPoint(next, chars, isStart)
  }
  const anchor = moved(anchorNode, anchorOffset, forward)
  const focus = moved(focusNode, focusOffset, !forward)
  previous.replaceWith(next)
  selection.setBaseAndExtent(...anchor(), ...focus())
  return true
}
