// A command the web frame cannot run is not shown there, and a command that needs a
// saved file is not offered before there is one.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { act, createElement, type ComponentType } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { resetForTest } from '../src/renderer/capabilities'

vi.mock('react-konva', () => {
  const stub = () => null
  return {
    Stage: stub,
    Layer: stub,
    Rect: stub,
    Group: stub,
    Transformer: stub,
    Line: stub,
    Arrow: stub,
    Text: stub,
    Ellipse: stub,
    Image: stub,
    Path: stub,
    Circle: stub,
    Arc: stub,
  }
})

import { DEFAULT_INK_PRESETS } from '../src/renderer/ink-presets'
import { Ribbon } from '../src/renderer/components/Ribbon'
import { NewSlideMore } from '../src/renderer/components/ribbon-shared'
import { LocaleProvider, setModuleLang } from '../src/renderer/i18n/locale'
import { RIBBON_STATE } from './helpers/ribbon-state'

const here = dirname(fileURLToPath(import.meta.url))

function ribbonProps(): Record<string, unknown> {
  const src = readFileSync(join(here, '../src/renderer/components/Ribbon.tsx'), 'utf8')
  const head = src.slice(src.indexOf('export function Ribbon({'), src.indexOf('}: Props) {'))
  const props: Record<string, unknown> = {}
  for (const [, n] of head.matchAll(/^ {2}([A-Za-z0-9]+),?$/gm))
    props[n!] = /^on[A-Z]/.test(n!) ? vi.fn() : undefined
  return {
    ...props,
    ...RIBBON_STATE,
    hasDoc: true,
    zoom: 1,
    selectedIds: [],
    collapsedGroups: [],
    inkPresets: DEFAULT_INK_PRESETS,
    inkActiveId: DEFAULT_INK_PRESETS[0]!.id,
    showThumbs: true,
    transition: 'none',
    transitionSound: { kind: 'none' },
  }
}

let root: Root | null = null
let container: HTMLElement | null = null

/** a preload stand-in: the web frame's capabilities, every other member a no-op */
function setWeb(web: boolean): void {
  const api: Record<string, unknown> = web
    ? { capabilities: { platform: 'web', save: true, saveAs: true, desktopFeatures: false } }
    : {}
  ;(window as unknown as { slidesApi?: unknown }).slidesApi = new Proxy(api, {
    get: (obj, key: string) =>
      key in obj || key === 'capabilities'
        ? obj[key]
        : key.startsWith('on')
          ? () => () => {}
          : () => Promise.resolve(undefined),
  })
  resetForTest()
}

function mount(component: unknown, props: Record<string, unknown>): HTMLElement {
  container = document.body.appendChild(document.createElement('div'))
  root = createRoot(container)
  setModuleLang('en')
  act(() =>
    root!.render(
      createElement(LocaleProvider, {
        initial: 'en',
        children: createElement(component as ComponentType<Record<string, unknown>>, props),
      }),
    ),
  )
  return container
}

const button = (text: string) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent === text)
const press = (el: Element) =>
  act(() => {
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    ;(el as HTMLElement).click()
  })
const tab = (label: string) =>
  press([...document.querySelectorAll('button.ribbon-tab')].find((b) => b.textContent === label)!)

afterEach(() => {
  act(() => root?.unmount())
  container?.remove()
  root = null
  setWeb(false)
})

describe.each([
  ['desktop', false],
  ['web', true],
] as const)('%s ribbon', (_name, web) => {
  const shown = (el: unknown) => (web ? expect(el).toBeUndefined() : expect(el).toBeDefined())

  it('Insert: Screenshot, Object and Record Audio', () => {
    setWeb(web)
    mount(Ribbon, ribbonProps())
    tab('Insert')
    shown(button('Screenshot'))
    shown(button('Object'))
    press(button('Audio')!)
    shown(button('Record Audio…'))
  })

  it('New Slide: Outline and Reuse Slides', () => {
    setWeb(web)
    mount(NewSlideMore, { onRun: vi.fn() })
    expect(button('Duplicate Slide')).toBeDefined()
    shown(button('Outline…'))
    shown(button('Reuse Slides…'))
  })

  it('Transitions: Other Sound', () => {
    setWeb(web)
    mount(Ribbon, ribbonProps())
    tab('Transitions')
    press(document.querySelector('[aria-label="Sound:"]')!)
    const options = [...document.querySelectorAll('[role="option"], button')].map(
      (b) => b.textContent ?? '',
    )
    expect(options.some((o) => o.includes('[No Sound]') || /no sound/i.test(o))).toBe(true)
    expect(options.some((o) => o.includes('Other Sound'))).toBe(!web)
  })
})

describe('File > Rename and Move', () => {
  const fileMenu = (hasPath: boolean) => {
    setWeb(false)
    mount(Ribbon, { ...ribbonProps(), hasPath, macChrome: false })
    const file = document.querySelector('.ribbon-tab-file') as HTMLButtonElement
    press(file)
    return [button('Rename'), button('Move')]
  }

  it('are off for a deck never saved', () => {
    for (const b of fileMenu(false)) expect(b!.disabled).toBe(true)
  })

  it('are on once the deck has a file', () => {
    for (const b of fileMenu(true)) expect(b!.disabled).toBe(false)
  })
})
