/**
 * The colour button of the format panes. The colour is a swatch that only its stylesheet gives a
 * size: a class without a rule leaves an empty box with an arrow.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'
import { ColorWell } from '../src/renderer/components/ColorWell'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const here = dirname(fileURLToPath(import.meta.url))
const css = readFileSync(join(here, '..', 'src', 'renderer', 'styles.css'), 'utf8')

describe('ColorWell', () => {
  it('shows its colour, has a name, and every part of it is styled', async () => {
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => {
      root.render(
        createElement(ColorWell, { value: '#4472c4', label: 'Solid fill', onPick: () => {} }),
      )
    })
    const button = host.querySelector('button')!
    expect(button.getAttribute('aria-label')).toBe('Solid fill')
    const swatch = button.querySelector<HTMLElement>('.fp-color-well-swatch')!
    expect(swatch.style.background).toBe('rgb(68, 114, 196)')
    await act(async () => button.click())
    const classes = [...host.querySelectorAll('[class*="fp-color"]')]
      .flatMap((el) => [...el.classList])
      .filter((name) => name.startsWith('fp-color'))
    expect(classes).toContain('fp-color-pop')
    for (const name of new Set(classes))
      expect(css, name).toMatch(new RegExp(`\\.${name}(?![\\w-])[^{}]*\\{`))
    expect(/\.fp-color-well-swatch \{[^}]*height:/.test(css)).toBe(true)
    await act(async () => root.unmount())
    host.remove()
  })
})
