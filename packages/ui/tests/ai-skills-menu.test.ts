/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AiSkillChips, AiSkillsMenu, MAX_ATTACHED_SKILLS } from '../src/AiSkillsMenu'
import { AI_SKILLS_LABELS } from '../src/strings-ai-skills'

const actEnv: { IS_REACT_ACT_ENVIRONMENT?: boolean } = globalThis
actEnv.IS_REACT_ACT_ENVIRONMENT = true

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

const SKILLS = [
  { name: 'tables', description: 'Header rows and totals' },
  { name: 'tone', description: 'Write plainly' },
  { name: 'citations', description: 'Footnotes and sources' },
  { name: 'summary', description: 'Executive summary' },
]

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

const click = (el: Element | null | undefined) => {
  expect(el).toBeTruthy()
  if (el instanceof HTMLElement) act(() => el.click())
}

function mount(over: Partial<Parameters<typeof AiSkillsMenu>[0]> = {}) {
  const onToggle = vi.fn()
  const listSkills = vi.fn(async () => SKILLS)
  act(() => {
    root.render(
      createElement(AiSkillsMenu, {
        lang: 'en',
        listSkills,
        selected: [],
        onToggle,
        ...over,
      }),
    )
  })
  return { onToggle, listSkills }
}

describe('AiSkillsMenu', () => {
  it('opens on a root menu with Add file and Skills when the app takes files', async () => {
    const onAddFile = vi.fn()
    const { listSkills } = mount({ onAddFile })
    click(host.querySelector('.ai-plus-btn'))
    const items = [...host.querySelectorAll('.ai-plus-item')].map((b) => b.textContent)
    expect(items).toEqual(['Add file', 'Skills'])
    // the list is not fetched until the skills page opens
    expect(listSkills).not.toHaveBeenCalled()
    click(host.querySelectorAll('.ai-plus-item')[0])
    expect(onAddFile).toHaveBeenCalledTimes(1)
    expect(host.querySelector('.ai-plus-pop')).toBeNull()
  })

  it('stays inside the panel that holds it, above its button', () => {
    const rect = (left: number, top: number, width: number, height: number) =>
      ({ left, top, width, height, right: left + width, bottom: top + height }) as DOMRect
    host.setAttribute('data-popover-bounds', '')
    mount()
    host.getBoundingClientRect = () => rect(900, 100, 280, 500)
    const plus = host.querySelector<HTMLElement>('.ai-plus-btn')!
    plus.getBoundingClientRect = () => rect(920, 400, 28, 28)
    click(plus)
    const { left, width, maxHeight } = host.querySelector<HTMLElement>('.ai-plus-pop')!.style

    expect([left, width, maxHeight]).toEqual(['908px', '264px', '286px'])

    // its place was measured for that window
    act(() => void window.dispatchEvent(new Event('resize')))
    expect(host.querySelector('.ai-plus-pop')).toBeNull()
    host.removeAttribute('data-popover-bounds')
  })

  it('opens straight on the skills page when the app takes no files', async () => {
    const { listSkills } = mount()
    click(host.querySelector('.ai-plus-btn'))
    await settle()
    expect(listSkills).toHaveBeenCalledTimes(1)
    expect(host.querySelector('.ai-plus-back')).toBeNull()
    expect([...host.querySelectorAll('.ai-plus-skill-name')].map((n) => n.textContent)).toEqual([
      'tables',
      'tone',
      'citations',
      'summary',
    ])
  })

  it('filters by name or description and toggles a skill without closing', async () => {
    const { onToggle } = mount()
    click(host.querySelector('.ai-plus-btn'))
    await settle()
    const search = host.querySelector<HTMLInputElement>('.ai-plus-search')!
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      setter.call(search, 'plain')
      search.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect([...host.querySelectorAll('.ai-plus-skill-name')].map((n) => n.textContent)).toEqual([
      'tone',
    ])
    click(host.querySelector('.ai-plus-skill'))
    expect(onToggle).toHaveBeenCalledWith('tone')
    expect(host.querySelector('.ai-plus-pop')).not.toBeNull()
  })

  it('closes on Escape from a focused skill row and returns focus to the + button', async () => {
    mount()
    const btn = host.querySelector<HTMLButtonElement>('.ai-plus-btn')!
    click(btn)
    await settle()
    const row = host.querySelector<HTMLElement>('.ai-plus-skill')!
    act(() => row.focus())
    expect(document.activeElement).toBe(row)
    act(() => {
      row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(host.querySelector('.ai-plus-pop')).toBeNull()
    expect(document.activeElement).toBe(btn)
  })

  it('navigates between search and enabled skill rows with ArrowDown/ArrowUp, skips disabled rows at cap, and toggles on Enter/Space', async () => {
    // At the 3-skill cap: tables (0, enabled), tone (1, disabled), citations (2, enabled), summary (3, enabled)
    const { onToggle } = mount({ selected: ['tables', 'citations', 'summary'] })
    const btn = host.querySelector<HTMLButtonElement>('.ai-plus-btn')!
    click(btn)
    await settle()
    const search = host.querySelector<HTMLInputElement>('.ai-plus-search')!
    const rows = [...host.querySelectorAll<HTMLButtonElement>('.ai-plus-skill')]
    expect(rows[0]!.disabled).toBe(false)
    expect(rows[1]!.disabled).toBe(true)
    expect(rows[2]!.disabled).toBe(false)
    expect(rows[3]!.disabled).toBe(false)
    expect(document.activeElement).toBe(search)

    // ArrowDown in search moves focus to the first enabled row
    act(() => {
      search.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    })
    expect(document.activeElement).toBe(rows[0])

    // ArrowDown on row 0 skips disabled row 1 and moves to row 2
    act(() => {
      rows[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    })
    expect(document.activeElement).toBe(rows[2])

    // ArrowDown moves to row 3
    act(() => {
      rows[2]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    })
    expect(document.activeElement).toBe(rows[3])

    // ArrowUp moves back to row 2, then skips disabled row 1 back to row 0
    act(() => {
      rows[3]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))
    })
    expect(document.activeElement).toBe(rows[2])
    act(() => {
      rows[2]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))
    })
    expect(document.activeElement).toBe(rows[0])

    // Enter/Space on focused row still toggles the skill
    click(rows[0])
    expect(onToggle).toHaveBeenCalledWith('tables')

    // ArrowUp on the first enabled row returns focus to search
    act(() => {
      rows[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))
    })
    expect(document.activeElement).toBe(search)

    // Escape closes and returns focus to +
    act(() => {
      search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(host.querySelector('.ai-plus-pop')).toBeNull()
    expect(document.activeElement).toBe(btn)
  })
  it('marks selected skills and offers Manage only when a handler is given', async () => {
    const onManage = vi.fn()
    mount({ selected: ['tables'], onManage })
    click(host.querySelector('.ai-plus-btn'))
    await settle()
    expect(host.querySelector('.ai-plus-skill.on .ai-plus-skill-name')?.textContent).toBe('tables')
    click(host.querySelector('.ai-plus-manage'))
    expect(onManage).toHaveBeenCalledTimes(1)
    expect(host.querySelector('.ai-plus-pop')).toBeNull()
  })

  it('says when nothing is installed', async () => {
    mount({ listSkills: async () => [] })
    click(host.querySelector('.ai-plus-btn'))
    await settle()
    expect(host.querySelector('.ai-plus-empty')?.textContent).toBe('No skills installed yet')
  })

  it('caps selection at 3 skills: disables unselected rows and shows a localized hint while keeping selected rows removable', async () => {
    expect(MAX_ATTACHED_SKILLS).toBe(3)
    const { onToggle } = mount({ selected: ['tables', 'tone', 'citations'] })
    click(host.querySelector('.ai-plus-btn'))
    await settle()
    expect(host.querySelector('.ai-plus-limit-hint')?.textContent).toBe(
      AI_SKILLS_LABELS.en.maxSkillsHint,
    )
    const rows = [...host.querySelectorAll<HTMLButtonElement>('.ai-plus-skill')]
    expect(rows).toHaveLength(4)
    expect(rows[0]!.disabled).toBe(false)
    expect(rows[1]!.disabled).toBe(false)
    expect(rows[2]!.disabled).toBe(false)
    expect(rows[3]!.disabled).toBe(true)
    expect(rows[3]!.title).toBe(AI_SKILLS_LABELS.en.maxSkillsHint)
    click(rows[3])
    expect(onToggle).not.toHaveBeenCalled()
    click(rows[0])
    expect(onToggle).toHaveBeenCalledWith('tables')
  })
})

describe('AiSkillChips', () => {
  it('renders nothing for an empty list', () => {
    act(() => root.render(createElement(AiSkillChips, { lang: 'en', names: [] })))
    expect(host.textContent).toBe('')
  })

  it('is removable only when given a handler', () => {
    const onRemove = vi.fn()
    act(() => root.render(createElement(AiSkillChips, { lang: 'en', names: ['tables'], onRemove })))
    click(host.querySelector('.ai-skill-chip-remove'))
    expect(onRemove).toHaveBeenCalledWith('tables')
    act(() => root.render(createElement(AiSkillChips, { lang: 'en', names: ['tables'] })))
    expect(host.querySelector('.ai-skill-chip-remove')).toBeNull()
    expect(host.querySelector('.ai-skill-chips-sent')).not.toBeNull()
  })
})

describe('AI_SKILLS_LABELS', () => {
  it('covers all 22 UI locales with non-empty labels and no tr locale', () => {
    const langs = Object.keys(AI_SKILLS_LABELS)
    expect(langs).toHaveLength(22)
    expect(langs).not.toContain('tr')
    for (const [lang, labels] of Object.entries(AI_SKILLS_LABELS)) {
      for (const [key, value] of Object.entries(labels)) {
        expect(value.length, `${lang}.${key}`).toBeGreaterThan(0)
      }
    }
  })
})
