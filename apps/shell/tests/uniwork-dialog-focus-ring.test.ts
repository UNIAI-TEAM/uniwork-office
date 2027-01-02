// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * UNI-3045: a dialog button keeps its focus ring while the mouse rests on it. jsdom has no hover and
 * ranks no selectors, so the shipped sheets are cascaded here: the states are written as classes
 * (a class weighs what a pseudo-class does) and the heaviest, then latest, box-shadow wins.
 */

const dir = join(__dirname, '../src/renderer/src')
const SHEETS = [
  'home.css',
  'tabbar.css',
  'uniwork-folders/uniwork-folders.css',
  'uniwork-folders/save-dialog.css',
]

/** the sheet without comments and without at-rule blocks */
function plain(css: string): string {
  let out = ''
  let depth = 0
  for (const part of css.replace(/\/\*[\s\S]*?\*\//g, '').split(/(@[^{;]+\{|\{|\})/)) {
    if (depth === 0 && part.startsWith('@')) depth = 1
    else if (depth > 0) depth += part.endsWith('{') ? 1 : part === '}' ? -1 : 0
    else out += part
  }
  return out
}

const asClasses = (selector: string) =>
  selector.replace(/:(hover|focus-visible|focus|active)(?![\w-])/g, '.is-$1')

function weight(selector: string): number {
  const open = selector.replace(/:not\(([^()]*)\)/g, ' $1')
  const attributes = open.match(/\[[^\]]*\]/g)?.length ?? 0
  const rest = open.replace(/\[[^\]]*\]/g, ' ')
  const ids = rest.match(/#[\w-]+/g)?.length ?? 0
  const classes = rest.match(/[.:][\w-]+/g)?.length ?? 0
  const types = rest.match(/(^|[\s>+~])[a-z][\w-]*/gi)?.length ?? 0
  return ids * 10000 + (classes + attributes) * 100 + types
}

function boxShadowOf(el: Element): string {
  let best = { weight: -1, value: '' }
  for (const sheet of SHEETS) {
    for (const chunk of plain(readFileSync(join(dir, sheet), 'utf8')).split('}')) {
      const [selectors, body] = chunk.split('{')
      const value = body?.match(/(?:^|;)\s*box-shadow:\s*([^;]+)/)?.[1]?.trim()
      if (!value) continue
      for (const one of selectors!.split(',')) {
        const selector = asClasses(one.trim())
        let matches = false
        try {
          matches = el.matches(selector)
        } catch {
          // a pseudo-element: never this button
        }
        if (matches && weight(selector) >= best.weight) best = { weight: weight(selector), value }
      }
    }
  }
  return best.value
}

const panel = '<div class="uw-lock-panel"><button class="btn btn-primary uw-lock-action">'
const footer = (button: string) =>
  `<div class="modal uw-act uwf-picker"><div class="modal-buttons"><button class="btn ${button}">`

describe('the focus ring of a dialog button, under the mouse', () => {
  it.each([
    ['the refused-open panel', panel],
    ['the picker Save', footer('btn-primary uwf-picker-confirm')],
    ['the picker Cancel', footer('btn-secondary')],
  ])('stays on %s', (_name, markup) => {
    document.body.innerHTML = markup
    const button = document.querySelector('button')!
    button.classList.add('is-hover')
    expect(boxShadowOf(button)).not.toContain('--accent-soft')
    button.classList.add('is-focus-visible')
    expect(boxShadowOf(button)).toContain('0 0 0 3px var(--accent-soft)')
    button.classList.remove('is-hover')
    expect(boxShadowOf(button)).toContain('0 0 0 3px var(--accent-soft)')
  })
})
