/** @vitest-environment jsdom */
import { act, createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Dropdown, type DropdownOption } from '../src/dropdown'

const OPTIONS: DropdownOption[] = [
  { value: 'a', label: 'Alpha' },
  { value: 'b', label: 'Beta' },
  { value: 'c', label: 'Gamma' },
]

let host: HTMLDivElement
let root: ReturnType<typeof createRoot>
let onPick: ReturnType<typeof vi.fn>

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  onPick = vi.fn()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function Harness({
  options = OPTIONS,
  initial = 'a',
  ...more
}: {
  options?: DropdownOption[]
  initial?: string
  searchPlaceholder?: string
  typeToPick?: boolean
  ariaLabel?: string
}) {
  const [value, setValue] = useState(initial)
  return createElement(Dropdown, {
    ...more,
    value,
    options,
    onPick: (next: string) => {
      setValue(next)
      onPick(next)
    },
  })
}

const mount = (props: Parameters<typeof Harness>[0] = {}) => {
  act(() => root.render(createElement(Harness, props)))
  return host
}

const trigger = (scope: HTMLElement): HTMLButtonElement => scope.querySelector('.gs-dd-btn')!

const press = (scope: HTMLElement, key: string, init: KeyboardEventInit = {}) =>
  act(() => {
    trigger(scope).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...init }))
  })

const listbox = (scope: HTMLElement): HTMLElement | null => scope.querySelector('[role="listbox"]')

const activeOption = (scope: HTMLElement): HTMLElement | null => {
  const id = trigger(scope).getAttribute('aria-activedescendant')
  return id ? document.getElementById(id) : null
}

describe('Dropdown active option exposure', () => {
  it('keeps search editable, announces filtered results, and restores focus after a pick', () => {
    mount({ searchPlaceholder: 'Search columns' })
    press(host, 'Enter')
    const input = host.querySelector<HTMLInputElement>('[role="combobox"]')!
    expect(document.activeElement).toBe(input)
    expect(listbox(host)?.contains(input)).toBe(false)
    expect(input.getAttribute('aria-controls')).toBe(listbox(host)?.id)
    const key = (name: string, init: KeyboardEventInit = {}) =>
      act(() =>
        input.dispatchEvent(
          new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init }),
        ),
      )
    key('Enter', { isComposing: true })
    key(' ')
    expect(onPick).not.toHaveBeenCalled()
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'beta')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(host.querySelectorAll('[role="option"]')).toHaveLength(1)
    expect(document.getElementById(input.getAttribute('aria-activedescendant')!)?.textContent).toBe(
      'Beta',
    )
    key('Enter')
    expect(onPick).toHaveBeenCalledWith('b')
    expect(document.activeElement).toBe(trigger(host))
    press(host, 'Enter')
    expect(host.querySelector<HTMLInputElement>('input')?.value).toBe('')
    expect(host.querySelectorAll('[role="option"]')).toHaveLength(3)
  })

  it('does not pick a disabled or missing search result and Escape stays inside its host', () => {
    mount({
      searchPlaceholder: 'Search columns',
      options: [{ value: 'a', label: 'Alpha', disabled: true }],
    })
    press(host, 'Enter')
    const input = host.querySelector<HTMLInputElement>('input')!
    const parentKey = vi.fn()
    document.body.addEventListener('keydown', parentKey)
    act(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    expect(onPick).not.toHaveBeenCalled()
    expect(input.getAttribute('aria-activedescendant')).toBeNull()
    act(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    expect(parentKey).not.toHaveBeenCalled()
    expect(listbox(host)).toBeNull()
    expect(document.activeElement).toBe(trigger(host))
    document.body.removeEventListener('keydown', parentKey)
  })

  it('has no activedescendant or controls reference while closed', () => {
    mount()
    expect(trigger(host).getAttribute('aria-activedescendant')).toBeNull()
    expect(trigger(host).getAttribute('aria-controls')).toBeNull()
    expect(trigger(host).getAttribute('aria-expanded')).toBe('false')
  })

  it('points the trigger at the listbox it controls once open', () => {
    mount()
    press(host, 'ArrowDown')
    const controls = trigger(host).getAttribute('aria-controls')
    expect(controls).toBeTruthy()
    expect(listbox(host)!.id).toBe(controls)
    expect(trigger(host).getAttribute('aria-expanded')).toBe('true')
  })

  it('references the active option and gives every option an id', () => {
    mount()
    press(host, 'ArrowDown')
    const options = [...host.querySelectorAll<HTMLElement>('[role="option"]')]
    expect(options).toHaveLength(3)
    for (const option of options) expect(option.id).toBeTruthy()
    expect(new Set(options.map((o) => o.id)).size).toBe(3)
    expect(activeOption(host)!.id).toBe(options[0]!.id)
  })

  it('moves the reference as the arrows walk the list', () => {
    mount()
    press(host, 'ArrowDown')
    const ids = [...host.querySelectorAll<HTMLElement>('[role="option"]')].map((o) => o.id)
    press(host, 'ArrowDown')
    expect(activeOption(host)!.id).toBe(ids[1])
    press(host, 'ArrowDown')
    expect(activeOption(host)!.id).toBe(ids[2])
    press(host, 'ArrowUp')
    expect(activeOption(host)!.id).toBe(ids[1])
    press(host, 'End')
    expect(activeOption(host)!.id).toBe(ids[2])
    press(host, 'Home')
    expect(activeOption(host)!.id).toBe(ids[0])
  })

  it('keeps the reference on the option that also carries the active class', () => {
    mount()
    press(host, 'ArrowDown')
    press(host, 'ArrowDown')
    const active = host.querySelector('.gs-dd-item.active')!
    expect(active.getAttribute('id')).toBe(activeOption(host)!.id)
  })

  it('never points at a disabled option', () => {
    mount({
      options: [
        { value: 'a', label: 'Alpha' },
        { value: 'b', label: 'Beta', disabled: true },
        { value: 'c', label: 'Gamma' },
      ],
    })
    press(host, 'ArrowDown')
    expect(activeOption(host)!.textContent).toBe('Alpha')
    // #945 made the cursor walk past a disabled row instead of landing on it,
    // so neither the reference nor the .active class ever points at one —
    // in either direction
    press(host, 'ArrowDown')
    expect(activeOption(host)!.textContent).toBe('Gamma')
    expect(host.querySelector('.gs-dd-item.active')!.textContent).toBe('Gamma')
    expect(activeOption(host)!.hasAttribute('disabled')).toBe(false)
    press(host, 'ArrowUp')
    expect(activeOption(host)!.textContent).toBe('Alpha')
  })

  it('keeps focus on the trigger while the reference changes', () => {
    mount()
    press(host, 'ArrowDown')
    trigger(host).focus()
    press(host, 'ArrowDown')
    expect(document.activeElement).toBe(trigger(host))
    expect(activeOption(host)!.textContent).toBe('Beta')
  })

  it('drops the reference when the list closes and restores it on reopen', () => {
    mount()
    press(host, 'ArrowDown')
    press(host, 'Escape')
    expect(trigger(host).getAttribute('aria-activedescendant')).toBeNull()
    expect(trigger(host).getAttribute('aria-controls')).toBeNull()
    press(host, 'ArrowDown')
    expect(activeOption(host)!.textContent).toBe('Alpha')
  })

  it('opens on the current value', () => {
    mount({ initial: 'c' })
    press(host, 'Enter')
    expect(activeOption(host)!.textContent).toBe('Gamma')
  })

  it('gives each instance its own ids', () => {
    act(() => {
      root.render(
        createElement(
          'div',
          null,
          createElement(Harness, { key: 'one' }),
          createElement(Harness, { key: 'two' }),
        ),
      )
    })
    const triggers = [...host.querySelectorAll<HTMLButtonElement>('.gs-dd-btn')]
    expect(triggers).toHaveLength(2)
    const [one, two] = triggers
    act(() => {
      one!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
      two!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    })
    const listIds = [...host.querySelectorAll<HTMLElement>('[role="listbox"]')].map((l) => l.id)
    expect(listIds).toHaveLength(2)
    expect(listIds[0]).not.toBe(listIds[1])
    expect(listIds).toContain(one!.getAttribute('aria-controls'))
    expect(listIds).toContain(two!.getAttribute('aria-controls'))
    for (const option of host.querySelectorAll<HTMLElement>('[role="option"]')) {
      expect(option.id).toBeTruthy()
    }
    expect(
      new Set([...host.querySelectorAll<HTMLElement>('[role="option"]')].map((o) => o.id)).size,
    ).toBe(6)
  })
})

describe('Dropdown option keyshortcuts', () => {
  const BOUND: DropdownOption[] = [
    { value: 'h1', label: 'Heading 1', keyshortcuts: 'Control+Alt+1' },
    { value: 'p', label: 'Normal text', keyshortcuts: 'Control+Alt+0 Control+Shift+7' },
    { value: 'x', label: 'Plain' },
  ]

  it('renders an option keyshortcuts as aria-keyshortcuts on that option only', () => {
    mount({ options: BOUND })
    press(host, 'ArrowDown')
    const options = [...host.querySelectorAll<HTMLElement>('[role="option"]')]
    expect(options.map((o) => o.getAttribute('aria-keyshortcuts'))).toEqual([
      'Control+Alt+1',
      'Control+Alt+0 Control+Shift+7',
      null,
    ])
  })

  it('leaves the option name plain', () => {
    mount({ options: BOUND })
    press(host, 'ArrowDown')
    const options = [...host.querySelectorAll<HTMLElement>('[role="option"]')]
    expect(options.map((o) => o.getAttribute('aria-label'))).toEqual([
      'Heading 1',
      'Normal text',
      'Plain',
    ])
  })

  it('exposes the full label as title on .gs-dd-value for both matched and off-list values', () => {
    mount({ options: BOUND, initial: 'h1' })
    expect(host.querySelector('.gs-dd-value')?.getAttribute('title')).toBe('Heading 1')
    act(() =>
      root.render(createElement(Dropdown, { value: 'Off-list label', options: BOUND, onPick })),
    )
    expect(host.querySelector('.gs-dd-value')?.getAttribute('title')).toBe('Off-list label')
  })
})

describe('Dropdown typing', () => {
  it('forgets what was typed into a list that was dismissed', () => {
    const scope = mount({ typeToPick: true })
    press(scope, 'Enter')
    press(scope, 'b')
    press(scope, 'Escape')
    press(scope, 'g')
    expect(onPick).toHaveBeenLastCalledWith('c')
  })

  it('moves the active option while open and picks it on Enter', () => {
    const scope = mount()
    press(scope, 'Enter')
    press(scope, 'g')
    expect(activeOption(scope)?.textContent).toBe('Gamma')
    expect(onPick).not.toHaveBeenCalled()
    press(scope, 'Enter')
    expect(onPick).toHaveBeenCalledWith('c')
  })

  it('picks from the closed control only where asked to', () => {
    press(mount(), 'b')
    expect(onPick).not.toHaveBeenCalled()
    const scope = mount({ typeToPick: true })
    press(scope, 'b')
    expect(onPick).toHaveBeenCalledWith('b')
    expect(listbox(scope)).toBeNull()
  })

  it('leaves shortcuts to the app', () => {
    press(mount({ typeToPick: true }), 'b', { metaKey: true })
    expect(onPick).not.toHaveBeenCalled()
  })

  it('goes by a page of rows', () => {
    const scope = mount()
    press(scope, 'Enter')
    press(scope, 'PageDown')
    expect(activeOption(scope)?.textContent).toBe('Gamma')
    press(scope, 'PageUp')
    expect(activeOption(scope)?.textContent).toBe('Alpha')
  })

  it("keeps the arrows' place when the list scrolls under a resting pointer", () => {
    const scope = mount()
    press(scope, 'Enter')
    press(scope, 'End')
    const first = scope.querySelector('[role=option]')!
    const move = (movementX: number) => {
      const event = new MouseEvent('mousemove', { bubbles: true })
      Object.defineProperty(event, 'movementX', { value: movementX })
      act(() => first.dispatchEvent(event))
    }
    move(0)
    expect(activeOption(scope)?.textContent).toBe('Gamma')
    move(2)
    expect(activeOption(scope)?.textContent).toBe('Alpha')
  })

  it('opens with the arrows to the side in a form', () => {
    press(mount(), 'ArrowRight')
    expect(listbox(host)).toBeNull()
    press(mount({ typeToPick: true }), 'ArrowRight')
    expect(listbox(host)?.getAttribute('tabindex')).toBe('-1')
  })

  it('tells the current choice beside a name of its own', () => {
    expect(trigger(mount({ ariaLabel: 'Letter' })).getAttribute('aria-description')).toBe('Alpha')
  })
})

describe('Dropdown keys the reviewer found', () => {
  it('leaves an Escape that belongs to the input method to the search box', () => {
    const scope = mount({ searchPlaceholder: 'Search' })
    press(scope, 'Enter')
    const search = scope.querySelector<HTMLInputElement>('.gs-dd-search')!
    act(() => {
      search.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', keyCode: 229, bubbles: true }),
      )
    })
    expect(listbox(scope)).not.toBeNull()
    expect(document.activeElement).toBe(search)
  })

  it('starts a new type-ahead each time the list opens', () => {
    const scope = mount()
    press(scope, 'Enter')
    press(scope, 'b')
    press(scope, 'Escape')
    press(scope, 'Enter')
    press(scope, 'g')
    expect(activeOption(scope)?.textContent).toBe('Gamma')
  })
})
