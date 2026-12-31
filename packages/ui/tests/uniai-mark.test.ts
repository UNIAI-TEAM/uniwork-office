import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement, Fragment } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { UniAiMark } from '../src/UniAiMark'

/** the web's Mind mark (packages/ui/brand/mind-mark.tsx): brain and circuit with round nodes */
const WEB_BRAIN = 'M6 18a4 4 0 01-2-7.465'
const WEB_CIRCUIT = 'M12 18h6a2 2 0 012 2v1'

it('gives every tile its own gradient id and fills from it', () => {
  const html = renderToStaticMarkup(
    createElement(
      Fragment,
      null,
      createElement(UniAiMark, { size: 22 }),
      createElement(UniAiMark, { size: 22 }),
    ),
  )
  const ids = [...html.matchAll(/<linearGradient id="([^"]+)"/g)].map((m) => m[1])
  expect(ids).toHaveLength(2)
  expect(new Set(ids).size).toBe(2)
  for (const id of ids) {
    // a usable url() reference: no characters that need escaping
    expect(id).toMatch(/^[\w-]+$/)
    expect(html).toContain(`fill="url(#${id})"`)
  }
})

it('draws the Mind tile of the web from the Mind tokens', () => {
  const tile = renderToStaticMarkup(createElement(UniAiMark, { size: 26 }))
  expect(tile).toContain(WEB_BRAIN)
  expect(tile).toContain(WEB_CIRCUIT)
  expect(tile.match(/<circle /g)).toHaveLength(4)
  expect(tile).toContain('rx="7.2"')
  for (const token of ['--mind-1', '--mind-2', '--mind-3'])
    expect(tile).toContain(`stop-color="var(${token})"`)
})

it('draws the glyph in currentColor and is decorative unless titled', () => {
  const glyph = renderToStaticMarkup(createElement(UniAiMark, { variant: 'glyph', size: 16 }))
  expect(glyph).toContain(WEB_BRAIN)
  expect(glyph).toContain('currentColor')
  expect(glyph).not.toContain('linearGradient')
  expect(glyph).toContain('aria-hidden="true"')

  const titled = renderToStaticMarkup(createElement(UniAiMark, { title: 'Mind' }))
  expect(titled).toContain('role="img"')
  expect(titled).toContain('aria-label="Mind"')
  // no size: the outer <svg> carries no width, so its container sizes it
  expect(titled.slice(0, titled.indexOf('>'))).not.toContain('width=')
})

it('has the web Mind colours in the light, dark and system-dark blocks', () => {
  const tokens = readFileSync(join(__dirname, '../src/tokens.css'), 'utf8')
  const values = (token: string) =>
    [...tokens.matchAll(new RegExp(`${token}:\\s*(#[0-9a-f]+);`, 'g'))].map((m) => m[1])
  expect(values('--mind-1')).toEqual(['#0044e3', '#4d8dff', '#4d8dff'])
  expect(values('--mind-2')).toEqual(['#00b4fc', '#35cbff', '#35cbff'])
  expect(values('--mind-3')).toEqual(['#02def5', '#5af0ff', '#5af0ff'])
})
