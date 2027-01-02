/**
 * The inline objects of a run beyond text, tables and pictures: text Hangul
 * annotates (hp:dutmal) is Word's phonetic guide and characters it overlays
 * (hp:compose) stay as text; the rest is named here for the `dropped` report,
 * so that nothing in a run or a control goes missing without a word.
 */

import { generateRubyXml, type Run } from '../../docx-engine/src/index'
import { attr, children, descendants, firstChild, nodeName, textOf, type XNode } from './xml'

/** run children without a counterpart, by the name they are reported under */
const UNSUPPORTED_OBJECTS: Record<string, string> = {
  'hp:equation': 'equations',
  'hp:ole': 'ole-objects',
  'hp:textart': 'shapes',
  'hp:chart': 'charts',
  'hp:video': 'videos',
  'hp:btn': 'form-controls',
  'hp:radioBtn': 'form-controls',
  'hp:checkBtn': 'form-controls',
  'hp:comboBox': 'form-controls',
  'hp:listBox': 'form-controls',
  'hp:edit': 'form-controls',
  'hp:scrollBar': 'form-controls',
}

export const unsupportedObject = (name: string): string =>
  UNSUPPORTED_OBJECTS[name] ?? 'unsupported-objects'

/** what an inline object adds to a run in the format around it */
interface InlineObject {
  run: Pick<Run, 'text' | 'ruby'>
  /** reported when the text is kept but not the way Hangul draws it */
  changed?: string
}

/**
 * hp:compose, characters drawn over each other in one place. Word writes an enclosed character as
 * an EQ field, which our editor does not show, so the characters are kept side by side.
 */
function composedCharacters(node: XNode): InlineObject | null {
  const text = attr(node, 'composeText') ?? ''
  return text ? { run: { text }, changed: 'overlaid-characters' } : null
}

/** hp:dutmal, a small note set over or under a word: Word's phonetic guide, which only sits above */
function annotatedText(node: XNode, sizeHalfPoints: number | undefined): InlineObject | null {
  const part = (name: string): string => {
    const found = firstChild(node, name)
    return found
      ? children(found)
          .map((child) => textOf(child) ?? '')
          .join('')
      : ''
  }
  const text = part('hp:mainText')
  const rt = part('hp:subText')
  if (!text) return rt ? { run: { text: rt }, changed: 'annotations-moved' } : null
  if (!rt) return { run: { text } }
  return {
    run: { text, ruby: { rt, xml: generateRubyXml(text, rt, sizeHalfPoints ?? 20, 'ko-KR') } },
    ...(attr(node, 'posType') === 'BOTTOM' ? { changed: 'annotations-moved' } : {}),
  }
}

/** hp:compose or hp:dutmal as a run; null when it holds no text */
export const inlineObject = (
  node: XNode,
  sizeHalfPoints: number | undefined,
): InlineObject | null =>
  nodeName(node) === 'hp:compose' ? composedCharacters(node) : annotatedText(node, sizeHalfPoints)

/** the literal text of every hp:t below a node */
export function plainText(node: XNode): string {
  return descendants(node, 'hp:t')
    .flatMap((t) => children(t).map((child) => textOf(child) ?? ''))
    .join('')
}

/** the report name of a control that is not converted; null when it holds no text of its own */
export function unsupportedControl(name: string, node: XNode): string | null {
  if (!plainText(node).trim()) return null
  if (name === 'hp:hiddenComment') return 'hidden-comments'
  if (name === 'hp:fieldBegin' && attr(node, 'type') === 'MEMO') return 'memos'
  return 'unsupported-controls'
}
