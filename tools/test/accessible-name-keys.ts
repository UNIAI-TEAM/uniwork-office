import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'

function sources(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) out.push(...sources(path))
    else if (path.endsWith('.tsx')) out.push(path)
  }
  return out
}

/**
 * The literal keys of every `t('key')` call inside `node` (ternaries and templates included).
 * A call wrapped in a `*PlainLabel(...)` (it strips a hand-written trailing chord) goes to `plain`.
 */
function translatedKeys(node: ts.Node, into: Set<string>, plain: Set<string>): void {
  if (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text.endsWith('PlainLabel')
  ) {
    if (node.arguments[0]) translatedKeys(node.arguments[0], plain, plain)
    return
  }
  if (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === 't' &&
    node.arguments[0] &&
    ts.isStringLiteralLike(node.arguments[0])
  ) {
    into.add(node.arguments[0].text)
  }
  ts.forEachChild(node, (child) => translatedKeys(child, into, plain))
}

/** keys used as an accessible name: `aria-label` values and a button's own `{t('key')}` text */
export function accessibleNameKeys(
  renderer: string,
  sharedFiles: readonly string[] = [],
): { direct: Map<string, string[]>; plain: Map<string, string[]> } {
  const direct = new Map<string, string[]>()
  const plain = new Map<string, string[]>()
  for (const file of [...sources(renderer), ...sharedFiles]) {
    const text = readFileSync(file, 'utf8')
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const found = new Set<string>()
    const wrapped = new Set<string>()
    const visit = (node: ts.Node): void => {
      if (
        ts.isJsxAttribute(node) &&
        node.name.getText(source) === 'aria-label' &&
        node.initializer
      ) {
        translatedKeys(node.initializer, found, wrapped)
      }
      if (
        ts.isJsxElement(node) &&
        node.openingElement.tagName.getText(source) === 'button' &&
        // an aria-label names the button; its text is then only what a sighted user reads
        !node.openingElement.attributes.properties.some(
          (prop) => ts.isJsxAttribute(prop) && prop.name.getText(source) === 'aria-label',
        )
      ) {
        for (const child of node.children) {
          if (ts.isJsxExpression(child) && child.expression) {
            translatedKeys(child.expression, found, wrapped)
          }
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
    const where = relative(renderer, file).replace(/\\/g, '/')
    for (const key of found) direct.set(key, [...(direct.get(key) ?? []), where])
    for (const key of wrapped) plain.set(key, [...(plain.get(key) ?? []), where])
  }
  return { direct, plain }
}
