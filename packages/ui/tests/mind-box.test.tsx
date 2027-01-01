/** @vitest-environment jsdom */
// UNI-3062 point 13: every box that writes to Mind is one shared box, drawn as the web's composer
// (dev-uniwork packages/views/ai/ask-uni-composer.tsx): the field, then one row with "+" at its
// left, an editor's own tools beside it, and the picker and the round Send at its right.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { act, createElement as h } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AiComposer } from '../src/AiComposer'
import { AskUniAdapterProvider, AskUniComposerBox } from '../src/ask-uni'
import { fakeAdapter } from './ask-uni-kit'
import { MindBox, MindSend } from '../src/mind-box/MindBox'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const here = dirname(fileURLToPath(import.meta.url))
const css = readFileSync(join(here, '../src/mind-box/mind-box.css'), 'utf8')

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const slot = (name: string) => h('span', { 'data-test': name }, name)
const order = (row: Element) =>
  [...row.querySelectorAll('[data-test], button[aria-label]')].map(
    (el) => el.getAttribute('data-test') ?? el.getAttribute('aria-label'),
  )

describe('MindBox', () => {
  it('draws what stands above, the field, then one row: "+", tools, then the picker and Send', () => {
    act(() =>
      root.render(
        h(
          MindBox,
          {
            above: slot('above'),
            plus: slot('plus'),
            tools: slot('tools'),
            end: slot('picker'),
            send: h(MindSend, { 'aria-label': 'Send' }),
          },
          h('textarea', { className: 'mind-box-field' }),
        ),
      ),
    )
    const box = host.querySelector('.mind-box')!
    expect([...box.children].map((el) => el.getAttribute('data-test') ?? el.tagName)).toEqual([
      'above',
      'TEXTAREA',
      'DIV',
    ])
    const row = box.querySelector('.mind-box-row')!
    expect(order(row)).toEqual(['plus', 'tools', 'picker', 'Send'])
    expect(row.querySelector('.mind-box-start [data-test="plus"]')).not.toBeNull()
    expect(row.querySelector('.mind-box-end [data-test="picker"]')).not.toBeNull()
  })

  it('takes the popover attributes a selection box needs', () => {
    act(() =>
      root.render(h(MindBox, { role: 'dialog', 'aria-label': 'Ask', className: 'ai-ask-pop' })),
    )
    const box = host.querySelector('[role="dialog"]')!
    expect(box.className).toBe('mind-box ai-ask-pop')
    expect(box.getAttribute('aria-label')).toBe('Ask')
  })

  it('Send is an arrow up; while Mind answers it is the Stop square', () => {
    act(() => root.render(h(MindSend, { 'aria-label': 'Send' })))
    let button = host.querySelector('button')!
    expect(button.className).toBe('mind-send')
    expect(button.querySelector('svg')!.getAttribute('data-glyph')).toBe('send')
    act(() => root.render(h(MindSend, { 'aria-label': 'Stop', stop: true })))
    button = host.querySelector('button')!
    expect(button.className).toBe('mind-send is-stop')
    expect(button.querySelector('svg')!.getAttribute('data-glyph')).toBe('stop')
  })
})

describe('the two composers draw the shared box', () => {
  it('an editor panel: "+" left, its tools beside it, the picker right, before Send', () => {
    act(() =>
      root.render(
        h(AiComposer, {
          value: 'x',
          busy: false,
          placeholder: 'p',
          sendLabel: 'Send',
          stopLabel: 'Stop',
          iconOnly: true,
          plus: slot('plus'),
          tools: slot('tools'),
          picker: slot('picker'),
          onChange: () => {},
          onSend: () => {},
          onStop: () => {},
        }),
      ),
    )
    const box = host.querySelector('.mind-box.ai-input-box')!
    expect(box.querySelector('textarea.mind-box-field')).not.toBeNull()
    expect(order(box.querySelector('.mind-box-row.ai-input-footer')!)).toEqual([
      'plus',
      'tools',
      'picker',
      'Send',
    ])
    const send = box.querySelector('.mind-send.ai-send-btn')!
    expect(send.querySelector('[data-glyph="send"]')).not.toBeNull()
    expect(send.querySelector('img')).toBeNull()
  })

  it('Ask: the same box and the same Send', () => {
    act(() =>
      root.render(
        h(AskUniAdapterProvider, {
          adapter: fakeAdapter().adapter,
          children: h(AskUniComposerBox, {
            value: 'x',
            onValueChange: () => {},
            onSend: () => {},
            onStop: () => {},
            streaming: false,
            rowStart: slot('plus'),
            rowEnd: slot('picker'),
          }),
        }),
      ),
    )
    const box = host.querySelector('.mind-box.askuni2-composer-box')!
    expect(box.querySelector('textarea.mind-box-field')).not.toBeNull()
    expect(order(box.querySelector('.mind-box-row')!)).toEqual(['plus', 'picker', 'Send'])
    expect(box.querySelector('.mind-send [data-glyph="send"]')).not.toBeNull()
  })
})

/** the declarations of the first rule whose selector list is exactly `selector` */
function rule(selector: string): string {
  const start = css.indexOf(`\n${selector} {`)
  expect(start, `${selector} is styled`).toBeGreaterThanOrEqual(0)
  return css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start))
}

describe("the box's look is the web's", () => {
  it('frame: 20px corners, 8px padding and gap, the quiet edge, a control edge on focus', () => {
    const frame = rule('.mind-box')
    expect(frame).toContain('border-radius: 20px')
    expect(frame).toContain('padding: 8px')
    expect(frame).toContain('gap: 8px')
    expect(frame).toContain('border: 1px solid var(--border)')
    expect(rule('.mind-box:has(.mind-box-field:focus)')).toContain(
      'border-color: var(--border-control)',
    )
  })

  it('the field grows with what it shows, so a long placeholder has no scroll arrows', () => {
    expect(rule('.mind-box .mind-box-field')).toContain('field-sizing: content')
  })

  it("Send is the web's rounded square, round while it is a Stop, and painted Mind's blue", () => {
    const send = rule('.mind-box .mind-send')
    expect(send).toContain('border-radius: 8px')
    expect(rule('.mind-box .mind-send.is-stop')).toContain('border-radius: 999px')
    expect(send).toContain('background: var(--mind-action)')
    expect(send).toContain('color: var(--mind-action-text)')
    expect(css).not.toContain('var(--accent')
  })

  it('has its blue in the light, dark and system-dark blocks of the tokens', () => {
    const tokens = readFileSync(join(here, '../src/tokens.css'), 'utf8')
    expect(tokens.match(/--mind-action:\s*#/g)).toHaveLength(3)
    expect(tokens.match(/--mind-action-text:\s*#/g)).toHaveLength(3)
  })

  it('every box over selected text is the shared box', () => {
    const boxes = [
      'packages/ui/src/SelectionAskPopover.tsx',
      'packages/ui/src/AiAskBox.tsx',
      'apps/pdf/src/renderer/AiAskPopover.tsx',
      'apps/html/src/renderer/components/AiAskPopover.tsx',
      'apps/slides/src/renderer/components/AiAskPopover.tsx',
      'apps/sheets/src/renderer/ai/AiSelectionAsk.tsx',
    ]
    for (const file of boxes) {
      const src = readFileSync(join(here, '../../..', file), 'utf8')
      expect(src, file).toMatch(/<MindBox\b/)
      expect(src, file).toContain('mind-box-field ai-ask-pop-input')
      expect(src, file).toContain('mind-cta ai-ask-confirm')
      expect(src, file).not.toMatch(/className="ai-ask-(cancel|confirm)"/)
    }
  })

  it("the button at a selection says Hỏi Mind in Mind's blue in every editor", () => {
    const buttons = {
      docs: '.ai-ask-trigger',
      sheets: '.ai-ask-trigger',
      slides: '.ai-ask-trigger',
      markdown: '.ai-ask-trigger',
      html: '.hx-float-btn.ask',
      pdf: '.pdf-sel-popup button.pdf-sel-ask',
    }
    for (const [app, selector] of Object.entries(buttons)) {
      const src = readFileSync(join(here, '../../../apps', app, 'src/renderer/styles.css'), 'utf8')
      const start = src.indexOf(`\n${selector} {`)
      expect(start, `${app} styles ${selector}`).toBeGreaterThanOrEqual(0)
      expect(src.slice(start, src.indexOf('}', start)), app).toContain('color: var(--mind-action)')
    }
  })

  it('no editor styles a composer or a selection box of its own', () => {
    const own =
      /\.ai-input-box|\.ai-input(?![\w-])|\.ai-input-hint|\.ai-input-footer|\.ai-send-btn|\.ai-attach-btn|\.ai-ask-pop-input|\.ai-ask-confirm|\.ai-ask-cancel/
    for (const app of ['docs', 'sheets', 'slides', 'pdf', 'markdown', 'html']) {
      const sheet = readFileSync(
        join(here, `../../../apps/${app}/src/renderer/styles.css`),
        'utf8',
      ).replace(/\/\*[\s\S]*?\*\//g, '')
      const selectors = [...sheet.matchAll(/([^{}]+)\{/g)].map((m) => m[1]!.trim())
      expect(
        selectors.filter((s) => own.test(s)),
        app,
      ).toEqual([])
    }
  })
})
