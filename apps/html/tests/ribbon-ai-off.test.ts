/**
 * Visual r2 H-07: when the host does not grant AI the ribbon used to drop the AI group without a
 * word. It now keeps one AI entry that says why it is off (aria-disabled so it still takes hover
 * and focus), and a granted AI keeps the normal group.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { Ribbon } from '../src/renderer/components/Ribbon'
import { appStrings } from '../src/renderer/i18n/strings-app'
import { resetForTest } from '../src/renderer/capabilities'
import { strings } from '../src/renderer/i18n/strings'

beforeEach(() => vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true))
const cleanups: Array<() => void> = []
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup())
  vi.unstubAllGlobals()
  resetForTest()
})

function renderRibbon(extra: Record<string, unknown>) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const noop = vi.fn()
  act(() =>
    root.render(
      createElement(Ribbon, {
        disabled: false,
        dirty: false,
        onSave: noop,
        onSaveAs: noop,
        onFind: noop,
        autoSave: false,
        onToggleAutoSave: noop,
        aiOpen: false,
        onToggleAi: noop,
        onAiPreset: noop,
        canUndo: false,
        canRedo: false,
        onUndo: noop,
        onRedo: noop,
        view: 'preview',
        onView: noop,
        canInsert: true,
        onInsert: noop,
        canvasMode: 'edit',
        onPresent: noop,
        ...extra,
      }),
    ),
  )
  cleanups.push(() => {
    act(() => root.unmount())
    container.remove()
  })
  return container
}

describe('ribbon without a host AI grant', () => {
  it('shows one disabled AI entry that carries the reason', () => {
    const hint = appStrings.en.aiNotEnabled
    const box = renderRibbon({ showAi: false, aiOffHint: hint })
    const entries = [...box.querySelectorAll<HTMLButtonElement>('.ai-entry')]
    expect(entries).toHaveLength(1)
    const [entry] = entries
    expect(entry!.getAttribute('aria-disabled')).toBe('true')
    // not `disabled`: a disabled button takes no hover / focus, so the reason could never be read
    expect(entry!.disabled).toBe(false)
    // the icon alone: the tip names it, with the reason under the name
    expect(entry!.textContent).toBe('')
    expect(entry!.dataset.tip).toBe('Mind')
    expect(entry!.dataset.tipDetail).toBe(hint)
    // the name is the name; the reason is its description
    expect(entry!.getAttribute('aria-label')).toBe('Mind')
    expect(entry!.getAttribute('aria-description')).toBe(hint)
  })

  it('the entry does nothing when pressed', () => {
    const onToggleAi = vi.fn()
    const onAiPreset = vi.fn()
    const box = renderRibbon({ showAi: false, aiOffHint: 'x', onToggleAi, onAiPreset })
    act(() => box.querySelector<HTMLButtonElement>('.ai-entry')!.click())
    expect(onToggleAi).not.toHaveBeenCalled()
    expect(onAiPreset).not.toHaveBeenCalled()
  })

  it('has no hint entry when AI is granted (the normal AI buttons show)', () => {
    const box = renderRibbon({ showAi: true })
    expect(box.querySelector('.ai-off')).toBeNull()
    expect(box.querySelectorAll('.ai-entry').length).toBeGreaterThan(1)
  })

  it('every locale has real copy for the reason, with no internal codes', () => {
    const dicts = appStrings as unknown as Record<string, Record<string, string>>
    for (const [lang, dict] of Object.entries(dicts)) {
      expect(dict.aiNotEnabled, lang).toBeTruthy()
      expect(dict.aiNotEnabled, lang).not.toMatch(/UNI-|GO-\d|git/i)
      if (lang !== 'en') expect(dict.aiNotEnabled, lang).not.toBe(dicts.en!.aiNotEnabled)
    }
  })
})

describe('the Mind group is icons only', () => {
  it('shows no words, and names every button in its label and screen tip', () => {
    const buttons = [...renderRibbon({ showAi: true }).querySelectorAll('button.ai-entry')]
    const zh = strings.zh
    expect(buttons.map((b) => b.textContent)).toEqual(['', '', '', ''])
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Mind',
      zh.aiRestyleBtn,
      zh.aiThemeBtn,
      zh.aiSummarizeBtn,
    ])
    expect(buttons.slice(1).map((b) => b.getAttribute('data-tip'))).toEqual([
      zh.aiRestyleBtn,
      zh.aiThemeBtn,
      zh.aiSummarizeBtn,
    ])
  })

  it('keeps each name on a view-only page, with the notice under it', () => {
    const onAiPreset = vi.fn()
    const box = renderRibbon({ showAi: true, readOnly: true, onAiPreset })
    const restyle = box.querySelector<HTMLButtonElement>(
      `button[aria-label="${strings.zh.aiRestyleBtn}"]`,
    )!
    expect(restyle.dataset.tip).toBe(strings.zh.aiRestyleBtn)
    expect(restyle.getAttribute('aria-disabled')).toBe('true')
    expect(restyle.disabled).toBe(false)
    act(() => restyle.click())
    expect(onAiPreset).not.toHaveBeenCalled()
  })
})

describe('ribbon presets that ask for plan_page (UNI-2326)', () => {
  // no LocaleProvider here: the ribbon speaks the module default, zh
  const zh = strings.zh
  const labels = (box: HTMLElement) =>
    [...box.querySelectorAll<HTMLButtonElement>('button.ai-entry')].map((b) =>
      b.getAttribute('aria-label'),
    )

  it('the desktop and the web frame both show Restyle and Theme: both reach the page planner', () => {
    for (const web of [false, true]) {
      if (web) vi.stubGlobal('htmlApi', { capabilities: { platform: 'web' } })
      resetForTest()
      const shown = labels(renderRibbon({ showAi: true }))
      expect(shown, `web: ${web}`).toContain(zh.aiRestyleBtn)
      expect(shown, `web: ${web}`).toContain(zh.aiThemeBtn)
      expect(shown, `web: ${web}`).toContain(zh.aiSummarizeBtn)
    }
  })
})
